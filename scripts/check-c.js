import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configureClangd,
  diagnosticTimeoutMs,
  goSources,
  llvmCommands,
  run,
  scannerContract,
  variants,
} from "./configure-clangd.js";
import { packageName, tokenName } from "./tree-sitter.js";

const warnings = ["-Wall", "-Wextra", "-Werror", "-pedantic"];

function versionMajor(command) {
  const version = run(command, ["--version"], { stdio: "pipe" }).stdout;
  const match = version.match(/version ([0-9]+)/);
  if (match === null)
    throw new Error(`Cannot determine the version of ${command}.`);
  return Number(match[1]);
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
  configureClangd(clang);
  for (const source of sources) {
    run(clangd, ["--log=error", "--tweaks=", `--check=${source}`], {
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
      ...goSources,
      "bindings/node/binding.cc",
      "bindings/python/binding.c",
      "bindings/swift/posix_sed.h",

      ...variants.flatMap((variant) => variant.headers),
      ...variants.map((variant) => variant.source),
      "test/c/bindings.test.c",
      scannerContract,
    ]),
  ];
  const testing = ["--test", "--sanitize"].includes(args[0]);
  const { clang, clangd, clangFormat } = llvmCommands(testing);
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

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
