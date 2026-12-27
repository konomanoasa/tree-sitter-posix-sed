import assert from "node:assert/strict";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertLicenses,
  configuration,
  execute,
  referencePlatform,
  root,
  unpackNpmArchive,
} from "./support/build.js";

const commandTimeoutMs = 60_000;

test("npm metadata matches the grammar, lockfile and license", {
  skip: !referencePlatform,
}, () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const lock = JSON.parse(
    readFileSync(join(root, "package-lock.json"), "utf8"),
  );
  const { metadata } = configuration;
  assert.equal(pkg.name, "@konomanoasa/tree-sitter-posix-sed");
  for (const key of ["version", "description", "license"])
    assert.equal(pkg[key], metadata[key], key);
  assert.equal(pkg.repository, `git+${metadata.links.repository}.git`);
  assert.equal(lock.packages[""].name, pkg.name);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.ok(
    readFileSync(join(root, "LICENSE"), "utf8").startsWith(
      `${pkg.license} License`,
    ),
  );
  assert.deepEqual(configuration.bindings, {
    c: true,
    go: true,
    node: true,
    python: true,
    rust: true,
    swift: true,
  });
});

test("grammar names, scopes, paths and file types match the supported languages", () => {
  assert.deepEqual(
    configuration.grammars.map(
      ({ name, scope, path, "file-types": fileTypes }) => [
        name,
        scope,
        path,
        fileTypes,
      ],
    ),
    [
      ["posix_sed", "source.posix_sed", ".", undefined],
      ["posix_sed_ere", "source.posix_sed.ere", "posix_sed_ere", undefined],
    ],
  );
});

test("each grammar has its own highlight query and matching Swift resource", () => {
  for (const { name, path, highlights } of configuration.grammars) {
    assert.equal(highlights, posix.join(path, "queries/highlights.scm"));
    assert.deepEqual(
      readFileSync(
        join(root, "bindings/swift/queries", name, "highlights.scm"),
      ),
      readFileSync(join(root, highlights)),
    );
  }
});

function checkGenerated(directory, expectedStatus) {
  return execute(
    process.execPath,
    ["scripts/check-generated.js"],
    directory,
    expectedStatus,
  ).stderr;
}

test("generation reports stale, missing and extra files without rewriting them", {
  skip: !referencePlatform,
}, () => {
  const cache = join(root, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  using scratch = mkdtempDisposableSync(join(cache, "generated-check-"));
  const directory = scratch.path;
  const paths = new Set([
    "bindings/swift/queries",
    "common",
    "package.json",
    "scripts",
    "tree-sitter.json",
  ]);
  for (const {
    path,
    highlights,
    "external-files": files,
  } of configuration.grammars) {
    paths.add(highlights);
    paths.add(join(path, "grammar.js"));
    paths.add(join(path, "src"));
    for (const file of files) paths.add(file);
  }
  for (const path of paths)
    cpSync(join(root, path), join(directory, path), { recursive: true });

  checkGenerated(directory, 0);

  const staleFiles = configuration.grammars.flatMap(({ path }) =>
    ["node-types.json", "tokens.h"].map((file) => join(path, "src", file)),
  );
  const missingFiles = configuration.grammars.map(({ path }) =>
    join(path, "src", "parser.c"),
  );
  const swift = join("bindings", "swift", "queries");
  const [first, second] = configuration.grammars;
  staleFiles.push(join(swift, first.name, "highlights.scm"));
  missingFiles.push(join(swift, second.name, "highlights.scm"));
  const extra = join(swift, "extra.scm");
  writeFileSync(join(directory, extra), "(unexpected)\n");
  for (const file of staleFiles) appendFileSync(join(directory, file), "\n");
  for (const file of missingFiles) rmSync(join(directory, file));

  const diagnostic = checkGenerated(directory, 1);
  assert.ok(diagnostic.includes(extra), diagnostic);
  assert.ok(existsSync(join(directory, extra)));
  for (const file of staleFiles) {
    assert.ok(diagnostic.includes(file), diagnostic);
    assert.equal(
      readFileSync(join(directory, file), "utf8"),
      `${readFileSync(join(root, file), "utf8")}\n`,
    );
  }
  for (const file of missingFiles) {
    assert.ok(diagnostic.includes(file), diagnostic);
    assert.equal(existsSync(join(directory, file)), false);
  }

  const headers = configuration.grammars.map(({ path }) =>
    join(path, "src", "tokens.h"),
  );
  for (const file of headers) rmSync(join(directory, file));
  const missing = checkGenerated(directory, 1);
  for (const file of headers) {
    assert.ok(missing.includes(file), missing);
    assert.equal(existsSync(join(directory, file)), false);
  }
});

for (const fixture of [
  {
    name: "successful CLI output",
    status: 0,
    stdout: "0 test_language corpus tests failed fuzzing\n",
    stderr: "",
    expectedStatus: 0,
  },
  {
    name: "failed fuzz case with successful CLI exit status",
    status: 0,
    stdout: "1 test_language corpus tests failed fuzzing\n",
    stderr: "",
    expectedStatus: 1,
  },
  {
    name: "failed CLI exit status",
    status: 1,
    stdout: "",
    stderr: "fuzz command failed\n",
    expectedStatus: 1,
  },
  {
    name: "signal termination retains its cause",
    status: null,
    signal: "SIGTERM",
    stdout: "fuzz progress\n",
    stderr: "",
    expectedStatus: 1,
    expectedDiagnostic: "Tree-sitter CLI terminated by SIGTERM.\n",
  },
  {
    name: "timeout retains the captured output",
    status: null,
    signal: "SIGKILL",
    error: { code: "ETIMEDOUT", message: "spawnSync tree-sitter ETIMEDOUT" },
    stdout: "fuzz progress\n",
    stderr: "fuzz log\n",
    expectedStatus: 1,
    expectedDiagnostic: "spawnSync tree-sitter ETIMEDOUT\n",
  },
]) {
  test(`fuzz-all: ${fixture.name}`, () => {
    using scratch = mkdtempDisposableSync(
      join(tmpdir(), "tree-sitter-fuzz-exit-#-"),
    );
    const preload = join(scratch.path, "cli.mjs");
    writeFileSync(
      preload,
      `
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const fixture = ${JSON.stringify(fixture)};
if (fixture.error) {
  fixture.error = Object.assign(new Error(fixture.error.message), fixture.error);
}
childProcess.spawnSync = (_command, arguments_) => {
  if (arguments_.includes("build")) return { status: 0, stdout: "", stderr: "" };
  if (arguments_.includes("fuzz")) return fixture;
  throw new Error("unexpected CLI invocation");
};
syncBuiltinESMExports();
`,
    );

    const result = execute(
      process.execPath,
      [
        "--import",
        pathToFileURL(preload).href,
        "scripts/tree-sitter.js",
        "fuzz-all",
      ],
      root,
      fixture.expectedStatus,
      commandTimeoutMs,
    );
    assert.equal(
      result.stdout,
      fixture.stdout.repeat(
        fixture.expectedStatus === 0 ? configuration.grammars.length : 1,
      ),
    );
    assert.equal(
      result.stderr,
      fixture.stderr + (fixture.expectedDiagnostic ?? ""),
    );
  });
}

test("npm archives reproduce all generated files for every grammar", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "grammar-dist-"));
  const directory = scratch.path;
  const source = unpackNpmArchive(directory);
  assertLicenses(source);

  const modules = join(directory, "node_modules");
  mkdirSync(modules);
  symlinkSync(
    dirname(fileURLToPath(import.meta.resolve("tree-sitter-cli/package.json"))),
    join(modules, "tree-sitter-cli"),
    "junction",
  );
  const check = join("scripts", "check-generated.js");
  cpSync(join(root, check), join(source, check));
  checkGenerated(source, 0);
});
