import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { grammars, packageName, root, tokenName } from "./tree-sitter.js";

const commandTimeoutMs = 60_000;
const diagnosticTimeoutMs = 180_000;
const commandOutputLimitBytes = 64 * 1024 * 1024;

const warnings = ["-Wall", "-Wextra", "-Werror", "-pedantic"];
const binding = "test/c/bindings.test.c";
const scannerContract = join(root, "test", "scanner.test.c");

const variants = grammars.map((grammar) => {
  const includeDirectory = join(root, grammar.path, "src");
  const source = join(includeDirectory, "scanner.c");
  const headers = grammar.externalFiles
    .filter((file) => file.endsWith(".h") && !file.endsWith("/tokens.h"))
    .map((file) => join(root, file));
  return {
    name: grammar.name,
    includeDirectory,
    source,
    headers,
    contractArguments: [
      `-DSED_REGEX_EXTENDED=${grammar.name === "posix_sed_ere" ? 1 : 0}`,
    ],
    reuseAllocator: [source, ...headers].some((file) =>
      readFileSync(file, "utf8").includes('"tree_sitter/alloc.h"'),
    ),
  };
});

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    timeout: commandTimeoutMs,
    killSignal: "SIGKILL",
    maxBuffer: commandOutputLimitBytes,
    stdio: "inherit",
    ...options,
  });
  if (result.error) {
    throw new Error(`${command} ${args.join(" ")}: ${result.error.message}`, {
      cause: result.error,
    });
  }
  if (result.status !== 0) {
    const diagnostics = (result.stderr || result.stdout || "").trim();
    const outcome = result.signal
      ? `terminated by ${result.signal}`
      : `failed with status ${result.status}`;
    throw new Error(
      `${command} ${args.join(" ")} ${outcome}${diagnostics ? `\n${diagnostics}` : ""}`,
    );
  }
  return result;
}

function executableCandidates(name) {
  if (process.platform !== "win32") return [name];
  const extensions = (process.env.PATHEXT ?? ".EXE;.CMD;.BAT")
    .split(";")
    .filter(Boolean)
    .map((extension) => extension.toLowerCase());
  if (extensions.some((extension) => name.toLowerCase().endsWith(extension)))
    return [name];
  return [name, ...extensions.map((extension) => name + extension)];
}

function isExecutable(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function findExecutable(name, directories) {
  if (isAbsolute(name) || name.includes("/") || name.includes("\\")) {
    if (isExecutable(name)) return name;
    throw new Error(`Cannot execute ${name}.`);
  }
  for (const directory of directories) {
    for (const candidate of executableCandidates(name)) {
      const path = join(directory, candidate);
      if (isExecutable(path)) return path;
    }
  }
  throw new Error(`Cannot find ${name} on PATH.`);
}

function versionMajor(command) {
  const version = run(command, ["--version"], { stdio: "pipe" }).stdout;
  const match = version.match(/version ([0-9]+)/);
  if (match === null)
    throw new Error(`Cannot determine the version of ${command}.`);
  return Number(match[1]);
}

function llvmCommands() {
  if (process.platform === "darwin") {
    const directory = "/opt/homebrew/opt/llvm/bin";
    return {
      clang: findExecutable(join(directory, "clang"), []),
      clangd: findExecutable(join(directory, "clangd"), []),
      clangFormat: findExecutable(join(directory, "clang-format"), []),
    };
  }
  const directories = (process.env.PATH ?? "").split(delimiter);
  const clangFormat = findExecutable(
    process.env.CLANG_FORMAT ?? "clang-format",
    directories,
  );
  const directory = dirname(realpathSync(clangFormat));
  return {
    clang: findExecutable(
      process.env.CLANG ?? "clang",
      process.env.CLANG === undefined ? [directory] : directories,
    ),
    clangd: findExecutable(
      process.env.CLANGD ?? "clangd",
      process.env.CLANGD === undefined ? [directory] : directories,
    ),
    clangFormat,
  };
}

function checkExternalTokenOrder(clang, directory, src) {
  const grammar = JSON.parse(readFileSync(join(src, "grammar.json"), "utf8"));
  const assertions = grammar.externals.map(
    (external, index) =>
      `typedef char external_${index}[${tokenName(external)} == ${index} ? 1 : -1];`,
  );
  assertions.push(
    `typedef char external_count[TOKEN_COUNT == ${grammar.externals.length} ? 1 : -1];`,
  );
  const path = join(directory, "token-order.c");
  writeFileSync(path, ['#include "tokens.h"', ...assertions, ""].join("\n"));
  for (const standard of ["c99", "c17"])
    run(clang, [
      `-std=${standard}`,
      ...warnings,
      "-I",
      src,
      "-fsyntax-only",
      path,
    ]);
}

function checkDiagnostics(clang, clangd, sources) {
  for (const source of sources) {
    const env = { ...process.env };
    if (source === binding) {
      const include = run(
        "pkg-config",
        ["--variable=includedir", "tree-sitter"],
        {
          stdio: "pipe",
        },
      ).stdout.trim();
      env.CPATH = [join(root, "bindings/c"), include, env.CPATH]
        .filter(Boolean)
        .join(delimiter);
    }
    run(clangd, ["--log=error", "--tweaks=", `--check=${source}`], {
      env,
      timeout: diagnosticTimeoutMs,
    });
  }
  for (const variant of variants) {
    const flags = [
      "-std=c17",
      ...warnings,
      "-I",
      variant.includeDirectory,
      "-fsyntax-only",
    ];
    run(clang, [...flags, variant.source]);
    for (const source of [...variant.headers, scannerContract])
      run(clang, [
        ...flags,
        ...variant.contractArguments,
        source.endsWith(".h") ? "-xc-header" : "-xc",
        source,
      ]);
  }
}

function checkAllocatorSymbols(clang, variant, directory) {
  const object = join(directory, `scanner-reuse-${variant.name}.o`);
  run(clang, [
    "-std=c17",
    ...warnings,
    "-I",
    variant.includeDirectory,
    "-DTREE_SITTER_REUSE_ALLOCATOR",
    "-c",
    variant.source,
    "-o",
    object,
  ]);
  const symbols = new Set(
    run("nm", ["-u", object], { stdio: "pipe" })
      .stdout.split("\n")
      .map((line) => line.trim().split(/ +/).at(-1)?.replace(/^_/, "")),
  );
  const allocators = ["malloc", "calloc", "realloc", "free"];
  if (allocators.some((allocator) => symbols.has(allocator)))
    throw new Error("Scanner bypasses the Tree-sitter allocator.");
  if (!allocators.some((allocator) => symbols.has(`ts_current_${allocator}`)))
    throw new Error("Scanner does not reference the Tree-sitter allocator.");
}

function main(args) {
  if (
    args.length > 1 ||
    (args.length === 1 &&
      !["--write", "--test", "--sanitize"].includes(args[0]))
  ) {
    throw new Error(
      "Usage: node scripts/check-c.js [--write | --test | --sanitize]",
    );
  }
  const sources = [
    ...new Set([
      "bindings/c/tree_sitter/tree-sitter-posix-sed.h",
      "bindings/go/posix_sed_ere_parser.c",
      "bindings/go/posix_sed_ere_scanner.c",
      "bindings/go/posix_sed_parser.c",
      "bindings/go/posix_sed_scanner.c",
      "bindings/swift/posix_sed.h",

      ...variants.flatMap((variant) => variant.headers),
      ...variants.map((variant) => variant.source),
      binding,
      scannerContract,
    ]),
  ];
  const testing = ["--test", "--sanitize"].includes(args[0]);
  const { clang, clangd, clangFormat } = testing
    ? {
        clang: findExecutable(
          process.env.CC ??
            (process.platform === "darwin"
              ? "/opt/homebrew/opt/llvm/bin/clang"
              : "clang"),
          (process.env.PATH ?? "").split(delimiter),
        ),
        clangd: "",
        clangFormat: "",
      }
    : llvmCommands();
  if (
    !testing &&
    new Set([clang, clangd, clangFormat].map(versionMajor)).size !== 1
  )
    throw new Error(
      "clang, clangd, and clang-format must use the same LLVM major version.",
    );

  if (args[0] === "--write") {
    run(clangFormat, ["-i", ...sources]);
    return;
  }
  const sanitizerArguments =
    args[0] === "--sanitize"
      ? [
          "-fsanitize=address,undefined",
          "-fno-sanitize-recover=undefined",
          "-fno-omit-frame-pointer",
          "-g",
        ]
      : [];
  const directory = mkdtempSync(join(tmpdir(), `${packageName}-scanner-`));
  try {
    if (!testing) {
      checkDiagnostics(clang, clangd, sources);
      for (const variant of variants) {
        if (variant.reuseAllocator)
          checkAllocatorSymbols(clang, variant, directory);
      }
      run(clangFormat, ["--dry-run", "--Werror", ...sources]);
      return;
    }
    for (const variant of variants)
      checkExternalTokenOrder(clang, directory, variant.includeDirectory);
    for (const standard of ["c99", "c17"]) {
      for (const variant of variants) {
        const compilerArguments = [
          ...sanitizerArguments,
          `-std=${standard}`,
          "-I",
          variant.includeDirectory,
        ];
        run(clang, [...compilerArguments, "-fsyntax-only", variant.source]);
        for (const reuse of variant.reuseAllocator ? [false, true] : [false]) {
          const suffix = process.platform === "win32" ? ".exe" : "";
          const name = `${variant.name}-${standard}${reuse ? "-reuse" : ""}`;
          const binary = join(directory, `scanner-${name}${suffix}`);
          run(clang, [
            ...compilerArguments,
            ...variant.contractArguments,
            ...(reuse ? ["-DTREE_SITTER_REUSE_ALLOCATOR"] : []),
            scannerContract,
            "-o",
            binary,
          ]);
          run(binary, []);
          process.stdout.write(
            `${variant.name}: scanner tests passed (${standard.toUpperCase()}${reuse ? ", reused allocator" : ""})\n`,
          );
        }
      }
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
