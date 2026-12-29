import assert from "node:assert/strict";
import { test } from "node:test";
import { grammars } from "../scripts/tree-sitter.js";
import { issuePaths, sourceEndPoint } from "./support/cst.js";
import { parseSuccessfully, runParse } from "./support/parser.js";

const summaryTimeoutMicros = 10_000_000;

function parseSummary(scope, source, timeoutMicros = summaryTimeoutMicros) {
  const result = runParse(scope, source, [
    "--quiet",
    "--json-summary",
    "--timeout",
    String(timeoutMicros),
  ]);
  const start = result.stdout.indexOf("{\n");
  assert.notEqual(start, -1, "parser produced no summary");
  const { parse_summaries: summaries } = JSON.parse(result.stdout.slice(start));
  assert.equal(summaries?.length, 1, "parser produced no complete root");
  const summary = summaries[0];
  assert.equal(
    `${summary.end.row}:${summary.end.column}`,
    sourceEndPoint(source),
    "root must reach the source end",
  );
  assert.equal(
    summary.bytes,
    Buffer.byteLength(source),
    "parser omitted source bytes",
  );
  return summary;
}

function parseCstWithin(scope, source, timeoutMs, context) {
  const result = runParse(scope, source, ["--cst"], [], {
    stdio: ["ignore", "ignore", "pipe"],
    timeout: timeoutMs,
  });
  assert.equal(result.status, 0, `${context}\n${result.stderr}`);
}

const largeReplacementCharacters = 80_000;
const largeCommandCount = 16_000;
const nestedBlockDepth = 2_000;
const printedCommandCount = 50_000;
const cstPrintTimeoutMs = 60_000;
const immediateParserTimeoutMicros = 1;

for (const grammar of grammars) {
  for (const [name, source] of [
    ["long replacement", `s/a/${"x".repeat(largeReplacementCharacters)}/\n`],
    ["wide command list", "p;".repeat(largeCommandCount)],
    [
      "deep blocks",
      `${"{".repeat(nestedBlockDepth)}p;${"}".repeat(nestedBlockDepth)}\n`,
    ],
  ]) {
    test(`${grammar.name}: large tokens, command lists and nested blocks parse through EOF: ${name}`, () => {
      assert.equal(parseSummary(grammar.scope, source).successful, true, name);
    });
  }
}

for (const grammar of grammars) {
  for (const [name, source] of [
    ["wide command list", "p;".repeat(printedCommandCount)],
    ["tall command list", "p\n".repeat(printedCommandCount)],
  ]) {
    test(`${grammar.name}: wide and tall command lists print their CST within the time limit: ${name}`, () => {
      parseCstWithin(grammar.scope, source, cstPrintTimeoutMs, name);
    });
  }
}

for (const grammar of grammars) {
  test(`${grammar.name}: a parser timeout cannot pass as complete recovery`, () => {
    assert.throws(() =>
      parseSummary(
        grammar.scope,
        "p;".repeat(largeCommandCount),
        immediateParserTimeoutMicros,
      ),
    );
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: long unterminated replacements parse through EOF`, () => {
    const replacementCharacters = 80_000;
    const source = `s/a/${"x".repeat(replacementCharacters)}`;
    const result = parseSuccessfully(grammar.scope, source);
    assert.deepEqual(issuePaths(result.nodes), [
      "incomplete_syntax/unterminated_replacement",
    ]);
  });
}
