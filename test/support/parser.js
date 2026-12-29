import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before } from "node:test";
import Parser from "tree-sitter";
import { createTreeSitter } from "../../scripts/tree-sitter.js";
import { issueSignatures, parseCst, publicNodes } from "./cst.js";

export function createParser(language) {
  const parser = new Parser();
  parser.setLanguage(language);
  return parser;
}

export function applyEdits(source, edits) {
  let bytes = Buffer.from(source);
  for (const edit of edits) {
    const { byte, deleteBytes, insert } = edit;
    const description = JSON.stringify(edit);
    assert.ok(
      Number.isSafeInteger(byte) && byte >= 0,
      `invalid byte offset: ${description}`,
    );
    assert.ok(
      Number.isSafeInteger(deleteBytes) && deleteBytes >= 0,
      `invalid deletion length: ${description}`,
    );
    assert.equal(typeof insert, "string", `invalid insertion: ${description}`);
    assert.ok(
      byte <= bytes.length && deleteBytes <= bytes.length - byte,
      `edit exceeds ${bytes.length} source bytes: ${description}`,
    );
    bytes = Buffer.concat([
      bytes.subarray(0, byte),
      Buffer.from(insert),
      bytes.subarray(byte + deleteBytes),
    ]);
  }
  return bytes;
}

function formatEdit({ byte, deleteBytes, insert }) {
  return `${byte} ${deleteBytes} ${insert}`;
}

let runner;

before(() => {
  runner = createTreeSitter();
});
after(() => runner?.close());

const commandTimeoutMs = 60_000;
const cstOutputLimitBytes = 16 * 1024 * 1024;

function runParserCommand(args, options = {}) {
  const result = runner.run(args, {
    timeout: commandTimeoutMs,
    maxBuffer: cstOutputLimitBytes,
    ...options,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.ok(
    result.status === 0 || result.status === 1,
    (result.stdout ?? "") + result.stderr,
  );
  return result;
}

export const collatingTerms = [
  ["collating_symbol", "."],
  ["equivalence_class", "="],
];

let fixtureNumber = 0;

export function runParse(scope, source, args, edits = [], options = {}) {
  const path = join(runner.directory, `fixture-${fixtureNumber++}.sed`);
  writeFileSync(path, source);
  return runParserCommand(
    [
      "parse",
      "--encoding",
      "utf8",
      "--scope",
      scope,
      ...args,
      path,
      ...(edits.length ? ["--edits", ...edits.map(formatEdit)] : []),
    ],
    options,
  );
}

export function parse(scope, source, edits = []) {
  const result = runParse(scope, source, ["--cst"], edits);
  result.nodes = parseCst(result.stdout, applyEdits(source, edits));
  return result;
}

export function parseSuccessfully(scope, source, edits = []) {
  const result = parse(scope, source, edits);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /^[0-9: \t-]+•/m, result.stdout);
  return result;
}

export function assertIncrementalContract(fresh, incremental, context) {
  const freshIssues = issueSignatures(fresh.nodes);
  assert.deepEqual(
    issueSignatures(incremental.nodes),
    freshIssues,
    `${context}: fresh and incremental issue signatures differ`,
  );
  assert.deepEqual(
    publicNodes(incremental.nodes),
    publicNodes(fresh.nodes),
    `${context}: fresh and incremental public CSTs differ`,
  );
  if (fresh.status === 0 && freshIssues.length === 0) {
    assert.equal(incremental.status, 0, `${context}: normal source has errors`);
    assert.deepEqual(
      incremental.nodes,
      fresh.nodes,
      `${context}: fresh and incremental CSTs differ`,
    );
  }
}
