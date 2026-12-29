import assert from "node:assert/strict";
import { test } from "node:test";
import { posix_sed, posix_sed_ere } from "@konomanoasa/tree-sitter-posix-sed";
import Parser from "tree-sitter";

const cases = [
  { name: "posix_sed", language: posix_sed },
  { name: "posix_sed_ere", language: posix_sed_ere },
];

for (const { name, language } of cases) {
  test(`Node.js parses empty input and runs the bundled highlights query for ${name}`, () => {
    const parser = new Parser();
    parser.setLanguage(language);
    assert.equal(parser.getLanguage(), language);
    const root = parser.parse("").rootNode;
    assert.ok(root);
    assert.ok(language.nodeTypeInfo.length > 0);
    const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
    query.captures(root);
  });
}
