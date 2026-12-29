import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configureClangd,
  diagnosticTimeoutMs,
  llvmCommands,
  run,
  scannerContract,
  variants,
} from "./configure-clangd.js";
import { tokenName } from "./generate.js";
import { packageName, sharedTokens } from "./tree-sitter.js";

const standards = ["c99", "c17"];
const warnings = ["-Wall", "-Wextra", "-Werror", "-pedantic"];
const sanitizer = [
  "-O1",
  "-g",
  "-fsanitize=address,undefined",
  "-fno-sanitize-recover=all",
  "-fno-omit-frame-pointer",
];
const stem = packageName.replace(/^tree-sitter-/, "").replaceAll("-", "_");
const sources = [
  `bindings/c/tree_sitter/${packageName}.h`,
  "bindings/node/binding.cc",
  "bindings/python/binding.c",
  `bindings/swift/${stem}.h`,
  ...new Set(variants.flatMap(({ headers }) => headers)),
  ...variants.map((variant) => variant.source),
  "test/c/bindings.test.c",
  scannerContract,
];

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
  for (const standard of standards)
    run(clang, [
      `-std=${standard}`,
      ...warnings,
      "-I",
      sharedTokens ? "common" : src,
      "-fsyntax-only",
      path,
    ]);
}

function checkAllocatorSymbols(clang, source) {
  using directory = mkdtempDisposableSync(
    join(tmpdir(), `${packageName}-scanner-`),
  );
  const object = join(directory.path, "scanner.o");
  run(clang, [
    "-std=c17",
    ...warnings,
    "-DTREE_SITTER_REUSE_ALLOCATOR",
    "-c",
    source,
    "-o",
    object,
  ]);
  const nm = process.platform === "win32" ? "llvm-nm" : "nm";
  const { stdout } = run(nm, ["-u", object], { stdio: "pipe" });
  const symbols = new Set(
    stdout
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/).at(-1)?.replace(/^_/, "")),
  );
  const allocators = ["malloc", "calloc", "realloc", "free"];
  if (allocators.some((name) => symbols.has(name)))
    throw new Error(`${source} bypasses the Tree-sitter allocator.`);
  if (!allocators.some((name) => symbols.has(`ts_current_${name}`)))
    throw new Error(`${source} does not reference the Tree-sitter allocator.`);
}

function checkDiagnostics(clang, clangd) {
  configureClangd(clang);
  for (const source of sources) {
    run(clangd, ["--log=error", "--tweaks=", `--check=${source}`], {
      timeout: diagnosticTimeoutMs,
    });
  }
  const flags = ["-std=c17", ...warnings, "-fsyntax-only"];
  for (const variant of variants) {
    run(clang, [...flags, variant.source]);
    for (const header of variant.headers)
      run(clang, [...flags, ...variant.headerArguments, header]);
    run(clang, [...flags, ...variant.contractArguments, scannerContract]);
    if (variant.reuseAllocator) checkAllocatorSymbols(clang, variant.source);
  }
}

function testScanners(clang, sanitize) {
  using directory = mkdtempDisposableSync(
    join(tmpdir(), `${packageName}-scanner-`),
  );
  const binary = join(
    directory.path,
    process.platform === "win32" ? "scanner.exe" : "scanner",
  );
  for (const variant of variants)
    checkExternalTokenOrder(clang, directory.path, variant.includeDirectory);
  for (const standard of standards) {
    const flags = [`-std=${standard}`, ...warnings];
    for (const variant of variants) {
      run(clang, [...flags, "-fsyntax-only", variant.source]);
      for (const reuse of variant.reuseAllocator ? [false, true] : [false]) {
        run(clang, [
          ...flags,
          ...(sanitize ? sanitizer : []),
          ...variant.contractArguments,
          ...(reuse ? ["-DTREE_SITTER_REUSE_ALLOCATOR"] : []),
          scannerContract,
          "-o",
          binary,
        ]);
        run(binary, []);
      }
    }
  }
}

function main(args) {
  const [mode] = args;
  if (
    args.length > 1 ||
    ![undefined, "--write", "--test", "--sanitize"].includes(mode)
  )
    throw new Error(
      "Usage: node scripts/check-c.js [--write | --test | --sanitize]",
    );
  const testing = mode === "--test" || mode === "--sanitize";
  const { clang, clangd, clangFormat } = llvmCommands(testing);
  if (testing) {
    testScanners(clang, mode === "--sanitize");
    return;
  }
  if (new Set([clang, clangd, clangFormat].map(versionMajor)).size !== 1)
    throw new Error(
      "clang, clangd, and clang-format must use the same LLVM major version.",
    );
  if (mode === "--write") {
    run(clangFormat, ["-i", ...sources]);
    return;
  }
  checkDiagnostics(clang, clangd);
  run(clangFormat, ["--dry-run", "--Werror", ...sources]);
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
