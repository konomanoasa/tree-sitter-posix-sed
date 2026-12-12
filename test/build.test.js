import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { root } from "../scripts/tree-sitter.js";
import {
  assertArchiveGrammars,
  checkGenerated,
  configuration,
  referencePlatform,
  unpackNpmArchive,
} from "./support/build.js";

const { grammars } = configuration;

test("npm metadata matches the grammar and license", {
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
  assert.deepEqual(
    grammars.map((grammar) => [grammar.name, grammar["file-types"]]),
    [
      ["posix_sed", ["sed"]],
      ["posix_sed_ere", ["sed"]],
    ],
  );
});

test("generation reports stale and missing files without rewriting them", {
  skip: !referencePlatform,
}, () => {
  const cache = join(root, "node_modules", ".cache");
  mkdirSync(cache, { recursive: true });
  const directory = mkdtempSync(join(cache, "generated-check-"));
  try {
    const paths = new Set([
      "package.json",
      "scripts",
      "tree-sitter.json",
      "common",
    ]);
    for (const { path, "external-files": files } of configuration.grammars) {
      paths.add(join(path, "grammar.js"));
      paths.add(join(path, "src"));
      for (const file of files ?? []) paths.add(file);
    }
    for (const path of paths)
      cpSync(join(root, path), join(directory, path), { recursive: true });

    checkGenerated(directory, 0);
    const changedFiles = [];
    const missingFiles = [];
    const headers = grammars.map(({ path }) => join(path, "src", "tokens.h"));
    for (const path of [
      ...headers,
      ...grammars.map(({ path }) => join(path, "src", "node-types.json")),
    ]) {
      const changed = `${readFileSync(join(directory, path), "utf8")}\n`;
      writeFileSync(join(directory, path), changed);
      changedFiles.push([path, changed]);
    }
    for (const { path } of grammars) {
      const parser = join(path, "src", "parser.c");
      rmSync(join(directory, parser));
      missingFiles.push(parser);
    }

    const stale = checkGenerated(directory, 1);
    for (const [path, expected] of changedFiles) {
      assert.ok(stale.includes(path), stale);
      assert.equal(readFileSync(join(directory, path), "utf8"), expected);
    }
    for (const path of missingFiles) {
      assert.ok(stale.includes(path), stale);
      assert.equal(existsSync(join(directory, path)), false);
    }

    for (const header of headers) rmSync(join(directory, header));
    const missing = checkGenerated(directory, 1);
    for (const header of headers) {
      assert.ok(missing.includes(header), missing);
      assert.equal(existsSync(join(directory, header)), false);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("fuzz-all reports failed corpus cases and CLI failures", () => {
  const directory = mkdtempSync(join(tmpdir(), "tree-sitter-fuzz-exit-#-"));
  const preload = join(directory, "cli.mjs");
  const script = join(root, "scripts", "tree-sitter.js");
  const fixtures = [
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
  ];
  try {
    for (const fixture of fixtures) {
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
      const result = spawnSync(
        process.execPath,
        ["--import", pathToFileURL(preload).href, script, "fuzz-all"],
        {
          encoding: "utf8",
          timeout: 60_000,
          killSignal: "SIGKILL",
        },
      );
      assert.ifError(result.error);
      assert.equal(
        result.status,
        fixture.expectedStatus,
        `${fixture.name}\n${result.stdout}${result.stderr}`,
      );
      assert.equal(
        result.stdout,
        fixture.stdout.repeat(
          fixture.expectedStatus === 0 ? configuration.grammars.length : 1,
        ),
        `${fixture.name}: CLI stdout differs`,
      );
      assert.equal(
        result.stderr,
        fixture.stderr + (fixture.expectedDiagnostic ?? ""),
        `${fixture.name}: CLI stderr differs`,
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("npm archives contain reproducible grammars for every language", () => {
  const directory = mkdtempSync(join(tmpdir(), "grammar-dist-"));
  try {
    const source = unpackNpmArchive(directory);
    assertArchiveGrammars(source, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
