import assert from "node:assert/strict";
import { test } from "node:test";
import { grammars } from "../scripts/tree-sitter.js";
import {
  assertNoNodes,
  issuePaths,
  issueSignatures,
  nodeRange,
  publicNodes,
  subtree,
  syntaxSignatures,
} from "./support/cst.js";
import {
  applyEdits,
  assertIncrementalContract,
  parse,
  parseSuccessfully,
} from "./support/parser.js";

function directDelimiterLeafLines(nodes, ownerType) {
  const owner = nodes.findIndex(({ kind }) => kind === ownerType);
  assert.notEqual(owner, -1, `missing ${ownerType}`);
  return nodes
    .filter(({ parent, kind }) => parent === owner && kind.startsWith('"'))
    .map(
      ({ start, end, kind }) => `${start.join(":")} - ${end.join(":")} ${kind}`,
    );
}

const verbOperands = {
  "{": "p;}",
  a: "\\\nx",
  b: "",
  c: "\\\nx",
  d: "",
  D: "",
  g: "",
  G: "",
  h: "",
  H: "",
  i: "\\\nx",
  l: "",
  n: "",
  N: "",
  p: "",
  P: "",
  q: "",
  r: " file",
  s: "/a/b/",
  t: "",
  w: " file",
  x: "",
  y: "/a/b/",
  ":": "x",
  "=": "",
  "#": "c",
};

const addressPrefixes = ["1 ", "1\t", "1!", "1 !", "$ ", "/x/ ", "\\,x, "];

for (const grammar of grammars) {
  test(`${grammar.name}: a control escape diagnoses its NUL argument at the source byte`, () => {
    for (const { prefix, suffix, range, regex } of [
      { prefix: "/\\c", suffix: "/p", range: "[0, 3] - [0, 4]", regex: true },
      {
        prefix: "/\\x5c\\c",
        suffix: "/p",
        range: "[0, 7] - [0, 8]",
        regex: true,
      },
      { prefix: "s/a/\\c", suffix: "/", range: "[0, 6] - [0, 7]" },
      { prefix: "y/\\c", suffix: "/x/", range: "[0, 4] - [0, 5]" },
      { prefix: "a\\\n\\c", suffix: "\n", range: "[1, 2] - [1, 3]" },
    ]) {
      const source = `${prefix}\0${suffix}`;
      const fresh = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(issueSignatures(fresh.nodes), [
        {
          outcome: regex ? "invalid_syntax" : "nonconforming_syntax",
          reason: regex
            ? "invalid_regular_expression_character"
            : "nul_character",
          range,
        },
      ]);
      const repaired = parseSuccessfully(grammar.scope, `${prefix}@${suffix}`);
      assert.deepEqual(issueSignatures(repaired.nodes), []);
      assertIncrementalContract(
        repaired,
        parseSuccessfully(grammar.scope, source, [
          { byte: prefix.length, deleteBytes: 1, insert: "@" },
        ]),
        source,
      );
    }
    assert.deepEqual(
      issuePaths(parseSuccessfully(grammar.scope, "/\\c").nodes),
      [
        "incomplete_syntax/invalid_control_escape",
        "incomplete_syntax/unterminated_regular_expression",
        "incomplete_syntax/missing_function",
      ],
    );
  });

  test(`${grammar.name}: an escape keeps its node before an invalid byte`, () => {
    const interval =
      grammar.name === "posix_sed" ? ["/a\\{", "\\}/p"] : ["/a{", "}/p"];
    for (const { byte, regexReason, reason } of [
      {
        byte: 0,
        regexReason: "invalid_regular_expression_character",
        reason: "nul_character",
      },
      {
        byte: 0xff,
        regexReason: "invalid_encoding",
        reason: "invalid_encoding",
      },
    ]) {
      for (const [prefix, spelling, suffix, kind] of [
        ["/", "\\c", "*/p", "sed_character_escape"],
        ["/", "\\x5c", "*/p", "sed_character_escape"],
        [interval[0], "\\c", interval[1], "sed_character_escape"],
        [interval[0], "\\d092", interval[1], "sed_character_escape"],
        ["s/a/", "\\c", "/", "replacement_escape"],
        ["y/", "\\c", "/x/", "translation_escape"],
        ["a\\\n", "\\c", "\n", "text_escape"],
      ]) {
        const start = prefix.length;
        const end = start + spelling.length;
        const source = Buffer.concat([
          Buffer.from(prefix + spelling),
          Buffer.from([byte]),
          Buffer.from(suffix),
        ]);
        const context = JSON.stringify(source.toString("latin1"));
        const fresh = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(
          fresh.nodes
            .filter(
              ({ field, kind: type }) => field === "issue" || type === kind,
            )
            .map(({ kind, startByte, endByte }) => [kind, startByte, endByte]),
          [
            [kind, start, end],
            ["syntax_issue", end, end + 1],
          ],
          context,
        );
        assert.equal(
          issueSignatures(fresh.nodes)[0].reason,
          kind === "sed_character_escape" ? regexReason : reason,
          context,
        );
        const history = Buffer.concat([
          Buffer.from(`${prefix}${spelling}a`),
          source.subarray(end),
        ]);
        assertIncrementalContract(
          fresh,
          parse(grammar.scope, history, [
            { byte: end, deleteBytes: 1, insert: "" },
          ]),
          context,
        );
      }
    }
  });

  test(`${grammar.name}: expanded and residual backslashes are incomplete only at EOF`, () => {
    for (const { prefix, delimiter, start } of [
      { prefix: "s/a\\x5c", delimiter: "/", start: 3 },
      { prefix: "s/\\c\\\\\\", delimiter: "/", start: 6 },
    ]) {
      const end = prefix.length;
      const range = `[0, ${start}] - [0, ${end}]`;
      const original = parseSuccessfully(grammar.scope, prefix);
      assert.deepEqual(issueSignatures(original.nodes)[0], {
        outcome: "incomplete_syntax",
        reason: "incomplete_regular_expression_escape",
        range,
      });
      for (const suffix of [delimiter, "\n"]) {
        const source = prefix + suffix;
        const terminated = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(issueSignatures(terminated.nodes)[0], {
          outcome: "undefined_syntax",
          reason: "trailing_regular_expression_backslash",
          range,
        });
        if (suffix === delimiter) {
          assert.ok(
            terminated.nodes.some(
              ({ field, kind, startByte, endByte }) =>
                field === "middle" &&
                kind === "delimiter" &&
                startByte === end &&
                endByte === end + 1,
            ),
          );
        }
        assertIncrementalContract(
          terminated,
          parseSuccessfully(grammar.scope, prefix, [
            { byte: end, deleteBytes: 0, insert: suffix },
          ]),
          source,
        );
        assertIncrementalContract(
          original,
          parseSuccessfully(grammar.scope, source, [
            { byte: end, deleteBytes: 1, insert: "" },
          ]),
          prefix,
        );
      }
    }
  });

  test(`${grammar.name}: labels preserve decoded characters and invalid bytes at any length`, () => {
    const longLabelBytes = 256;
    for (const { label, issues, pieces } of [
      { label: "Ab0._-xy", issues: [], pieces: [[0, 8]] },
      { label: "abcdefghi", issues: [], pieces: [[0, 9]] },
      {
        label: "a".repeat(longLabelBytes),
        issues: [],
        pieces: [[0, longLabelBytes]],
      },
      { label: "a@$b", issues: [], pieces: [[0, 4]] },
      {
        label: "é日本語",
        issues: [],
        pieces: [[0, 11]],
      },
      { label: "é\uFFFD\\x", issues: [], pieces: [[0, 7]] },
      {
        label: "abcdefghi@",
        issues: [],
        pieces: [[0, 10]],
      },
      { label: "a\r\v\f@é", issues: [], pieces: [[0, 7]] },
      {
        label: "abcdefghi\0",
        issues: [
          {
            outcome: "nonconforming_syntax",
            reason: "nul_character",
            start: 9,
            end: 10,
          },
        ],
        pieces: [[0, 9]],
      },
      {
        label: Buffer.from("abcdefghi\xff", "latin1"),
        issues: [
          {
            outcome: "invalid_syntax",
            reason: "invalid_encoding",
            start: 9,
            end: 10,
          },
        ],
        pieces: [[0, 9]],
      },
    ]) {
      for (const prefix of [":", "b ", "t "]) {
        const source = Buffer.concat([Buffer.from(prefix), Buffer.from(label)]);
        const result = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(
          issueSignatures(result.nodes),
          issues.map(({ outcome, reason, start, end }) => ({
            outcome,
            reason,
            range: `[0, ${prefix.length + start}] - [0, ${prefix.length + end}]`,
          })),
          source.toString("hex"),
        );
        assert.deepEqual(
          result.nodes
            .filter(({ kind }) => kind === "label_literal")
            .map(({ startByte, endByte }) => [
              startByte - prefix.length,
              endByte - prefix.length,
            ]),
          pieces,
          source.toString("hex"),
        );
      }
    }
  });

  test(`${grammar.name}: label edits preserve lengths and update comment boundaries`, () => {
    for (const { source, edit, expected } of [
      {
        source: "bp",
        edit: { byte: 1, deleteBytes: 0, insert: " " },
        expected: "b p",
      },
      {
        source: "t !",
        edit: { byte: 1, deleteBytes: 1, insert: "" },
        expected: "t!",
      },
      {
        source: ":abcdefgh",
        edit: { byte: 9, deleteBytes: 0, insert: "i" },
        expected: ":abcdefghi",
      },
      {
        source: ":abcdefghi",
        edit: { byte: 9, deleteBytes: 1, insert: "" },
        expected: ":abcdefgh",
      },
      {
        source: ":abcdefghi",
        edit: { byte: 10, deleteBytes: 0, insert: "#" },
        expected: ":abcdefghi#",
      },
      {
        source: ":abcdefghi#",
        edit: { byte: 10, deleteBytes: 1, insert: "" },
        expected: ":abcdefghi",
      },
      {
        source: ":abcdefghi",
        edit: { byte: 5, deleteBytes: 1, insert: "é" },
        expected: ":abcdéfghi",
      },
      {
        source: ":abcdéfghi",
        edit: { byte: 5, deleteBytes: 2, insert: "e" },
        expected: ":abcdefghi",
      },
      {
        source: "b abcdefghi\np",
        edit: { byte: 11, deleteBytes: 0, insert: "@" },
        expected: "b abcdefghi@\np",
      },
      {
        source: "t abcdefghi@\np",
        edit: { byte: 11, deleteBytes: 1, insert: "" },
        expected: "t abcdefghi\np",
      },
    ]) {
      assert.deepEqual(applyEdits(source, [edit]), Buffer.from(expected));
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, expected),
        parseSuccessfully(grammar.scope, source, [edit]),
        expected,
      );
    }
  });

  test(`${grammar.name}: edits cross adopted escape and operand boundaries without changing incremental results`, () => {
    for (const { source, edit, expected } of [
      {
        source: "/\\q/p",
        edit: { byte: 2, deleteBytes: 1, insert: "w" },
        expected: "/\\w/p",
      },
      {
        source: "/\\w/p",
        edit: { byte: 2, deleteBytes: 1, insert: "q" },
        expected: "/\\q/p",
      },
      {
        source: "a\\\n\\q\np",
        edit: { byte: 4, deleteBytes: 1, insert: "n" },
        expected: "a\\\n\\n\np",
      },
      {
        source: "s/a/\\q/",
        edit: { byte: 5, deleteBytes: 1, insert: "U" },
        expected: "s/a/\\U/",
      },
      {
        source: "s/a/b/wp",
        edit: { byte: 8, deleteBytes: 0, insert: " file" },
        expected: "s/a/b/wp file",
      },
      {
        source: "s/a/b/wp",
        edit: { byte: 8, deleteBytes: 0, insert: "\n" },
        expected: "s/a/b/wp\n",
      },
      {
        source: "s*a\\**x*",
        edit: { byte: 5, deleteBytes: 0, insert: "\\*" },
        expected: "s*a\\*\\**x*",
      },
      {
        source: "s*a\\*\\**x*",
        edit: { byte: 5, deleteBytes: 2, insert: "" },
        expected: "s*a\\**x*",
      },
      ...(grammar.name === "posix_sed_ere"
        ? [
            {
              source: "s|a\\|b|x|",
              edit: { byte: 5, deleteBytes: 1, insert: "" },
              expected: "s|a\\||x|",
            },
            {
              source: "s?a\\??x?",
              edit: { byte: 3, deleteBytes: 0, insert: "*" },
              expected: "s?a*\\??x?",
            },
          ]
        : []),
    ]) {
      assert.deepEqual(applyEdits(source, [edit]), Buffer.from(expected));
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, expected),
        parseSuccessfully(grammar.scope, source, [edit]),
        expected,
      );
    }
  });

  test(`${grammar.name}: a comma permits both interval bounds to be omitted`, () => {
    const [opening, closing] =
      grammar.name === "posix_sed" ? ["\\{", "\\}"] : ["{", "}"];
    const prefix = `/a${opening}`;
    const empty = `${prefix}${closing}/p`;
    const unbounded = `${prefix},${closing}/p`;
    const missing = parseSuccessfully(grammar.scope, empty);
    const complete = parseSuccessfully(grammar.scope, unbounded);
    assert.deepEqual(issuePaths(missing.nodes), [
      "undefined_syntax/missing_interval_minimum",
    ]);
    assert.deepEqual(issuePaths(complete.nodes), []);
    assertNoNodes(complete.nodes, "duplication_count");
    assertIncrementalContract(
      complete,
      parseSuccessfully(grammar.scope, empty, [
        { byte: prefix.length, deleteBytes: 0, insert: "," },
      ]),
      unbounded,
    );
    assertIncrementalContract(
      missing,
      parseSuccessfully(grammar.scope, unbounded, [
        { byte: prefix.length, deleteBytes: 1, insert: "" },
      ]),
      empty,
    );
  });

  test(`${grammar.name}: editing hyphen runs regroups ranges and class endpoints`, () => {
    for (const { source, issues } of [
      { source: "/[a-b---c-d]/p", issues: [] },
      { source: "/[[:alpha:]---c]/p", issues: [] },
      { source: "/[a---[:alpha:]]/p", issues: [] },
      {
        source: "/[a----[:alpha:]]/p",
        issues: ["undefined_syntax/character_class_range_end"],
      },
      { source: "/[a-----[:alpha:]]/p", issues: [] },
      { source: "/[a------[=c=]]/p", issues: [] },
      {
        source: "/[a-------[=c=]]/p",
        issues: ["unspecified_syntax/equivalence_class_range_end"],
      },
      {
        source: "/[a----c-d]/p",
        issues: ["undefined_syntax/shared_range_endpoint"],
      },
      { source: "/[a----]/p", issues: [] },
    ]) {
      const fresh = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(issuePaths(fresh.nodes), issues, source);
      const start = source.indexOf("---");
      assert.notEqual(start, -1);
      const byte = start + 2;
      for (const [remove, insert] of [
        ["", "-"],
        ["-", ""],
      ]) {
        const initial =
          source.slice(0, byte) + remove + source.slice(byte + insert.length);
        assertIncrementalContract(
          fresh,
          parseSuccessfully(grammar.scope, initial, [
            { byte, deleteBytes: remove.length, insert },
          ]),
          `${initial} to ${source}`,
        );
      }
    }
  });

  test(`${grammar.name}: delimiter escapes keep interval roles and source leaves`, () => {
    const [opening, closing] =
      grammar.name === "posix_sed" ? ["\\{", "\\}"] : ["{", "}"];
    const cases = [
      {
        delimiter: ",",
        body: "1\\,2",
        pieces: [
          ["minimum", "duplication_count", 0, 1],
          [null, "escaped_delimiter", 1, 3],
          ["maximum", "duplication_count", 3, 4],
        ],
        issues: [],
      },
      {
        delimiter: "1",
        body: "\\12,2\\1",
        pieces: [
          ["minimum", "escaped_delimiter", 0, 2],
          ["minimum", "duplication_count", 2, 3],
          ["maximum", "duplication_count", 4, 5],
          ["maximum", "escaped_delimiter", 5, 7],
        ],
        issues: [],
      },
      {
        delimiter: ",",
        body: "1\\,2\\,3",
        pieces: [
          ["minimum", "duplication_count", 0, 1],
          [null, "escaped_delimiter", 1, 3],
          ["maximum", "duplication_count", 3, 4],
          [null, "escaped_delimiter", 4, 6],
          ["maximum", "duplication_count", 6, 7],
        ],
        issues: [
          { reason: "unexpected_interval_separator", first: 4, last: 6 },
        ],
      },
      {
        delimiter: ",",
        body: "\\,2",
        pieces: [
          [null, "escaped_delimiter", 0, 2],
          ["maximum", "duplication_count", 2, 3],
        ],
        issues: [],
      },
    ];
    for (const { delimiter, body, pieces, issues } of cases) {
      const source = `s${delimiter}a${opening}${body}${closing}${delimiter}b${delimiter}`;
      const start = 3 + opening.length;
      const fresh = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(
        issueSignatures(fresh.nodes),
        issues.map(({ reason, first, last }) => ({
          outcome: "undefined_syntax",
          reason,
          range: `[0, ${start + first}] - [0, ${start + last}]`,
        })),
        source,
      );
      assert.deepEqual(
        fresh.nodes
          .filter(({ kind }) =>
            ["duplication_count", "escaped_delimiter"].includes(kind),
          )
          .map(({ field, kind, startByte, endByte }) => [
            field,
            kind,
            startByte - start,
            endByte - start,
          ]),
        pieces,
        source,
      );
      const escapeStart = source.indexOf(`\\${delimiter}`);
      const edits = [
        { byte: escapeStart + 1, deleteBytes: 1, insert: "x" },
        { byte: escapeStart + 1, deleteBytes: 1, insert: delimiter },
      ];
      assertIncrementalContract(
        fresh,
        parseSuccessfully(grammar.scope, source, edits),
        source,
      );
    }
  });

  test(`${grammar.name}: substitution flag issues converge after removing a preceding command`, () => {
    for (const source of [
      "s/a/b/2g",
      "s/a/b/g2",
      "s/a/b/gip2",
      "s/a/b/wg file",
      "s/a/b/wwg file",
      "s/a/b/2wg file",
      "s/a/b/gw2 file",
      "s/a/b/w2g file",
      "s/a/b/2gg3",
      "s/a/b/gipw file",
      "s/a/b/w g2",
      "s/a/b/2ip",
      "s/a/b/gg",
    ]) {
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, source),
        parseSuccessfully(grammar.scope, `p\n${source}`, [
          { byte: 0, deleteBytes: 2, insert: "" },
        ]),
        source,
      );
    }
  });
}

test("posix_sed_ere: a trailing interval backslash can start a numeric or delimiter escape at EOF", () => {
  for (const { source, suffix, range } of [
    { source: "/a{\\", suffix: "x31}/p", range: "[0, 3] - [0, 4]" },
    { source: "/\\x5c[a{\\", suffix: "x31}]/p", range: "[0, 8] - [0, 9]" },
    { source: "s/a{1\\", suffix: "x2c2}/b/", range: "[0, 5] - [0, 6]" },
    { source: "sxa{1,\\", suffix: "d50}xbx", range: "[0, 6] - [0, 7]" },
    { source: "s1a{\\", suffix: "1}1b1", range: "[0, 4] - [0, 5]" },
    { source: "s,a{1\\", suffix: ",2},b,", range: "[0, 5] - [0, 6]" },
    { source: "s2a{1,\\", suffix: "2}2b2", range: "[0, 6] - [0, 7]" },
    { source: "s}a{1\\", suffix: "}}b}", range: "[0, 5] - [0, 6]" },
  ]) {
    const original = parseSuccessfully("source.posix_sed.ere", source);
    const interval = original.nodes.findIndex(
      ({ kind }) => kind === "ere_dupl_symbol",
    );
    assert.notEqual(interval, -1, source);
    assert.deepEqual(
      issueSignatures(original.nodes, interval),
      [
        {
          outcome: "incomplete_syntax",
          reason: "incomplete_regular_expression_escape",
          range,
        },
        {
          outcome: "incomplete_syntax",
          reason: "missing_interval_close",
          range: `[0, ${source.length}] - [0, ${source.length}]`,
        },
      ],
      source,
    );
    const completed = parseSuccessfully(
      "source.posix_sed.ere",
      source + suffix,
    );
    assert.deepEqual(issueSignatures(completed.nodes), [], source + suffix);
    assertIncrementalContract(
      completed,
      parseSuccessfully("source.posix_sed.ere", source, [
        { byte: source.length, deleteBytes: 0, insert: suffix },
      ]),
      source + suffix,
    );
    assertIncrementalContract(
      original,
      parseSuccessfully("source.posix_sed.ere", source + suffix, [
        { byte: source.length, deleteBytes: suffix.length, insert: "" },
      ]),
      source,
    );
    const terminated = parseSuccessfully("source.posix_sed.ere", `${source}\n`);
    assert.deepEqual(
      issueSignatures(terminated.nodes).filter(({ reason }) =>
        [
          "incomplete_regular_expression_escape",
          "invalid_interval_character",
        ].includes(reason),
      ),
      [
        {
          outcome: "undefined_syntax",
          reason: "invalid_interval_character",
          range,
        },
      ],
      source,
    );
    assertIncrementalContract(
      terminated,
      parseSuccessfully("source.posix_sed.ere", source, [
        { byte: source.length, deleteBytes: 0, insert: "\n" },
      ]),
      source,
    );
  }
});

for (const grammar of grammars) {
  test(`${grammar.name}: replacing an interval count preserves its resulting public CST`, () => {
    const [opening, closing] =
      grammar.name === "posix_sed" ? ["\\{", "\\}"] : ["{", "}"];
    const start = 3 + opening.length;
    for (const body of [
      "",
      "\\,",
      "q\\zq",
      ",2",
      "q,2",
      "1qq2,3zz4",
      "1,2,,3",
    ]) {
      const source = `s/a${opening}${body}${closing}/x/`;
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, source),
        parse(grammar.scope, `s/a${opening}1${closing}/x/`, [
          { byte: start, deleteBytes: 1, insert: body },
        ]),
        source,
      );
    }
  });

  test(`${grammar.name}: empty compound terms report payload and closing separately`, () => {
    for (const marker of [":", ".", "="]) {
      for (const { suffix, faults } of [
        {
          suffix: `${marker}]]/x/`,
          faults: [["undefined_syntax", "missing_bracket_term_payload"]],
        },
        {
          suffix: "",
          faults: [
            ["incomplete_syntax", "missing_bracket_term_payload"],
            ["incomplete_syntax", "missing_bracket_term_close"],
            ["incomplete_syntax", "unclosed_bracket_expression"],
            ["incomplete_syntax", "unterminated_regular_expression"],
          ],
        },
        {
          suffix: "\n",
          faults: [
            ["undefined_syntax", "missing_bracket_term_payload"],
            ["undefined_syntax", "missing_bracket_term_close"],
            ["undefined_syntax", "unclosed_bracket_expression"],
            ["nonconforming_syntax", "unterminated_regular_expression"],
          ],
        },
      ]) {
        const source = `s/[[${marker}${suffix}`;
        const result = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(
          issueSignatures(result.nodes),
          faults.map(([outcome, reason]) => ({
            outcome,
            reason,
            range: "[0, 5] - [0, 5]",
          })),
          source,
        );
      }
    }
  });

  test(`${grammar.name}: NUL runs converge after splitting and merging their bytes`, () => {
    for (const source of [
      "s/a/\\\0\0\0/",
      "y/\\\0\0\0/x/",
      "/\\\0\0\0/p",
      "s/a/x/qq\0\0rrp",
    ]) {
      const at = source.indexOf("\0");
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, source),
        parse(grammar.scope, source, [
          { byte: at + 1, deleteBytes: 0, insert: "z" },
          { byte: at + 1, deleteBytes: 1, insert: "" },
        ]),
        source,
      );
    }
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: block ownership converges after removing and restoring trailing blanks`, () => {
    for (const { source, byte, blanks } of [
      { source: "{p;} \t", byte: 4, blanks: " \t" },
      { source: "{p;}\t \n", byte: 4, blanks: "\t " },
      { source: "{p;} \t;q\n", byte: 4, blanks: " \t" },
      { source: "{{p;}\t ;} \n", byte: 5, blanks: "\t " },
    ]) {
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, source),
        parse(grammar.scope, source, [
          { byte, deleteBytes: blanks.length, insert: "" },
          { byte, deleteBytes: 0, insert: blanks },
        ]),
        source,
      );
    }
  });

  test(`${grammar.name}: replacing a block separator with blanks preserves recovery`, () => {
    const source = "{p;} \tq\n";
    assertIncrementalContract(
      parseSuccessfully(grammar.scope, source),
      parse(grammar.scope, "{p;};q\n", [
        { byte: 4, deleteBytes: 1, insert: " \t" },
      ]),
      source,
    );
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: inserting blanks before closing braces preserves public ownership`, () => {
    for (const source of [
      "{p; \t}\n",
      "{ \t}\n",
      "{p; \t",
      " \t}p\n",
      "p; \t}\n",
      "p \t}\n",
      "{pq \t}",
      "{p\0 \t}",
      "{pq\0 \t}",
      "{{pq \t};}",
      "pq \t}",
    ]) {
      const byte = source.indexOf(" \t");
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, source),
        parse(grammar.scope, source.replace(" \t", ""), [
          { byte, deleteBytes: 0, insert: " \t" },
        ]),
        source,
      );
    }
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: closing brace layout follows unexpected text and decoding failures`, () => {
    for (const { bad, reasons } of [
      { bad: Buffer.from("q"), reasons: ["unexpected_command_text"] },
      {
        bad: Buffer.from([0]),
        reasons: ["unexpected_command_text", "nul_character"],
      },
      { bad: Buffer.from([0xff]), reasons: ["invalid_encoding"] },
    ]) {
      for (const blanks of [" ", "\t", " \t "]) {
        const source = Buffer.concat([
          Buffer.from("{p"),
          bad,
          Buffer.from(`${blanks}}`),
        ]);
        const fresh = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(issueSignatures(fresh.nodes), [
          ...reasons.map((reason) => ({
            outcome:
              reason === "invalid_encoding"
                ? "invalid_syntax"
                : "nonconforming_syntax",
            reason,
            range: "[0, 2] - [0, 3]",
          })),
          {
            outcome: "nonconforming_syntax",
            reason: "missing_command_separator",
            range: `[0, ${3 + blanks.length}] - [0, ${3 + blanks.length}]`,
          },
        ]);
        const edits = [
          { byte: 3, deleteBytes: blanks.length, insert: "" },
          { byte: 3, deleteBytes: 0, insert: blanks },
        ];
        assertIncrementalContract(
          fresh,
          parseSuccessfully(grammar.scope, source, edits),
          "restore brace layout after invalid character",
        );
      }
    }
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: known verbs stay functions after address blanks and negation`, () => {
    for (const [verb, operand] of Object.entries(verbOperands)) {
      for (const prefix of addressPrefixes) {
        const source = `${prefix}${verb}${operand}\n`;
        const result = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(
          issuePaths(result.nodes),
          verb === ":" || verb === "#"
            ? ["nonconforming_syntax/excess_address"]
            : [],
          `${JSON.stringify(source)}\n${result.stdout}`,
        );
        assertNoNodes(result.nodes, "ERROR", "MISSING", "unknown_function");
      }
    }
  });
}

for (const grammar of grammars) {
  const collatingTerms = [
    ["collating_symbol", "."],
    ["equivalence_class", "="],
  ];

  test(`${grammar.name}: bracket term payloads retain closing brackets`, () => {
    for (const [type, marker] of collatingTerms) {
      for (const [name, payload] of [
        ["leading bracket", "]a"],
        ["middle bracket", "a]b"],
        ["trailing bracket", "a]"],
        ["consecutive brackets", "a]]b"],
        ["regular expression delimiter", "a]/b"],
        ["other term closing delimiter", marker === "." ? "a]=]b" : "a].]b"],
      ]) {
        const source = `/[[${marker}${payload}${marker}]]/p\n`;
        const end = 4 + payload.length;
        const label = `${type}: ${name}`;
        const result = parseSuccessfully(grammar.scope, source);
        assertNoNodes(result.nodes, "syntax_issue", "ERROR", "MISSING");
        const owner = result.nodes.findIndex(({ kind }) => kind === type);
        assert.notEqual(owner, -1, label);
        assert.deepEqual(
          syntaxSignatures(result.nodes, undefined, owner),
          [
            `${type} [0, 2] - [0, ${end + 2}]`,
            '  "[" [0, 2] - [0, 3]',
            `  "${marker}" [0, 3] - [0, 4]`,
            `  element: collating_element_multi [0, 4] - [0, ${end}]`,
            `  "${marker}" [0, ${end}] - [0, ${end + 1}]`,
            `  "]" [0, ${end + 1}] - [0, ${end + 2}]`,
          ],
          label,
        );
        assert.deepEqual(
          directDelimiterLeafLines(result.nodes, "bracket_expression"),
          ['0:1 - 0:2 "["', `0:${end + 2} - 0:${end + 3} "]"`],
          label,
        );
        const position = 4 + payload.indexOf("]");
        const withoutBracket =
          source.slice(0, position) + source.slice(position + 1);
        assertIncrementalContract(
          result,
          parse(grammar.scope, withoutBracket, [
            { byte: position, deleteBytes: 0, insert: "]" },
          ]),
          `${label}: insert payload bracket`,
        );
        assertIncrementalContract(
          parseSuccessfully(grammar.scope, withoutBracket),
          parse(grammar.scope, source, [
            { byte: position, deleteBytes: 1, insert: "" },
          ]),
          `${label}: remove payload bracket`,
        );
      }
    }
  });

  test(`${grammar.name}: unterminated collating terms own brackets through the source boundary`, () => {
    for (const [type, marker] of collatingTerms) {
      for (const suffix of ["", "\np\n"]) {
        const source = `/[[${marker}a]b]]/p${suffix}`;
        const label = `${type}: ${suffix === "" ? "EOF" : "physical newline"}`;
        const result = parseSuccessfully(grammar.scope, source);
        const outcome =
          suffix === "" ? "incomplete_syntax" : "undefined_syntax";
        const commandOutcome =
          suffix === "" ? "incomplete_syntax" : "nonconforming_syntax";
        assert.deepEqual(
          issueSignatures(result.nodes),
          [
            {
              outcome,
              reason: "missing_bracket_term_close",
              range: "[0, 11] - [0, 11]",
            },
            {
              outcome,
              reason: "unclosed_bracket_expression",
              range: "[0, 11] - [0, 11]",
            },
            {
              outcome: commandOutcome,
              reason: "unterminated_regular_expression",
              range: "[0, 11] - [0, 11]",
            },
            {
              outcome: commandOutcome,
              reason: "missing_function",
              range: "[0, 11] - [0, 11]",
            },
          ],
          label,
        );
        const owner = result.nodes.findIndex(({ kind }) => kind === type);
        assert.notEqual(owner, -1, label);
        assert.equal(nodeRange(result.nodes[owner]), "[0, 2] - [0, 11]", label);
        assert.deepEqual(
          syntaxSignatures(result.nodes, ["collating_element_multi"]),
          ["element: collating_element_multi [0, 4] - [0, 11]"],
          label,
        );
        assert.deepEqual(
          directDelimiterLeafLines(result.nodes, type),
          ['0:2 - 0:3 "["', `0:3 - 0:4 "${marker}"`],
          label,
        );
        assertNoNodes(result.nodes, '"]"', "ERROR", "MISSING");
        assert.deepEqual(
          syntaxSignatures(result.nodes, ["print_function"]),
          suffix === "" ? [] : ["print_function [1, 0] - [1, 1]"],
          label,
        );
        const repaired = `/[[${marker}a]b${marker}]]/p${suffix}`;
        const fresh = parseSuccessfully(grammar.scope, repaired);
        assertNoNodes(fresh.nodes, "syntax_issue", "ERROR", "MISSING");
        assertIncrementalContract(
          result,
          parse(grammar.scope, repaired, [
            { byte: 7, deleteBytes: 1, insert: "" },
          ]),
          `${label}: remove closing marker`,
        );
        assertIncrementalContract(
          fresh,
          parse(grammar.scope, source, [
            { byte: 7, deleteBytes: 0, insert: marker },
          ]),
          `${label}: restore closing marker`,
        );
      }
    }
  });

  test(`${grammar.name}: bracket payload fragments retain closing brackets across NUL`, () => {
    for (const [type, marker] of collatingTerms) {
      const source = `/[[${marker}a]\0]b${marker}]]/p\n`;
      const result = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(
        issueSignatures(result.nodes),
        [
          {
            outcome: "invalid_syntax",
            reason: "invalid_regular_expression_character",
            range: "[0, 6] - [0, 7]",
          },
        ],
        type,
      );
      const owner = result.nodes.findIndex(({ kind }) => kind === type);
      assert.notEqual(owner, -1, type);
      assert.deepEqual(
        syntaxSignatures(result.nodes, undefined, owner),
        [
          `${type} [0, 2] - [0, 11]`,
          '  "[" [0, 2] - [0, 3]',
          `  "${marker}" [0, 3] - [0, 4]`,
          "  element: collating_element_multi [0, 4] - [0, 6]",
          "  issue: syntax_issue [0, 6] - [0, 7]",
          "    invalid_syntax [0, 6] - [0, 7]",
          "      invalid_regular_expression_character [0, 6] - [0, 7]",
          "  element: collating_element_multi [0, 7] - [0, 9]",
          `  "${marker}" [0, 9] - [0, 10]`,
          '  "]" [0, 10] - [0, 11]',
        ],
        type,
      );
      assertNoNodes(result.nodes, "ERROR", "MISSING");
      const history = `/[[${marker}a]q\0]b${marker}]]/p\n`;
      assertIncrementalContract(
        result,
        parse(grammar.scope, history, [
          { byte: 6, deleteBytes: 1, insert: "" },
        ]),
        `${type}: remove character before NUL`,
      );
      const repaired = `/[[${marker}a]c]b${marker}]]/p\n`;
      const fresh = parseSuccessfully(grammar.scope, repaired);
      assertNoNodes(fresh.nodes, "syntax_issue", "ERROR", "MISSING");
      assert.deepEqual(
        syntaxSignatures(fresh.nodes, ["collating_element_multi"]),
        ["element: collating_element_multi [0, 4] - [0, 9]"],
        type,
      );
      assertIncrementalContract(
        fresh,
        parse(grammar.scope, source, [
          { byte: 6, deleteBytes: 1, insert: "c" },
        ]),
        `${type}: replace NUL with a character`,
      );
    }
  });

  test(`${grammar.name}: a hyphen or bracket beside NUL is part of an equivalence element`, () => {
    for (const { payload, nul, element } of [
      { payload: "]\0", nul: 5, element: 4 },
      { payload: "\0]", nul: 4, element: 5 },
      { payload: "-\0", nul: 5, element: 4 },
      { payload: "\0-", nul: 4, element: 5 },
    ]) {
      const source = `/[[=${payload}=]]/p\n`;
      const result = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(
        issueSignatures(result.nodes),
        [
          {
            outcome: "invalid_syntax",
            reason: "invalid_regular_expression_character",
            range: `[0, ${nul}] - [0, ${nul + 1}]`,
          },
        ],
        source,
      );
      assert.deepEqual(
        syntaxSignatures(result.nodes, ["collating_element_single"]),
        [
          `element: collating_element_single [0, ${element}] - [0, ${element + 1}]`,
        ],
        source,
      );
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, source.replace("\0", "")),
        parse(grammar.scope, source, [
          { byte: nul, deleteBytes: 1, insert: "" },
        ]),
        source,
      );
    }
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: partial commands retain prefixes without invented functions`, () => {
    for (const { source, outcome, position } of [
      {
        source: "1",
        outcome: "incomplete_syntax/missing_function",
        position: 1,
      },
      {
        source: "1\n",
        outcome: "nonconforming_syntax/missing_function",
        position: 1,
      },
      {
        source: "!",
        outcome: "incomplete_syntax/missing_function",
        position: 1,
      },
      {
        source: "1!",
        outcome: "incomplete_syntax/missing_function",
        position: 2,
      },
      {
        source: "Z",
        outcome: "nonconforming_syntax/unknown_function",
        position: 0,
      },
      {
        source: "1Z",
        outcome: "nonconforming_syntax/unknown_function",
        position: 1,
      },
    ]) {
      const fresh = parseSuccessfully(grammar.scope, source);
      const [classification, reason] = outcome.split("/");
      const end = position + Number(source[position] === "Z");
      assert.deepEqual(issueSignatures(fresh.nodes), [
        {
          outcome: classification,
          reason,
          range: `[0, ${position}] - [0, ${end}]`,
        },
      ]);
      const nodes = publicNodes(fresh.nodes);
      assert.ok(
        nodes.some(({ kind }) => kind === "editing_command"),
        source,
      );
      assert.ok(
        !nodes.some(
          ({ kind, field }) =>
            kind === "function" ||
            kind === "function_verb" ||
            field === "function",
        ),
        source,
      );
      if (source.startsWith("1")) {
        for (const kind of ["address_clause", "line_number_address"])
          assert.ok(
            nodes.some((node) => node.kind === kind),
            source,
          );
      }
      if (source.includes("!"))
        assert.ok(
          nodes.some(({ kind }) => kind === "negation"),
          source,
        );
      const boundary =
        source.indexOf("\n") < 0 ? source.length : source.indexOf("\n");
      const complete = source.includes("Z")
        ? source.replace("Z", "p")
        : `${source.slice(0, boundary)}p${source.slice(boundary)}`;
      const edits = source.includes("Z")
        ? [{ byte: boundary - 1, deleteBytes: 1, insert: "Z" }]
        : [{ byte: boundary, deleteBytes: 1, insert: "" }];
      const incremental = parseSuccessfully(grammar.scope, complete, edits);
      assertIncrementalContract(fresh, incremental, source);
    }
  });
}

const regularExpressionEofCases = [
  {
    name: "a trailing BRE backslash can start the missing interval count",
    scope: "source.posix_sed",
    source: "s/a\\{\\",
    reason: "invalid_interval_close",
    range: "[0, 5] - [0, 6]",
    missingMinimum: "[0, 5] - [0, 5]",
    suffix: "x31\\}//",
  },
  {
    name: "BRE interval escape after an exact count",
    scope: "source.posix_sed",
    source: "s/a\\{1\\",
    reason: "invalid_interval_close",
    range: "[0, 6] - [0, 7]",
    suffix: "}//",
  },
  {
    name: "BRE interval escape after an unbounded minimum",
    scope: "source.posix_sed",
    source: "s/a\\{1,\\",
    reason: "invalid_interval_close",
    range: "[0, 7] - [0, 8]",
    suffix: "}//",
  },
  {
    name: "BRE interval escape after a maximum",
    scope: "source.posix_sed",
    source: "s/a\\{1,2\\",
    reason: "invalid_interval_close",
    range: "[0, 8] - [0, 9]",
    suffix: "}//",
  },
  {
    name: "ERE group closer conflicts with the delimiter",
    scope: "source.posix_sed.ere",
    source: "s)(a",
    reason: "unclosed_subexpression",
    range: "[0, 4] - [0, 4]",
    suffix: "\\x29)x)",
  },
  {
    name: "BRE group closer conflicts with the delimiter",
    scope: "source.posix_sed",
    source: "s)\\(a",
    reason: "unclosed_subexpression",
    range: "[0, 5] - [0, 5]",
    suffix: "\\x5c\\x29)x)",
  },
  {
    name: "empty ERE group with a conflicting delimiter",
    scope: "source.posix_sed.ere",
    source: "s)(",
    reason: "unclosed_subexpression",
    range: "[0, 3] - [0, 3]",
    suffix: "\\x29)x)",
  },
  {
    name: "empty BRE group with a conflicting delimiter",
    scope: "source.posix_sed",
    source: "s)\\(",
    reason: "unclosed_subexpression",
    range: "[0, 4] - [0, 4]",
    suffix: "\\x5c\\x29)x)",
  },
  {
    name: "ERE interval closer conflicts with the delimiter",
    scope: "source.posix_sed.ere",
    source: "s}a{1",
    reason: "missing_interval_close",
    range: "[0, 5] - [0, 5]",
    suffix: "\\x7d}x}",
  },
  {
    name: "BRE interval closer conflicts with the delimiter",
    scope: "source.posix_sed",
    source: "s}a\\{1",
    reason: "missing_interval_close",
    range: "[0, 6] - [0, 6]",
    suffix: "\\x5c\\x7d}x}",
  },
  {
    name: "BRE interval closer can start with a raw backslash before an encoded brace",
    scope: "source.posix_sed",
    source: "s}a\\{1\\",
    reason: "invalid_interval_close",
    range: "[0, 6] - [0, 7]",
    suffix: "x5c\\x7d}x}",
  },
  {
    name: "BRE interval closer can start with an encoded backslash before an encoded brace",
    scope: "source.posix_sed",
    source: "s}a\\{1\\x5c",
    reason: "invalid_interval_close",
    range: "[0, 6] - [0, 10]",
    suffix: "\\x7d}x}",
  },
  {
    name: "BRE interval count waits for the rest of a numeric escape",
    scope: "source.posix_sed",
    source: "s/a\\{\\x3",
    reason: "invalid_interval_character",
    range: "[0, 5] - [0, 8]",
    missingClose: true,
    suffix: "1\\}//",
  },
  {
    name: "BRE interval count waits for the escaped delimiter digit",
    scope: "source.posix_sed",
    source: "s1a\\{\\x3\\",
    reason: "invalid_interval_character",
    range: "[0, 5] - [0, 9]",
    missingClose: true,
    suffix: "1\\}1X1",
  },
  {
    name: "ERE interval closing brace waits for the escaped hex delimiter",
    scope: "source.posix_sed.ere",
    source: "sDa{1\\x7\\",
    reason: "invalid_interval_character",
    range: "[0, 5] - [0, 9]",
    missingClose: true,
    suffix: "DDXD",
  },
  {
    name: "BRE interval closer waits for the rest of an encoded brace",
    scope: "source.posix_sed",
    source: "s/a\\{1\\x5c\\x7",
    reason: "invalid_interval_character",
    range: "[0, 6] - [0, 13]",
    missingClose: true,
    suffix: "d//",
  },
  {
    name: "ERE interval separator waits for the last digit of a wrapped decimal escape",
    scope: "source.posix_sed.ere",
    source: "s/a{1\\d30",
    reason: "invalid_interval_character",
    range: "[0, 5] - [0, 9]",
    missingClose: true,
    suffix: "0}//",
  },
  {
    name: "ERE interval closer waits for the rest of a numeric escape",
    scope: "source.posix_sed.ere",
    source: "s/a{1\\o17",
    reason: "invalid_interval_character",
    range: "[0, 5] - [0, 9]",
    missingClose: true,
    suffix: "5//",
  },
];

for (const testCase of regularExpressionEofCases) {
  const grammar = grammars.find(({ scope }) => scope === testCase.scope);
  assert.ok(grammar);
  test(`${grammar.name}: ${testCase.name}`, () => {
    const result = parseSuccessfully(testCase.scope, testCase.source);
    const end = testCase.source.length;
    const expected = [];
    if (testCase.missingMinimum) {
      expected.push({
        outcome: "incomplete_syntax",
        reason: "missing_interval_minimum",
        range: testCase.missingMinimum,
      });
    }
    expected.push(
      {
        outcome: "incomplete_syntax",
        reason: testCase.reason,
        range: testCase.range,
      },
      ...[
        ...(testCase.missingClose ? ["missing_interval_close"] : []),
        "unterminated_regular_expression",
      ].map((reason) => ({
        outcome: "incomplete_syntax",
        reason,
        range: `[0, ${end}] - [0, ${end}]`,
      })),
    );
    assert.deepEqual(issueSignatures(result.nodes), expected);
    assertNoNodes(
      result.nodes,
      "ERROR",
      "MISSING",
      '"\\\\}"',
      '"}"',
      '"\\\\)"',
      '")"',
    );
    const complete = testCase.source + testCase.suffix;
    const damage = [
      { byte: end, deleteBytes: testCase.suffix.length, insert: "" },
    ];
    const repair = [{ byte: end, deleteBytes: 0, insert: testCase.suffix }];
    assertIncrementalContract(
      result,
      parse(testCase.scope, complete, damage),
      testCase.name,
    );
    const repaired = parseSuccessfully(testCase.scope, complete);
    assertNoNodes(repaired.nodes, "syntax_issue", "ERROR", "MISSING");
    assertIncrementalContract(
      repaired,
      parse(testCase.scope, testCase.source, repair),
      `${testCase.name}: repair`,
    );
  });
}

const regexIssueOwnershipCases = [
  {
    name: "BRE vertical line escape",
    scope: "source.posix_sed",
    source: "s/a\\|/x/\n",
  },
  {
    name: "BRE question mark escape",
    scope: "source.posix_sed",
    source: "s/a\\?/x/\n",
  },
  {
    name: "BRE plus escape",
    scope: "source.posix_sed",
    source: "s/a\\+/x/\n",
  },
  {
    name: "leading BRE interval",
    scope: "source.posix_sed",
    source: "s/\\{2\\}/x/\n",
  },
  {
    name: "adjacent BRE star",
    scope: "source.posix_sed",
    source: "s/a**/x/\n",
  },
  {
    name: "adjacent malformed BRE interval",
    scope: "source.posix_sed",
    source: "s/a*\\{2x\\}/x/\n",
  },
  {
    name: "leading ERE repetition and modifier",
    scope: "source.posix_sed.ere",
    source: "s/+?/x/\n",
  },
  {
    name: "adjacent ERE repetition and modifier",
    scope: "source.posix_sed.ere",
    source: "s/a**?/x/\n",
  },
  {
    name: "adjacent malformed ERE interval",
    scope: "source.posix_sed.ere",
    source: "s/a*{2x}/x/\n",
  },
  {
    name: "character class range start",
    scope: "source.posix_sed",
    source: "s/[[:alpha:]-z]/x/\n",
  },
  {
    name: "character class range end",
    scope: "source.posix_sed",
    source: "s/[a-[:alpha:]]/x/\n",
  },
  {
    name: "equivalence class range start",
    scope: "source.posix_sed",
    source: "s/[[=a=]-z]/x/\n",
  },
  {
    name: "equivalence class range end",
    scope: "source.posix_sed",
    source: "s/[a-[=b=]]/x/\n",
  },
  {
    name: "ambiguous bracket expression",
    scope: "source.posix_sed",
    source: "s/[.a.]/x/\n",
  },
  {
    name: "ambiguous bracket expression with a nonportable endpoint",
    scope: "source.posix_sed",
    source: "s/[.[=a=]-z.]/x/\n",
  },
  {
    name: "character class range start",
    scope: "source.posix_sed.ere",
    source: "s/[[:alpha:]-z]/x/\n",
  },
  {
    name: "character class range end",
    scope: "source.posix_sed.ere",
    source: "s/[a-[:alpha:]]/x/\n",
  },
  {
    name: "equivalence class range start",
    scope: "source.posix_sed.ere",
    source: "s/[[=a=]-z]/x/\n",
  },
  {
    name: "equivalence class range end",
    scope: "source.posix_sed.ere",
    source: "s/[a-[=b=]]/x/\n",
  },
  {
    name: "ambiguous bracket expression",
    scope: "source.posix_sed.ere",
    source: "s/[.a.]/x/\n",
  },
  {
    name: "ambiguous bracket expression with a nonportable endpoint",
    scope: "source.posix_sed.ere",
    source: "s/[.[=a=]-z.]/x/\n",
  },
];

for (const testCase of regexIssueOwnershipCases) {
  const grammar = grammars.find(({ scope }) => scope === testCase.scope);
  assert.ok(grammar);
  test(`${grammar.name}: ${testCase.name} converges after expression and replacement edits`, () => {
    const fresh = parseSuccessfully(testCase.scope, testCase.source);
    const replacementByte = testCase.source.lastIndexOf("/x/") + 1;
    const changed = applyEdits(testCase.source, [
      { byte: replacementByte, deleteBytes: 1, insert: "y" },
    ]);
    assertIncrementalContract(
      fresh,
      parseSuccessfully(testCase.scope, changed, [
        { byte: replacementByte, deleteBytes: 1, insert: "x" },
      ]),
      testCase.name,
    );
    const expressionEnd = testCase.source.lastIndexOf("/x/");
    assertIncrementalContract(
      fresh,
      parseSuccessfully(testCase.scope, "s//x/\n", [
        {
          byte: 2,
          deleteBytes: 0,
          insert: testCase.source.slice(2, expressionEnd),
        },
      ]),
      testCase.name,
    );
  });
}

test("posix_sed: bracket term marker prefixes preserve payloads and converge after edits", () => {
  const cases = [
    {
      type: "character_class",
      marker: ":",
      payload: "alpha",
      kind: "class_name",
      field: "name",
    },
    {
      type: "collating_symbol",
      marker: ".",
      payload: "a",
      kind: "collating_element_single",
      field: "element",
    },
    {
      type: "equivalence_class",
      marker: "=",
      payload: "a",
      kind: "collating_element_single",
      field: "element",
    },
  ];

  for (const grammar of grammars) {
    for (const testCase of cases) {
      for (const payload of [testCase.payload, ""]) {
        const source = `s/[[${testCase.marker}${payload}${testCase.marker}`;
        const eof = source.length;
        const label = `${grammar.name}: ${source}`;
        const closingMarker = payload !== "" || testCase.marker === ":";
        const missingPayload = payload === "" && closingMarker;
        const result = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(
          issueSignatures(result.nodes).filter(({ reason }) =>
            [
              "missing_bracket_term_payload",
              "missing_bracket_term_close",
            ].includes(reason),
          ),
          [
            ...(missingPayload
              ? [
                  {
                    outcome: "undefined_syntax",
                    reason: "missing_bracket_term_payload",
                    range: "[0, 5] - [0, 5]",
                  },
                ]
              : []),
            {
              outcome: "incomplete_syntax",
              reason: "missing_bracket_term_close",
              range: `[0, ${eof}] - [0, ${eof}]`,
            },
          ],
          label,
        );
        assertNoNodes(result.nodes, "ERROR", "MISSING");
        const nodes = publicNodes(result.nodes);
        const owner = nodes.findIndex(({ kind }) => kind === testCase.type);
        assert.notEqual(owner, -1, label);
        assert.deepEqual(
          [nodes[owner].startByte, nodes[owner].endByte],
          [3, eof],
          label,
        );
        assert.deepEqual(
          nodes
            .filter(({ kind }) => kind === testCase.kind)
            .map(({ parent, field, startByte, endByte }) => [
              parent,
              field,
              startByte,
              endByte,
            ]),
          missingPayload
            ? []
            : [[owner, testCase.field, 5, closingMarker ? eof - 1 : eof]],
          label,
        );
        assert.deepEqual(
          nodes
            .filter(
              ({ kind, parent }) => kind === "syntax_issue" && parent === owner,
            )
            .map(({ field, startByte, endByte }) => [
              field,
              startByte,
              endByte,
            ]),
          [...(missingPayload ? [["issue", 5, 5]] : []), ["issue", eof, eof]],
          label,
        );
        assert.deepEqual(
          directDelimiterLeafLines(result.nodes, testCase.type),
          [
            '0:3 - 0:4 "["',
            `0:4 - 0:5 "${testCase.marker}"`,
            ...(closingMarker
              ? [`0:${eof - 1} - 0:${eof} "${testCase.marker}"`]
              : []),
          ],
          label,
        );
        if (missingPayload) continue;

        const suffix = `x${testCase.marker}]]/x/`;
        const initial = closingMarker ? `${source}]` : source;
        const complete = closingMarker
          ? `${source}]]/x/`
          : `${source}${suffix}`;
        const histories = closingMarker
          ? [
              { edit: { byte: eof, deleteBytes: 1, insert: "" }, source },
              {
                edit: { byte: eof, deleteBytes: 0, insert: "]" },
                source: initial,
              },
              {
                edit: { byte: eof + 1, deleteBytes: 0, insert: "]/x/" },
                source: complete,
              },
              {
                edit: { byte: eof, deleteBytes: 1, insert: "x" },
                source: `${source}x]/x/`,
              },
              {
                edit: { byte: eof, deleteBytes: 1, insert: "]" },
                source: complete,
              },
            ]
          : [
              {
                edit: { byte: eof, deleteBytes: 0, insert: suffix },
                source: complete,
              },
              {
                edit: { byte: eof, deleteBytes: suffix.length, insert: "" },
                source,
              },
            ];
        const edits = [];
        for (const history of histories) {
          edits.push(history.edit);
          assert.deepEqual(
            applyEdits(initial, edits),
            Buffer.from(history.source),
          );
          const fresh = parse(grammar.scope, history.source);
          assertIncrementalContract(
            fresh,
            parse(grammar.scope, initial, edits),
            `${label}: ${history.source}`,
          );
          if (history.source === complete) {
            assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
            assert.deepEqual(issueSignatures(fresh.nodes), [], label);
            assertNoNodes(fresh.nodes, "ERROR", "MISSING");
            if (!closingMarker) {
              assert.deepEqual(
                syntaxSignatures(fresh.nodes, ["collating_element_multi"]),
                ["element: collating_element_multi [0, 5] - [0, 7]"],
                label,
              );
            }
          }
        }
      }
    }
  }
});

for (const grammar of grammars) {
  test(`${grammar.name}: invalid interval characters preserve boundaries`, () => {
    const opening = grammar.name === "posix_sed" ? "\\{" : "{";
    const closing = grammar.name === "posix_sed" ? "\\}" : "}";
    const prefix = Buffer.from(`/a${opening}1,x`);
    const start = prefix.length - 1;
    for (const testCase of [
      {
        name: "surrounding invalid text",
        count: 1,
        suffix: `y${closing}/p\n`,
        trailingFault: true,
      },
      {
        name: "consecutive invalid bytes",
        count: 2,
        suffix: `${closing}/p\n`,
      },
      {
        name: "end of source",
        count: 1,
        suffix: "",
        boundary: "incomplete_syntax",
      },
      {
        name: "physical newline",
        count: 1,
        suffix: "\np\n",
        boundary: "nonconforming_syntax",
      },
      {
        name: "following bracket expression",
        count: 1,
        suffix: `[bc]${closing}/p\n`,
        missingClose: true,
      },
    ]) {
      for (const byte of [0, 0xff]) {
        const invalidReason =
          byte === 0
            ? "invalid_regular_expression_character"
            : "invalid_encoding";
        const source = Buffer.concat([
          prefix,
          Buffer.alloc(testCase.count, byte),
          Buffer.from(testCase.suffix),
        ]);
        const range = (first, last) => `[0, ${first}] - [0, ${last}]`;
        const position = prefix.length + testCase.count;
        const expected = [
          {
            outcome: "undefined_syntax",
            reason: "invalid_interval_character",
            range: range(start, start + 1),
          },
          {
            outcome: "invalid_syntax",
            reason: invalidReason,
            range: range(start + 1, position),
          },
        ];
        if (testCase.trailingFault) {
          expected.push({
            outcome: "undefined_syntax",
            reason: "invalid_interval_character",
            range: range(position, position + 1),
          });
        }
        if (testCase.missingClose || testCase.boundary !== undefined) {
          expected.push({
            outcome:
              testCase.boundary === "incomplete_syntax"
                ? "incomplete_syntax"
                : "undefined_syntax",
            reason: "missing_interval_close",
            range: range(position, position),
          });
        }
        if (testCase.boundary !== undefined) {
          expected.push(
            {
              outcome: testCase.boundary,
              reason: "unterminated_regular_expression",
              range: range(start + 2, start + 2),
            },
            {
              outcome: testCase.boundary,
              reason: "missing_function",
              range: range(start + 2, start + 2),
            },
          );
        }
        const edits =
          testCase.suffix === ""
            ? [
                { byte: position, deleteBytes: 0, insert: closing },
                { byte: position, deleteBytes: closing.length, insert: "" },
              ]
            : [
                { byte: position, deleteBytes: 1, insert: "" },
                {
                  byte: position,
                  deleteBytes: 0,
                  insert: testCase.suffix[0],
                },
              ];
        assert.deepEqual(applyEdits(source, edits), source);
        const fresh = parse(grammar.scope, source);
        const incremental = parse(grammar.scope, source, edits);
        const label = `${testCase.name}, byte ${byte}`;
        assertIncrementalContract(fresh, incremental, label);
        const retained = [
          `minimum: duplication_count ${range(start - 2, start - 1)}`,
          ...expected
            .filter(
              ({ reason }) =>
                reason === "invalid_interval_character" ||
                reason === invalidReason,
            )
            .map(({ reason, range }) => `${reason} ${range}`),
        ];
        for (const result of [fresh, incremental]) {
          assert.deepEqual(issueSignatures(result.nodes), expected, label);
          assert.deepEqual(
            syntaxSignatures(result.nodes, [
              "duplication_count",
              "invalid_interval_character",
              invalidReason,
            ]),
            retained,
            label,
          );
        }
      }
    }
  });

  test(`${grammar.name}: character class names: invalid spellings own their source`, () => {
    for (const { name, invalid, normal } of [
      { name: "1", invalid: [[0, 1]], normal: [] },
      { name: "1alpha", invalid: [[0, 1]], normal: [[1, 6]] },
      {
        name: "a-b",
        invalid: [[1, 2]],
        normal: [
          [0, 1],
          [2, 3],
        ],
      },
      {
        name: "a_b",
        invalid: [[1, 2]],
        normal: [
          [0, 1],
          [2, 3],
        ],
      },
      {
        name: " a ",
        invalid: [
          [0, 1],
          [2, 3],
        ],
        normal: [[1, 2]],
      },
      { name: "α", invalid: [[0, 2]], normal: [] },
      {
        name: "a:b",
        invalid: [[1, 2]],
        normal: [
          [0, 1],
          [2, 3],
        ],
      },
    ]) {
      const source = `s/[[:${name}:]]/x/\n`;
      const result = parseSuccessfully(grammar.scope, source);
      const range = (start, end) => `[0, ${5 + start}] - [0, ${5 + end}]`;
      assert.deepEqual(
        issueSignatures(result.nodes),
        invalid.map(([start, end]) => ({
          outcome: "undefined_syntax",
          reason: "invalid_character_class_name",
          range: range(start, end),
        })),
        source,
      );
      assert.deepEqual(
        syntaxSignatures(result.nodes, ["class_name"]),
        normal.map(([start, end]) => `name: class_name ${range(start, end)}`),
        source,
      );
      for (const node of result.nodes.filter(
        ({ kind }) => kind === "invalid_character_class_name",
      )) {
        assert.ok(
          !result.nodes.some(
            ({ parent }) => parent === result.nodes.indexOf(node),
          ),
          source,
        );
      }
      const history = `s/[[:Alpha:]]/x/\n`;
      const edits = [{ byte: 5, deleteBytes: 5, insert: name }];
      assertIncrementalContract(
        result,
        parse(grammar.scope, history, edits),
        source,
      );
      const repaired = parseSuccessfully(grammar.scope, history);
      assertNoNodes(repaired.nodes, "syntax_issue", "ERROR", "MISSING");
      assert.deepEqual(syntaxSignatures(repaired.nodes, ["class_name"]), [
        "name: class_name [0, 5] - [0, 10]",
      ]);
      assertIncrementalContract(
        repaired,
        parse(grammar.scope, source, [
          { byte: 5, deleteBytes: Buffer.byteLength(name), insert: "Alpha" },
        ]),
        `${source}: repair`,
      );
    }
  });

  test(`${grammar.name}: invalid regular expression characters retain byte ranges through repair`, () => {
    const invalidValues = [
      { name: "NUL", bytes: Buffer.from([0]) },
      { name: "invalid UTF-8 byte", bytes: Buffer.from([0xff]) },
      { name: "overlong UTF-8 sequence", bytes: Buffer.from([0xc0, 0x80]) },
    ];
    const contexts = [
      { name: "ordinary character", prefix: "s/", suffix: "//\n" },
      { name: "bracket element", prefix: "/[", suffix: "]/p\n" },
      { name: "range start", prefix: "/[", suffix: "-z]/p\n" },
      { name: "range end", prefix: "/[a-", suffix: "]/p\n" },
      { name: "collating symbol middle", prefix: "/[[.a", suffix: "b.]]/p\n" },
      { name: "collating symbol end", prefix: "/[[.a", suffix: ".]]/p\n" },
      { name: "equivalence class", prefix: "/[[=", suffix: "=]]/p\n" },
      {
        name: "class name middle",
        prefix: "/[[:a",
        suffix: "1:]]/p\n",
        classNames: ["name: class_name [0, 4] - [0, 5]"],
        repairedClassNameRange: "[0, 4] - [0, 7]",
      },
      {
        name: "class name start",
        prefix: "/[[:",
        suffix: "1:]]/p\n",
        classNames: [],
        repairedClassNameRange: "[0, 4] - [0, 6]",
      },
      {
        name: "escaped repetition operand",
        prefix: "/\\",
        suffix: "*/p\n",
        repair: "*",
        quotedCharacterRange: "[0, 1] - [0, 3]",
      },
      {
        name: "escaped grouped character",
        prefix: grammar.name === "posix_sed" ? "/\\(\\" : "/(\\",
        suffix: grammar.name === "posix_sed" ? "\\)/p\n" : ")/p\n",
        repair: "*",
        quotedCharacterRange:
          grammar.name === "posix_sed" ? "[0, 3] - [0, 5]" : "[0, 2] - [0, 4]",
      },
    ];
    for (const invalid of invalidValues) {
      for (const context of contexts) {
        const prefix = Buffer.from(context.prefix);
        const suffix = Buffer.from(context.suffix);
        const source = Buffer.concat([prefix, invalid.bytes, suffix]);
        const label = `${invalid.name}: ${context.name}`;
        const result = parseSuccessfully(grammar.scope, source);
        const expectedIssues = [
          {
            outcome: "invalid_syntax",
            reason:
              invalid.name === "NUL"
                ? "invalid_regular_expression_character"
                : "invalid_encoding",
            range: `[0, ${prefix.length}] - [0, ${prefix.length + invalid.bytes.length}]`,
          },
        ];
        if (context.classNames !== undefined) {
          const digit = prefix.length + invalid.bytes.length;
          expectedIssues.push({
            outcome: "undefined_syntax",
            reason: "invalid_character_class_name",
            range: `[0, ${digit}] - [0, ${digit + 1}]`,
          });
          assert.deepEqual(
            syntaxSignatures(result.nodes, ["class_name"]),
            context.classNames,
            label,
          );
        }
        assert.deepEqual(issueSignatures(result.nodes), expectedIssues, label);
        assertNoNodes(
          result.nodes,
          "invalid_character_token",
          "quoted_character",
          "ERROR",
          "MISSING",
        );
        const history = Buffer.concat([
          prefix,
          Buffer.from("q"),
          invalid.bytes,
          suffix,
        ]);
        const edits = [{ byte: prefix.length, deleteBytes: 1, insert: "" }];
        assertIncrementalContract(
          result,
          parse(grammar.scope, history, edits),
          label,
        );
        const repair = context.repair ?? "a";
        const repaired = Buffer.concat([prefix, Buffer.from(repair), suffix]);
        const fresh = parseSuccessfully(grammar.scope, repaired);
        assertNoNodes(fresh.nodes, "syntax_issue", "ERROR", "MISSING");
        if (context.repairedClassNameRange !== undefined) {
          assert.deepEqual(
            syntaxSignatures(fresh.nodes, ["class_name"]),
            [`name: class_name ${context.repairedClassNameRange}`],
            `${label}: repaired class name`,
          );
        }
        if (context.quotedCharacterRange !== undefined) {
          assert.deepEqual(
            syntaxSignatures(fresh.nodes, ["quoted_character"]),
            [`quoted_character ${context.quotedCharacterRange}`],
            `${label}: repaired quoted character range`,
          );
          const quoted = fresh.nodes.findIndex(
            ({ kind }) => kind === "quoted_character",
          );
          assert.equal(
            subtree(fresh.nodes, quoted).length,
            1,
            `${label}: repaired quoted character must be a leaf`,
          );
        }
        assertIncrementalContract(
          fresh,
          parse(grammar.scope, source, [
            {
              byte: prefix.length,
              deleteBytes: invalid.bytes.length,
              insert: repair,
            },
          ]),
          `${label}: repair`,
        );
      }
    }
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: unexpected command text owns nested NUL issues`, () => {
    const source = "{\npX\0Y\0\nq\n}\n";
    const fresh = parseSuccessfully(grammar.scope, source);
    const incremental = parseSuccessfully(grammar.scope, `p\n${source}`, [
      { byte: 0, deleteBytes: 2, insert: "" },
    ]);
    assertIncrementalContract(
      fresh,
      incremental,
      "nested unexpected command text",
    );
    for (const result of [fresh, incremental]) {
      assertNoNodes(result.nodes, "ERROR", "MISSING");
      assert.deepEqual(
        syntaxSignatures(result.nodes, [
          "block_function",
          "print_function",
          "quit_function",
          "unexpected_command_text",
          "nul_character",
        ]),
        [
          "block_function [0, 0] - [3, 1]",
          "  print_function [1, 0] - [1, 1]",
          "  unexpected_command_text [1, 1] - [1, 5]",
          "    nul_character [1, 2] - [1, 3]",
          "    nul_character [1, 4] - [1, 5]",
          "  quit_function [2, 0] - [2, 1]",
        ],
      );
    }
    const edits = [
      { byte: 6, deleteBytes: 1, insert: "" },
      { byte: 4, deleteBytes: 1, insert: "" },
    ];
    const repaired = "{\npXY\nq\n}\n";
    assert.deepEqual(applyEdits(source, edits), Buffer.from(repaired));
    const repairedFresh = parseSuccessfully(grammar.scope, repaired);
    assert.deepEqual(issueSignatures(repairedFresh.nodes), [
      {
        outcome: "nonconforming_syntax",
        reason: "unexpected_command_text",
        range: "[1, 1] - [1, 3]",
      },
    ]);
    assertIncrementalContract(
      repairedFresh,
      parseSuccessfully(grammar.scope, source, edits),
      "remove only the nested NUL issues",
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

for (const grammar of grammars) {
  test(`${grammar.name}: decoding failure does not change interval EOF and boundary outcomes`, () => {
    const prefix = Buffer.from(
      grammar.name === "posix_sed" ? "/a\\{1" : "/a{1",
    );
    const unfinished = Buffer.concat([prefix, Buffer.from([0xf0, 0x9f, 0x98])]);
    const end = unfinished.length;
    for (const { suffix, missing } of [
      {
        suffix: "",
        missing: [
          ["incomplete_syntax", "missing_interval_close"],
          ["incomplete_syntax", "unterminated_regular_expression"],
          ["incomplete_syntax", "missing_function"],
        ],
      },
      {
        suffix: "/p\n",
        missing: [["undefined_syntax", "missing_interval_close"]],
      },
      {
        suffix: "\np\n",
        missing: [
          ["undefined_syntax", "missing_interval_close"],
          ["nonconforming_syntax", "unterminated_regular_expression"],
          ["nonconforming_syntax", "missing_function"],
        ],
      },
    ]) {
      const source = Buffer.concat([unfinished, Buffer.from(suffix)]);
      const fresh = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(issueSignatures(fresh.nodes), [
        {
          outcome: "invalid_syntax",
          reason: "invalid_encoding",
          range: `[0, ${prefix.length}] - [0, ${end}]`,
        },
        ...missing.map(([outcome, reason]) => ({
          outcome,
          reason,
          range: `[0, ${end}] - [0, ${end}]`,
        })),
      ]);
      const history = Buffer.concat([unfinished, Buffer.from("/p\n")]);
      assertIncrementalContract(
        fresh,
        parse(grammar.scope, history, [
          { byte: end, deleteBytes: 3, insert: suffix },
        ]),
        JSON.stringify(suffix),
      );
    }
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: an open interval escape is incomplete only if text can complete an interval token`, () => {
    const extended = grammar.name === "posix_sed_ere";
    const character = "invalid_interval_character";
    const open = extended
      ? "incomplete_regular_expression_escape"
      : "invalid_interval_close";
    for (const { delimiter = "/", content, length = 3, incomplete, reason } of [
      { content: String.raw`1\x3`, incomplete: true, reason: character },
      { content: String.raw`1\x2`, incomplete: true, reason: character },
      { content: String.raw`1,\x2`, incomplete: false, reason: character },
      { content: String.raw`1\x5`, incomplete: !extended, reason: character },
      { content: String.raw`1\x7`, incomplete: extended, reason: character },
      {
        content: String.raw`1\c\\\\`,
        length: 2,
        incomplete: false,
        reason: character,
      },
      {
        delimiter: "x",
        content: String.raw`1\c\\\\`,
        length: 2,
        incomplete: true,
        reason: open,
      },
      {
        delimiter: "}",
        content: String.raw`1\c\\\\`,
        length: 2,
        incomplete: !extended,
        reason: extended ? character : open,
      },
    ]) {
      const brace = extended ? "{" : String.raw`\{`;
      const source = `s${delimiter}a${brace}${content}`;
      const end = source.length;
      assert.deepEqual(
        issueSignatures(parseSuccessfully(grammar.scope, source).nodes).filter(
          ({ range }) => range === `[0, ${end - length}] - [0, ${end}]`,
        ),
        [
          {
            outcome: incomplete ? "incomplete_syntax" : "undefined_syntax",
            reason,
            range: `[0, ${end - length}] - [0, ${end}]`,
          },
        ],
        source,
      );
    }
  });
}

test("posix_sed: a literal interval is incomplete only if text can complete its syntax", () => {
  for (const { content, incomplete } of [
    { content: "", incomplete: true },
    { content: "\\", incomplete: true },
    { content: String.raw`\x5c`, incomplete: false },
    { content: String.raw`\x5c\x7`, incomplete: false },
    { content: String.raw`1\x5c`, incomplete: true },
    { content: String.raw`1\x5c\x7`, incomplete: true },
    { content: String.raw`1\x2`, incomplete: true },
    { content: String.raw`1,\x2`, incomplete: false },
  ]) {
    const source = String.raw`s/a\b\{${content}`;
    assert.deepEqual(
      issueSignatures(parseSuccessfully("source.posix_sed", source).nodes)[0],
      {
        outcome: incomplete ? "incomplete_syntax" : "undefined_syntax",
        reason: "invalid_interval_syntax",
        range: "[0, 5] - [0, 7]",
      },
      source,
    );
  }
});

test("posix_sed: BRE dollar classification tracks every byte of multibyte lookahead", () => {
  for (const [delimiter, alternative] of [
    ["é", "è"],
    ["あ", "ぃ"],
    ["😀", "😁"],
  ]) {
    const width = Buffer.byteLength(delimiter);
    const dollarStart = 1 + width;
    const edits = [{ byte: 2 * width + 1, deleteBytes: width, insert: "" }];
    for (const [source, expected, beforeKind, afterKind] of [
      [
        `s${delimiter}$${alternative}${delimiter}x${delimiter}\n`,
        `s${delimiter}$${delimiter}x${delimiter}\n`,
        "ordinary_character",
        '"$"',
      ],
      [
        `s${delimiter}$${delimiter}${alternative}${delimiter}x${delimiter}\n`,
        `s${delimiter}$${alternative}${delimiter}x${delimiter}\n`,
        '"$"',
        "ordinary_character",
      ],
    ]) {
      const context = `${width}-byte lookahead: ${beforeKind} to ${afterKind}`;
      assert.deepEqual(
        applyEdits(source, edits),
        Buffer.from(expected),
        context,
      );
      const original = parseSuccessfully("source.posix_sed", source);
      const fresh = parseSuccessfully("source.posix_sed", expected);
      const incremental = parseSuccessfully("source.posix_sed", source, edits);
      assertIncrementalContract(fresh, incremental, context);
      for (const [result, kind] of [
        [original, beforeKind],
        [fresh, afterKind],
        [incremental, afterKind],
      ]) {
        assert.deepEqual(
          publicNodes(result.nodes)
            .filter(
              (node) =>
                ["ordinary_character", '"$"'].includes(node.kind) &&
                node.startByte === dollarStart,
            )
            .map((node) => ({
              kind: node.kind,
              startByte: node.startByte,
              endByte: node.endByte,
              start: node.start,
              end: node.end,
            })),
          [
            {
              kind,
              startByte: dollarStart,
              endByte: dollarStart + 1,
              start: [0, dollarStart],
              end: [0, dollarStart + 1],
            },
          ],
          context,
        );
      }
    }
  }
});

for (const [name, opening] of [
  ["posix_sed", "\\{"],
  ["posix_sed_ere", "{"],
]) {
  test(`${name}: malformed interval content tracks every byte of a multibyte delimiter`, () => {
    const { scope } = grammars.find((grammar) => grammar.name === name);
    for (const [delimiter, alternative] of [
      ["é", "è"],
      ["あ", "ぃ"],
      ["😀", "😁"],
    ]) {
      const width = Buffer.byteLength(delimiter);
      const prefix = `s${delimiter}a${opening}x`;
      const source = `${prefix}${delimiter}${alternative}${delimiter}\n`;
      const expected = `${prefix}${alternative}${delimiter}\n`;
      const contentStart = Buffer.byteLength(prefix) - 1;
      const edits = [
        { byte: contentStart + width, deleteBytes: width, insert: "" },
      ];
      const context = `${width}-byte delimiter`;
      assert.deepEqual(
        applyEdits(source, edits),
        Buffer.from(expected),
        context,
      );
      const fresh = parseSuccessfully(scope, expected);
      const incremental = parseSuccessfully(scope, source, edits);
      assertIncrementalContract(fresh, incremental, context);
      for (const [result, contentEnd] of [
        [parseSuccessfully(scope, source), contentStart + 1],
        [fresh, contentStart + 1 + width],
        [incremental, contentStart + 1 + width],
      ]) {
        assert.deepEqual(
          issueSignatures(result.nodes).filter(
            ({ reason }) => reason === "invalid_interval_character",
          ),
          [
            {
              outcome: "undefined_syntax",
              reason: "invalid_interval_character",
              range: `[0, ${contentStart}] - [0, ${contentEnd}]`,
            },
          ],
          context,
        );
      }
    }
  });
}

test("posix_sed: editing a literal interval after a word boundary rechecks its opening", () => {
  const scope = "source.posix_sed";
  const source = String.raw`/a\b\{x\}/p`;
  const invalid = parseSuccessfully(scope, source);
  assert.deepEqual(issueSignatures(invalid.nodes), [
    {
      outcome: "undefined_syntax",
      reason: "invalid_interval_syntax",
      range: "[0, 4] - [0, 6]",
    },
  ]);
  for (const { byte, insert } of [
    { byte: 1, insert: "" },
    { byte: 6, insert: "," },
    { byte: 6, insert: "1" },
  ]) {
    const edit = { byte, deleteBytes: 1, insert };
    const repaired = applyEdits(source, [edit]);
    const fresh = parseSuccessfully(scope, repaired);
    assert.deepEqual(issuePaths(fresh.nodes), []);
    assertIncrementalContract(
      fresh,
      parseSuccessfully(scope, source, [edit]),
      repaired.toString(),
    );
    assertIncrementalContract(
      invalid,
      parseSuccessfully(scope, repaired, [
        { byte, deleteBytes: insert.length, insert: source[byte] },
      ]),
      source,
    );
  }
});

const unspecifiedEscapeCases = [
  {
    name: "labels end before commands, separators, braces and comments",
    source: "{:a p;b a};#x",
    nodes: [
      ["label_literal", 2, 3],
      ["print_function", 4, 5],
      ["label_literal", 8, 9],
      ["closing_brace", 9, 10],
      ["comment_text", 12, 13],
    ],
    absent: ["empty_command"],
  },
  {
    name: "global and occurrence flags coexist in either order",
    source: "s/a/b/g2;s/a/b/2g",
    nodes: [
      ["global_flag", 6, 7],
      ["occurrence_flag", 7, 8],
      ["occurrence_flag", 15, 16],
      ["global_flag", 16, 17],
    ],
  },
  {
    name: "replacement escape arguments stay in one leaf",
    source: String.raw`s/a/\x41\o101\d065\cA\x/`,
    nodes: [
      ["replacement_escape", 4, 8],
      ["replacement_escape", 8, 13],
      ["replacement_escape", 13, 18],
      ["replacement_escape", 18, 21],
      ["replacement_escape", 21, 23],
    ],
  },
  {
    name: "replacement case conversion has a distinct role",
    source: String.raw`s/a/\L\l\U\u\E/`,
    nodes: [
      ["replacement_case_conversion", 4, 6],
      ["replacement_case_conversion", 6, 8],
      ["replacement_case_conversion", 8, 10],
      ["replacement_case_conversion", 10, 12],
      ["replacement_case_conversion", 12, 14],
    ],
  },
  {
    name: "translation decodes numeric and control escapes",
    source: String.raw`y/\x41\cA/\o101\d001/`,
    nodes: [
      ["translation_escape", 2, 6],
      ["translation_escape", 6, 9],
      ["translation_escape", 10, 15],
      ["translation_escape", 15, 20],
    ],
  },
  {
    name: "numeric escapes stop at their digit limit",
    source: String.raw`s/a/\x414\o1011\d0651/`,
    nodes: [
      ["replacement_escape", 4, 8],
      ["replacement_literal", 8, 9],
      ["replacement_escape", 9, 14],
      ["replacement_literal", 14, 15],
      ["replacement_escape", 15, 20],
      ["replacement_literal", 20, 21],
    ],
  },
  {
    name: "consecutive escaped delimiters supply both hex digits in an address",
    source: String.raw`\5\x\5\55p`,
    nodes: [["sed_character_escape", 2, 8]],
  },
  {
    name: "a hex letter delimiter completes a repetition operator",
    source: String.raw`sAa\x2\AbAXA`,
    nodes: [["sed_character_escape", 3, 8]],
    duplications: ["sed_character_escape"],
  },
  {
    name: "a lowercase hex delimiter takes precedence over a control escape",
    source: String.raw`sca\x4\cbcXc`,
    nodes: [["sed_character_escape", 3, 8]],
  },
  {
    name: "an escaped digit completes decimal and octal escapes in a substitution",
    source: String.raw`s5a\d6\5b5\o10\55`,
    nodes: [
      ["sed_character_escape", 3, 8],
      ["replacement_escape", 10, 16],
    ],
    absent: ["replacement_escaped_delimiter", "replacement_backreference"],
  },
  {
    name: "both translation operands absorb escaped delimiter digits",
    source: String.raw`y1\x4\11\x5\11`,
    nodes: [
      ["translation_escape", 2, 7],
      ["translation_escape", 8, 13],
    ],
  },
  {
    name: "a full hex escape and a non-octal delimiter leave separate escapes",
    source: String.raw`s8a\x04\8b8\o10\88`,
    nodes: [
      ["sed_character_escape", 3, 7],
      ["escaped_delimiter", 7, 9],
      ["replacement_escape", 11, 15],
      ["replacement_escaped_delimiter", 15, 17],
    ],
  },
  {
    name: "bare delimiter digits end short numeric escapes",
    source: String.raw`s1a\x41\d61`,
    nodes: [
      ["sed_character_escape", 3, 6],
      ["replacement_escape", 7, 10],
    ],
  },
  {
    name: "a different escape after a short number keeps its own backslash",
    source: String.raw`s1\x4\qb1\x4\qb1`,
    nodes: [
      ["sed_character_escape", 2, 5],
      ["sed_character_escape", 5, 7],
      ["replacement_escape", 9, 12],
      ["replacement_escape", 12, 14],
    ],
  },
  {
    name: "an escaped digit completes a BRE interval count before its closing backslash",
    languages: ["posix_sed"],
    source: String.raw`s1a\{\x3\1\}1X1`,
    nodes: [["sed_character_escape", 5, 10]],
    fields: [[5, "count"]],
  },
  {
    name: "a leading ERE operator spans the entire numeric escape",
    languages: ["posix_sed_ere"],
    source: String.raw`sA\x2\AbAXA`,
    nodes: [
      ["leading_duplication_symbol", 2, 7],
      ["sed_character_escape", 2, 7],
    ],
    issues: ["undefined_syntax/leading_duplication_symbol"],
  },
  {
    name: "ERE alternatives can start with a numeric escape or a backreference",
    languages: ["posix_sed_ere"],
    source: "s/(a)|\\x61|\\1/b/",
    nodes: [
      ["ere_branch", 2, 5],
      ["ere_branch", 3, 4],
      ["ere_branch", 6, 10],
      ["sed_character_escape", 6, 10],
      ["ere_branch", 11, 13],
      ["backreference", 11, 13],
    ],
  },
  {
    name: "an encoded ERE separator and group close leave empty alternatives empty",
    languages: ["posix_sed_ere"],
    source: "s/(a|\\x7c\\x29/b/",
    nodes: [
      ["ere_branch", 2, 13],
      ["ere_branch", 3, 4],
      ["sed_character_escape", 5, 9],
      ["sed_character_escape", 9, 13],
    ],
    fields: [[9, "closing"]],
  },
  {
    name: "an incomplete control escape after ERE alternation keeps both diagnostics",
    languages: ["posix_sed_ere"],
    source: "s^|\\c",
    nodes: [
      ["ere_branch", 3, 5],
      ["invalid_control_escape", 3, 5],
      ["unterminated_regular_expression", 5, 5],
    ],
    issues: [
      "incomplete_syntax/invalid_control_escape",
      "incomplete_syntax/unterminated_regular_expression",
    ],
  },
  {
    name: "an encoded ERE group close leaves the next escape outside the group",
    languages: ["posix_sed_ere"],
    source: String.raw`s5(^\d41\q5X5`,
    nodes: [
      ["sed_character_escape", 4, 8],
      ["sed_character_escape", 8, 10],
    ],
    fields: [[4, "closing"]],
  },
  {
    name: "short decimal interval escapes stay distinct before a digit delimiter",
    languages: ["posix_sed_ere"],
    source: String.raw`s5a{\d49\d44\d49}5X5`,
    nodes: [
      ["sed_character_escape", 4, 8],
      ["sed_character_escape", 8, 12],
      ["sed_character_escape", 12, 16],
    ],
    fields: [
      [4, "minimum"],
      [12, "maximum"],
    ],
  },
  {
    name: "missing ERE interval parts precede the entire encoded bracket opener",
    languages: ["posix_sed_ere"],
    source: String.raw`sBa{\x5\Bb]BXB`,
    nodes: [
      ["missing_interval_minimum", 4, 4],
      ["missing_interval_close", 4, 4],
      ["bracket_expression", 4, 11],
      ["sed_character_escape", 4, 9],
    ],
    issues: [
      "undefined_syntax/missing_interval_minimum",
      "undefined_syntax/missing_interval_close",
    ],
  },
  {
    name: "word classes and boundaries retain their source roles",
    source: String.raw`/\b\w\B\W\s\S\<\>/p`,
    nodes: [
      ["sed_boundary_assertion", 1, 3],
      ["sed_character_class", 3, 5],
      ["sed_boundary_assertion", 5, 7],
      ["sed_character_class", 7, 9],
      ["sed_character_class", 9, 11],
      ["sed_character_class", 11, 13],
      ["sed_boundary_assertion", 13, 15],
      ["sed_boundary_assertion", 15, 17],
    ],
  },
  {
    name: "BRE duplication characters are ordinary after a word boundary",
    languages: ["posix_sed"],
    source: String.raw`/a\b**\>\+/p`,
    nodes: [
      ["ordinary_character", 1, 2],
      ["ordinary_character", 4, 5],
      ["bre_dupl_symbol", 5, 6],
      ["sed_character_escape", 8, 10],
    ],
  },
  {
    name: "branch-initial word boundaries leave arbitrary BRE braces literal",
    languages: ["posix_sed"],
    source: String.raw`/a\|\b\{x\}/p`,
    nodes: [
      ["sed_character_escape", 6, 8],
      ["sed_character_escape", 9, 11],
    ],
  },
  {
    name: "BRE braces after a word boundary are literal",
    languages: ["posix_sed"],
    source: String.raw`/a\b\{2\}/p`,
    nodes: [
      ["sed_character_escape", 4, 6],
      ["sed_character_escape", 7, 9],
    ],
    absent: ["bre_dupl_symbol"],
  },
  {
    name: "a noninitial boundary sequence requires valid literal BRE interval syntax",
    languages: ["posix_sed"],
    source: String.raw`/a\b\B\{,,\}/p`,
    nodes: [
      ["invalid_interval_syntax", 6, 8],
      ["sed_character_escape", 6, 8],
      ["sed_character_escape", 10, 12],
    ],
    issues: ["undefined_syntax/invalid_interval_syntax"],
  },
  {
    name: "ERE duplication after a word boundary has no operand",
    languages: ["posix_sed_ere"],
    source: String.raw`/a\b*|\<{2}|(\>)+/p`,
    nodes: [
      ["leading_duplication_symbol", 4, 5],
      ["ere_dupl_symbol", 4, 5],
      ["leading_duplication_symbol", 8, 11],
      ["ere_dupl_symbol", 8, 11],
      ["ere_dupl_symbol", 16, 17],
    ],
    issues: [
      "undefined_syntax/leading_duplication_symbol",
      "undefined_syntax/leading_duplication_symbol",
    ],
  },
  {
    name: "encoded multiplication retains its duplication owner",
    source: String.raw`/a\x2a/p`,
    nodes: [["sed_character_escape", 2, 6]],
    duplications: ["sed_character_escape"],
  },
  {
    name: "encoded backslash does not run sed escape decoding twice",
    source: String.raw`/\x5cx41/p`,
    nodes: [
      ["sed_character_escape", 1, 6],
      ["ordinary_character", 6, 7],
      ["ordinary_character", 7, 8],
    ],
  },
  {
    name: "BRE encoded backslash quotes a literal brace at a branch start",
    languages: ["posix_sed"],
    source: String.raw`/\x5c{2\}/p`,
    nodes: [
      ["sed_character_escape", 1, 6],
      ["ordinary_character", 6, 7],
      ["sed_character_escape", 7, 9],
    ],
    absent: ["bre_dupl_symbol"],
  },
  {
    name: "encoded backslash pairs with the backslash of a kept escape",
    source: String.raw`/a\x5c\\b/p`,
    nodes: [
      ["sed_character_escape", 2, 7],
      ["sed_boundary_assertion", 7, 9],
    ],
  },
  {
    name: "encoded backslash leaves a raw bracket to the delimiter search",
    source: String.raw`/\x5c[/]/p`,
    nodes: [
      ["sed_character_escape", 1, 6],
      ["ordinary_character", 6, 7],
      ["ordinary_character", 7, 8],
    ],
  },
  {
    name: "a source bracket closes inside an escape after an encoded backslash",
    source: String.raw`s/\x5c[a\]/]/`,
    nodes: [
      ["sed_character_escape", 2, 7],
      ["quoted_character", 8, 10],
    ],
  },
  {
    name: "encoded backslash before a newline is a forbidden newline escape",
    source: "/\\x5c\\\n/p",
    nodes: [["forbidden_regular_expression_newline", 1, 6]],
    issues: [
      "nonconforming_syntax/forbidden_regular_expression_newline",
      "nonconforming_syntax/unterminated_regular_expression",
      "nonconforming_syntax/missing_function",
      "incomplete_syntax/unterminated_regular_expression",
      "incomplete_syntax/missing_function",
    ],
  },
  {
    name: "encoded backslash leaves NUL to its own issue",
    source: "/\\x5c\0/p",
    nodes: [["invalid_regular_expression_character", 5, 6]],
    issues: ["invalid_syntax/invalid_regular_expression_character"],
  },
  {
    name: "encoded backslash leaves a decoding failure to its own issue",
    source: Buffer.from("/\\x5c\xff/p", "latin1"),
    nodes: [["invalid_encoding", 5, 6]],
    issues: ["invalid_syntax/invalid_encoding"],
  },
  {
    name: "BRE encoded backslash closes an interval with a raw brace",
    languages: ["posix_sed"],
    source: String.raw`/a\{2\x5c}/p`,
    nodes: [["sed_character_escape", 5, 10]],
  },
  {
    name: "BRE encoded backslash closes an interval with an encoded brace",
    languages: ["posix_sed"],
    source: String.raw`/a\{2\x5c\x7d/p`,
    nodes: [["sed_character_escape", 5, 13]],
  },
  {
    name: "BRE dollar before an encoded group close is an anchor",
    languages: ["posix_sed"],
    source: String.raw`/\(a$\x5c)/p`,
    nodes: [["sed_character_escape", 5, 10]],
    issues: ["nonconforming_syntax/bre_subexpression_right_anchor"],
  },
  {
    name: "BRE dollar before top-level alternation is an anchor",
    languages: ["posix_sed"],
    source: String.raw`/a$\|b/p`,
    nodes: [
      ["ordinary_character", 1, 2],
      ["ordinary_character", 5, 6],
    ],
  },
  {
    name: "BRE dollar before alternation in a group is a subexpression anchor",
    languages: ["posix_sed"],
    source: String.raw`/\(a$\|b\)/p`,
    nodes: [["bre_subexpression_right_anchor", 4, 5]],
    issues: ["nonconforming_syntax/bre_subexpression_right_anchor"],
  },
  {
    name: "a repeated collating marker keeps the delimiter inside the term",
    source: "s/[[.a..]]/X/",
    nodes: [["collating_symbol", 3, 9]],
    issues: ["incomplete_syntax/unterminated_regular_expression"],
  },
  {
    name: "a bracket inside a class name stays in the term up to its colon close",
    source: "s/[[:a]/:]]/x/",
    nodes: [
      ["character_class", 3, 10],
      ["invalid_character_class_name", 6, 8],
      ["replacement_literal", 12, 13],
    ],
    issues: ["undefined_syntax/invalid_character_class_name"],
  },
  {
    name: "a class term that the delimiter search closes ends at the delimiter",
    source: "s/[[:a:[]]/x/",
    nodes: [
      ["character_class", 3, 10],
      ["invalid_character_class_name", 6, 10],
      ["replacement_literal", 11, 12],
    ],
    issues: [
      "undefined_syntax/invalid_character_class_name",
      "undefined_syntax/missing_bracket_term_close",
      "undefined_syntax/unclosed_bracket_expression",
    ],
  },
  {
    name: "an equivalence term that the delimiter search closes ends at the delimiter",
    source: "s/[[=a=[]]/x/",
    nodes: [
      ["equivalence_class", 3, 10],
      ["replacement_literal", 11, 12],
    ],
    issues: [
      "undefined_syntax/missing_bracket_term_close",
      "undefined_syntax/unclosed_bracket_expression",
    ],
  },
  {
    name: "control escape may consume a regex delimiter",
    source: String.raw`s/\c/X/p`,
    nodes: [
      ["sed_character_escape", 2, 5],
      ["replacement_literal", 7, 8],
    ],
    issues: ["incomplete_syntax/unterminated_replacement"],
  },
  {
    name: "a control escape backslash argument leaves the delimiter unquoted",
    source: String.raw`s/\c\//p`,
    nodes: [["invalid_control_escape", 2, 5]],
    issues: ["invalid_syntax/invalid_control_escape"],
  },
  {
    name: "a control backslash argument ends before a delimiter escape",
    source: String.raw`s/\c\\//X/`,
    nodes: [
      ["invalid_control_escape", 2, 5],
      ["escaped_delimiter", 5, 7],
    ],
    issues: ["invalid_syntax/invalid_control_escape"],
  },
  {
    name: "a backslash after a control backslash takes the next delimiter escape",
    source: String.raw`s/\c\\\\//X/p`,
    nodes: [
      ["sed_character_escape", 2, 6],
      ["sed_character_escape", 6, 9],
    ],
  },
  {
    name: "a control introducer after a control backslash consumes a delimiter",
    source: String.raw`s/\c\\c//X/p`,
    nodes: [
      ["sed_character_escape", 2, 6],
      ["ordinary_character", 6, 7],
      ["ordinary_character", 7, 8],
    ],
  },
  {
    name: "BRE residual backslash ends an interval before a brace delimiter",
    languages: ["posix_sed"],
    source: String.raw`s}a\{1\c\\\}X}`,
    nodes: [
      ["invalid_interval_character", 6, 10],
      ["invalid_interval_close", 10, 11],
      ["replacement_literal", 12, 13],
    ],
    issues: [
      "undefined_syntax/invalid_interval_character",
      "undefined_syntax/invalid_interval_close",
    ],
  },
  {
    name: "BRE alternation ends an unclosed interval",
    languages: ["posix_sed"],
    source: String.raw`/a\{1\|b\{\x5c\x7cc/p`,
    nodes: [
      ["missing_interval_close", 5, 5],
      [String.raw`"\\|"`, 5, 7],
      ["missing_interval_minimum", 10, 10],
      ["missing_interval_close", 10, 10],
      ["sed_character_escape", 10, 18],
    ],
    issues: [
      "undefined_syntax/missing_interval_close",
      "undefined_syntax/missing_interval_minimum",
      "undefined_syntax/missing_interval_close",
    ],
  },
  {
    name: "ERE encoded group and alternation operators end an unclosed interval",
    languages: ["posix_sed_ere"],
    source: String.raw`/a{1\x7cb{1\x28c{1\x29/p`,
    nodes: [
      ["missing_interval_close", 4, 4],
      ["sed_character_escape", 4, 8],
      ["missing_interval_close", 11, 11],
      ["sed_character_escape", 11, 15],
      ["missing_interval_close", 18, 18],
      ["sed_character_escape", 18, 22],
    ],
    issues: [
      "undefined_syntax/missing_interval_close",
      "undefined_syntax/missing_interval_close",
      "undefined_syntax/missing_interval_close",
    ],
  },
  {
    name: "ERE encoded bracket opening ends an unclosed interval",
    languages: ["posix_sed_ere"],
    source: String.raw`/a{1\x5bb]/p`,
    nodes: [
      ["missing_interval_close", 4, 4],
      ["bracket_expression", 4, 10],
    ],
    issues: ["undefined_syntax/missing_interval_close"],
  },
  {
    name: "an escaped alternation delimiter ends an unclosed ERE interval",
    languages: ["posix_sed_ere"],
    source: String.raw`s|a{1\|b|X|`,
    nodes: [
      ["missing_interval_close", 5, 5],
      ["escaped_delimiter", 5, 7],
      ["replacement_literal", 9, 10],
    ],
    issues: ["undefined_syntax/missing_interval_close"],
  },
  {
    name: "an escaped bracket delimiter ends an unclosed BRE interval",
    languages: ["posix_sed"],
    source: String.raw`s[a\{1\[b][X[`,
    nodes: [
      ["missing_interval_close", 6, 6],
      ["bracket_expression", 6, 10],
      ["replacement_literal", 11, 12],
    ],
    issues: ["undefined_syntax/missing_interval_close"],
  },
  {
    name: "BRE residual backslash and an escaped brace delimiter close an interval",
    languages: ["posix_sed"],
    source: String.raw`s}a\{1\c\\\\}}X}`,
    nodes: [
      ["invalid_interval_character", 6, 10],
      ["escaped_delimiter", 10, 13],
      ["replacement_literal", 14, 15],
    ],
    issues: ["undefined_syntax/invalid_interval_character"],
  },
  {
    name: "BRE residual backslash and an escaped alternation delimiter end an interval",
    languages: ["posix_sed"],
    source: String.raw`s|a\{1\c\\\\|b|X|`,
    nodes: [
      ["invalid_interval_character", 6, 10],
      ["missing_interval_close", 10, 10],
      ["escaped_delimiter", 10, 13],
      ["replacement_literal", 15, 16],
    ],
    issues: [
      "undefined_syntax/invalid_interval_character",
      "undefined_syntax/missing_interval_close",
    ],
  },
  {
    name: "ERE escaped brace delimiter closes an interval",
    languages: ["posix_sed_ere"],
    source: String.raw`s}a{1,2\}b{\}}X}`,
    nodes: [
      ["escaped_delimiter", 7, 9],
      ["missing_interval_minimum", 11, 11],
      ["escaped_delimiter", 11, 13],
      ["replacement_literal", 14, 15],
    ],
    issues: ["undefined_syntax/missing_interval_minimum"],
  },
  {
    name: "ERE residual backslash ends an interval before the delimiter",
    languages: ["posix_sed_ere"],
    source: String.raw`s/a{1\c\\\/X/`,
    nodes: [
      ["invalid_interval_character", 5, 9],
      ["invalid_interval_character", 9, 10],
      ["replacement_literal", 11, 12],
    ],
    issues: [
      "undefined_syntax/invalid_interval_character",
      "undefined_syntax/invalid_interval_character",
      "undefined_syntax/missing_interval_close",
    ],
  },
  {
    name: "a residual backslash and an escaped delimiter form a numeric escape",
    source: String.raw`sx\c\\\\x41xYx`,
    nodes: [
      ["sed_character_escape", 2, 6],
      ["sed_character_escape", 6, 11],
      ["replacement_literal", 12, 13],
    ],
  },
  {
    name: "a residual backslash pairs with the next backslash and leaves the following one for an escape",
    source: String.raw`sx\c\\\\\\x41xYx`,
    nodes: [
      ["sed_character_escape", 2, 6],
      ["quoted_character", 6, 8],
      ["sed_character_escape", 8, 13],
      ["replacement_literal", 14, 15],
    ],
  },
  {
    name: "ERE residual numeric escape can close an interval",
    languages: ["posix_sed_ere"],
    source: String.raw`sxa{1\c\\\\x7dxYx`,
    nodes: [
      ["invalid_interval_character", 5, 9],
      ["sed_character_escape", 5, 9],
      ["sed_character_escape", 9, 14],
      ["replacement_literal", 15, 16],
    ],
    issues: ["undefined_syntax/invalid_interval_character"],
  },
  {
    name: "an encoded backslash cannot start a new ERE interval escape",
    languages: ["posix_sed_ere"],
    source: String.raw`s/a{\x5c`,
    nodes: [["invalid_interval_character", 4, 8]],
    issues: [
      "undefined_syntax/invalid_interval_character",
      "incomplete_syntax/missing_interval_close",
      "incomplete_syntax/unterminated_regular_expression",
    ],
  },
  {
    name: "ERE interval escape stays invalid where no digit completes it",
    languages: ["posix_sed_ere"],
    source: String.raw`s/a{1\xf`,
    nodes: [["invalid_interval_character", 5, 8]],
    issues: [
      "undefined_syntax/invalid_interval_character",
      "incomplete_syntax/missing_interval_close",
      "incomplete_syntax/unterminated_regular_expression",
    ],
  },
  {
    name: "ERE interval escape cut by a newline stays invalid",
    languages: ["posix_sed_ere"],
    source: "s/a{1\\x3\n",
    nodes: [["invalid_interval_character", 5, 8]],
    issues: [
      "undefined_syntax/invalid_interval_character",
      "undefined_syntax/missing_interval_close",
      "nonconforming_syntax/unterminated_regular_expression",
    ],
  },
  {
    name: "a residual control escape leaves an escaped newline to end the expression",
    source: "/\\c\\\\\\c\\\np",
    nodes: [
      ["invalid_control_escape", 5, 8],
      ["command_separator", 8, 9],
      ["print_function", 9, 10],
    ],
    issues: [
      "invalid_syntax/invalid_control_escape",
      "nonconforming_syntax/unterminated_regular_expression",
      "nonconforming_syntax/missing_function",
    ],
  },
  {
    name: "an escaped c delimiter is a character that starts no control escape",
    source: String.raw`sc\c\\cXc`,
    nodes: [
      ["escaped_delimiter", 2, 4],
      ["quoted_character", 4, 6],
      ["replacement_literal", 7, 8],
    ],
  },
  {
    name: "an ampersand delimiter cannot be a control escape argument in a translation",
    source: String.raw`y&a\c\&&b&`,
    nodes: [
      ["translation_literal", 2, 3],
      ["invalid_control_escape", 3, 7],
      ["translation_literal", 8, 9],
    ],
    issues: ["invalid_syntax/invalid_control_escape"],
  },
  {
    name: "a period is the element of its own collating symbol",
    source: "s/[[...]/]/X/",
    nodes: [
      ["collating_symbol", 3, 8],
      ["replacement_literal", 11, 12],
    ],
  },
  {
    name: "an equals sign is the element of its own equivalence class",
    source: "s/[[===]/]/X/",
    nodes: [
      ["equivalence_class", 3, 8],
      ["replacement_literal", 11, 12],
    ],
  },
  {
    name: "a delimiter ends an encoded bracket instead of opening a term",
    source: String.raw`s:\x5b\[:X:`,
    nodes: [
      ["bracket_expression", 2, 8],
      ["replacement_literal", 9, 10],
    ],
    issues: ["undefined_syntax/unclosed_bracket_expression"],
  },
  {
    name: "a delimiter ends an encoded bracket instead of closing a term",
    source: String.raw`s]\x5b\[.a.]X]`,
    nodes: [
      ["collating_element_single", 6, 7],
      ["collating_symbol", 7, 11],
      ["collating_element_single", 9, 10],
      ["replacement_literal", 12, 13],
    ],
    issues: [
      "undefined_syntax/missing_bracket_term_close",
      "undefined_syntax/unclosed_bracket_expression",
    ],
  },
  {
    name: "a term marker before the delimiter of an encoded bracket keeps its leaf",
    source: String.raw`s/\x5b\[=a=/X/`,
    nodes: [
      ['"="', 8, 9],
      ['"="', 10, 11],
      ["replacement_literal", 12, 13],
    ],
    issues: [
      "undefined_syntax/missing_bracket_term_close",
      "undefined_syntax/unclosed_bracket_expression",
    ],
  },
  {
    name: "invalid recursive control escape keeps its own issue",
    source: String.raw`/\c\./p`,
    nodes: [["invalid_control_escape", 1, 4]],
    issues: ["invalid_syntax/invalid_control_escape"],
  },
  {
    name: "a control escape at EOF can be completed",
    source: "/\\c\\",
    nodes: [["invalid_control_escape", 1, 4]],
    issues: [
      "incomplete_syntax/invalid_control_escape",
      "incomplete_syntax/unterminated_regular_expression",
      "incomplete_syntax/missing_function",
    ],
  },
  {
    name: "invalid encoding after control introducer is not a control error",
    source: Buffer.from("s/a/\\c\xff/", "latin1"),
    nodes: [
      ["replacement_escape", 4, 6],
      ["invalid_encoding", 6, 7],
    ],
    issues: ["invalid_syntax/invalid_encoding"],
  },
  {
    name: "text decodes escapes before a completed line",
    source: "a\\\n\\n\\x41\n",
    nodes: [
      ["text_escape", 3, 5],
      ["text_escape", 5, 9],
    ],
  },
  {
    name: "a newline after a control escape backslash continues the text",
    source: "a\\\nx\\c\\\ny\np",
    nodes: [
      ["text_literal", 3, 4],
      ["invalid_control_escape", 4, 8],
      ["text_literal", 8, 9],
      ["print_function", 10, 11],
    ],
    issues: ["invalid_syntax/invalid_control_escape"],
  },
  {
    name: "a text line is missing after a control escape newline at EOF",
    source: "a\\\nx\\c\\\n",
    nodes: [
      ["text_literal", 3, 4],
      ["invalid_control_escape", 4, 8],
    ],
    issues: [
      "incomplete_syntax/invalid_control_escape",
      "incomplete_syntax/missing_text",
    ],
  },
  {
    name: "dangling text backslash suppresses previous escape decoding",
    source: "a\\\n\\n\\x41\\",
    nodes: [
      ["text_literal", 3, 9],
      ["text_escape", 9, 10],
    ],
  },
  {
    name: "raw text keeps its line continuations",
    source: "a\\\n\\n\\\n\\x41\\",
    nodes: [
      ["text_literal", 3, 5],
      ["text_escaped_newline", 5, 7],
      ["text_literal", 7, 11],
      ["text_escape", 11, 12],
    ],
  },
  {
    name: "a source bracket shields the host delimiter after encoded opening",
    source: String.raw`s/\x5b[/X/`,
    nodes: [["sed_character_escape", 2, 6]],
    issues: [
      "incomplete_syntax/unclosed_bracket_expression",
      "incomplete_syntax/unterminated_regular_expression",
    ],
  },
  {
    name: "a hyphen after a range ends a bracket that a delimiter escape opened",
    source: String.raw`s[\[a-a-[x[`,
    nodes: [["range_expression", 4, 7]],
    issues: ["undefined_syntax/unclosed_bracket_expression"],
  },
  {
    name: "colon lists with no name are ordinary brackets",
    source: "/[:::]/p",
    nodes: [["bracket_expression", 1, 6]],
  },
  {
    name: "a range inside a colon list is not a misplaced class",
    source: "/[:a-b:]/p",
    nodes: [["range_expression", 3, 6]],
  },
  {
    name: "a compound term inside a colon list is not a misplaced class",
    source: "/[:[.a.]:]/p",
    nodes: [["collating_symbol", 3, 8]],
  },
  {
    name: "a simple colon name is a misplaced class",
    source: "/[:a:]/p",
    nodes: [["ambiguous_bracket_expression", 1, 6]],
    issues: ["unspecified_syntax/ambiguous_bracket_expression"],
  },
  {
    name: "BRE leading additional duplication is a literal escape",
    languages: ["posix_sed"],
    source: String.raw`/\+\?/p`,
    nodes: [
      ["sed_character_escape", 1, 3],
      ["bre_dupl_symbol", 3, 5],
    ],
  },
  {
    name: "ERE numeric interval parts preserve minimum and maximum fields",
    languages: ["posix_sed_ere"],
    source: String.raw`/a\x7b\x32\x2c\x33\x7d/p`,
    nodes: [
      ["sed_character_escape", 2, 6],
      ["sed_character_escape", 6, 10],
      ["sed_character_escape", 10, 14],
      ["sed_character_escape", 14, 18],
      ["sed_character_escape", 18, 22],
    ],
    fields: [
      [6, "minimum"],
      [14, "maximum"],
    ],
  },
  {
    name: "ERE backreferences keep their role",
    languages: ["posix_sed_ere"],
    source: String.raw`/(a)\1/p`,
    nodes: [["backreference", 4, 6]],
  },
];

for (const grammar of grammars) {
  for (const fixture of unspecifiedEscapeCases) {
    if (fixture.languages && !fixture.languages.includes(grammar.name))
      continue;
    test(`${grammar.name}: ${fixture.name}`, () => {
      const parsed = parseSuccessfully(grammar.scope, fixture.source);
      assert.deepEqual(
        issuePaths(parsed.nodes),
        fixture.issues ?? [],
        fixture.name,
      );
      const kinds = new Set(fixture.nodes.map(([kind]) => kind));
      assert.deepEqual(
        parsed.nodes
          .filter((node) => kinds.has(node.kind))
          .map(({ kind, startByte, endByte }) => [kind, startByte, endByte]),
        fixture.nodes,
        fixture.name,
      );
      for (const kind of fixture.absent ?? [])
        assert.ok(!parsed.nodes.some((node) => node.kind === kind), kind);
      for (const [byte, field] of fixture.fields ?? []) {
        assert.ok(
          parsed.nodes.some(
            (node) =>
              node.kind === "sed_character_escape" &&
              node.startByte === byte &&
              node.field === field,
          ),
          `${field} at ${byte}`,
        );
      }
      for (const kind of fixture.duplications ?? []) {
        const index = parsed.nodes.findIndex((node) => node.kind === kind);
        assert.equal(
          parsed.nodes[parsed.nodes[index].parent].kind,
          grammar.name === "posix_sed" ? "bre_dupl_symbol" : "ere_dupl_symbol",
        );
      }
      const bytes = Buffer.from(fixture.source);
      const withSuffix = Buffer.concat([bytes, Buffer.from("\n")]);
      assertIncrementalContract(
        parsed,
        parse(grammar.scope, withSuffix, [
          { byte: bytes.length, deleteBytes: 1, insert: "" },
        ]),
        fixture.name,
      );
      const extended = parseSuccessfully(grammar.scope, withSuffix);
      assertIncrementalContract(
        extended,
        parse(grammar.scope, bytes, [
          { byte: bytes.length, deleteBytes: 0, insert: "\n" },
        ]),
        fixture.name,
      );
    });
  }
}

for (const grammar of grammars) {
  test(`${grammar.name}: layout stays outside commands and empty lists`, () => {
    for (const { source, commands, lists } of [
      { source: " \t", commands: [], lists: [] },
      { source: " p; ", commands: [[1, 2]], lists: [[1, 3]] },
      { source: " 1 p", commands: [[1, 4]], lists: [[1, 4]] },
      { source: " ; ", commands: [], lists: [[1, 2]] },
      {
        source: "{ p; } ",
        commands: [
          [0, 6],
          [2, 3],
        ],
        lists: [
          [0, 6],
          [2, 4],
        ],
      },
      { source: "r file ", commands: [[0, 7]], lists: [[0, 7]] },
      { source: "a\\\n ", commands: [[0, 4]], lists: [[0, 4]] },
      { source: ":a \t", commands: [[0, 2]], lists: [[0, 2]] },
      {
        source: "{b a } ",
        commands: [
          [0, 6],
          [1, 4],
        ],
        lists: [
          [0, 6],
          [1, 4],
        ],
      },
    ]) {
      const result = parseSuccessfully(grammar.scope, source);
      const ranges = (kind) =>
        result.nodes
          .filter((node) => node.kind === kind)
          .map(({ startByte, endByte }) => [startByte, endByte]);
      assert.deepEqual(ranges("editing_command"), commands, source);
      assert.deepEqual(ranges("command_list"), lists, source);
      for (let byte = 0; byte < source.length; byte++) {
        if (source[byte] !== " " && source[byte] !== "\t") continue;
        assertIncrementalContract(
          result,
          parse(grammar.scope, source, [
            { byte, deleteBytes: 1, insert: "" },
            { byte, deleteBytes: 0, insert: source[byte] },
          ]),
          source,
        );
      }
    }
  });

  test(`${grammar.name}: missing elements follow permitted layout before completion`, () => {
    for (const { source, reason, completed } of [
      { source: "1 \t", reason: "missing_function", completed: "1 \tp" },
      { source: "r \t", reason: "missing_rfile", completed: "r \tfile" },
      { source: "{; \t", reason: "missing_closing_brace", completed: "{; \t}" },
    ]) {
      const result = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(
        result.nodes
          .filter((node) => node.kind === reason)
          .map(({ startByte, endByte }) => [startByte, endByte]),
        [[source.length, source.length]],
        source,
      );
      const fresh = parseSuccessfully(grammar.scope, completed);
      assert.deepEqual(issueSignatures(fresh.nodes), []);
      assertIncrementalContract(
        fresh,
        parse(grammar.scope, source, [
          {
            byte: source.length,
            deleteBytes: 0,
            insert: completed.slice(source.length),
          },
        ]),
        completed,
      );
      assertIncrementalContract(
        result,
        parse(grammar.scope, completed, [
          {
            byte: source.length,
            deleteBytes: completed.length - source.length,
            insert: "",
          },
        ]),
        source,
      );
    }
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: EOF reclassification follows appended source in fresh and incremental parses`, () => {
    for (const { source, suffix, reason, outcome } of [
      {
        source: "/[[=]",
        suffix: "x=]]/p",
        reason: "invalid_equivalence_class_element",
        outcome: null,
      },
      {
        source: "/[[=-",
        suffix: "x=]]/p",
        reason: "invalid_equivalence_class_element",
        outcome: null,
      },
      {
        source: "/[[=-=",
        suffix: "x=]]/p",
        reason: "invalid_equivalence_class_element",
        outcome: null,
      },
      {
        source: "/[[=-",
        suffix: "=]]/p",
        reason: "invalid_equivalence_class_element",
        outcome: "undefined_syntax",
      },
      {
        source: "/[[=]",
        suffix: "\n",
        reason: "invalid_equivalence_class_element",
        outcome: "undefined_syntax",
      },
      {
        source: "p ",
        suffix: "}",
        reason: "unexpected_command_text",
        outcome: null,
      },
      {
        source: "p \t",
        suffix: "\n",
        reason: "unexpected_command_text",
        outcome: "nonconforming_syntax",
      },
      {
        source: "p ",
        suffix: "x",
        reason: "unexpected_command_text",
        outcome: "nonconforming_syntax",
      },
      ...(grammar.name === "posix_sed"
        ? [
            {
              source: "/a\\b\\{\\x3",
              suffix: "1\\}/p",
              reason: "invalid_interval_syntax",
              outcome: null,
            },
            {
              source: "/a\\b\\{1",
              suffix: "/p",
              reason: "invalid_interval_syntax",
              outcome: "undefined_syntax",
            },
            {
              source: "s,a\\{\\",
              suffix: ",2\\},b,",
              reason: "missing_interval_minimum",
              outcome: null,
            },
            {
              source: "s1a\\{\\",
              suffix: "1\\}1b1",
              reason: "missing_interval_minimum",
              outcome: null,
            },
            {
              source: "/\\x5c[a\\{\\",
              suffix: "x31\\}]/p",
              reason: "missing_interval_minimum",
              outcome: null,
            },
            {
              source: "/a\\{\\",
              suffix: "\n",
              reason: "missing_interval_minimum",
              outcome: "undefined_syntax",
            },
          ]
        : []),
    ]) {
      const original = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(
        issueSignatures(original.nodes)
          .filter((issue) => issue.reason === reason)
          .map((issue) => issue.outcome),
        ["incomplete_syntax"],
        source,
      );
      const completed = parseSuccessfully(grammar.scope, source + suffix);
      assert.deepEqual(
        issueSignatures(completed.nodes)
          .filter((issue) => issue.reason === reason)
          .map((issue) => issue.outcome),
        outcome === null ? [] : [outcome],
        source + suffix,
      );
      assertIncrementalContract(
        completed,
        parseSuccessfully(grammar.scope, source, [
          { byte: source.length, deleteBytes: 0, insert: suffix },
        ]),
        source + suffix,
      );
      assertIncrementalContract(
        original,
        parseSuccessfully(grammar.scope, source + suffix, [
          { byte: source.length, deleteBytes: suffix.length, insert: "" },
        ]),
        source,
      );
    }
    for (const { source, edit, expected } of [
      {
        source: "s/a/b/w file;",
        edit: { byte: 13, deleteBytes: 0, insert: "p" },
        expected: "s/a/b/w file;p",
      },
      {
        source: "s/a/b/w file;p",
        edit: { byte: 13, deleteBytes: 1, insert: "" },
        expected: "s/a/b/w file;",
      },
      {
        source: "s/a/b/w file;}",
        edit: { byte: 14, deleteBytes: 0, insert: "p" },
        expected: "s/a/b/w file;}p",
      },
      {
        source: "s/a/b/w file;}p",
        edit: { byte: 14, deleteBytes: 1, insert: "" },
        expected: "s/a/b/w file;}",
      },
      {
        source: "s/a/b/w file;};p",
        edit: { byte: 0, deleteBytes: 0, insert: "{" },
        expected: "{s/a/b/w file;};p",
      },
      {
        source: "{s/a/b/w file;};p",
        edit: { byte: 0, deleteBytes: 1, insert: "" },
        expected: "s/a/b/w file;};p",
      },
      {
        source: "s/a/b/2g",
        edit: { byte: 6, deleteBytes: 1, insert: "" },
        expected: "s/a/b/g",
      },
      {
        source: "s/a/b/g",
        edit: { byte: 6, deleteBytes: 0, insert: "2" },
        expected: "s/a/b/2g",
      },
      {
        source: "s/a/b/2wg file",
        edit: { byte: 6, deleteBytes: 1, insert: "" },
        expected: "s/a/b/wg file",
      },
    ]) {
      assert.deepEqual(applyEdits(source, [edit]), Buffer.from(expected));
      assertIncrementalContract(
        parseSuccessfully(grammar.scope, expected),
        parseSuccessfully(grammar.scope, source, [edit]),
        expected,
      );
    }
  });
}
