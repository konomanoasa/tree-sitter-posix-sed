import assert from "node:assert/strict";
import { test } from "node:test";
import { posix_sed, posix_sed_ere } from "@konomanoasa/tree-sitter-posix-sed";
import { grammars } from "../scripts/tree-sitter.js";
import {
  assertNoNodes,
  issuePaths,
  issueSignatures,
  relativeChildren,
  subtree,
  syntaxSignatures,
} from "./support/cst.js";
import {
  applyEdits,
  assertIncrementalContract,
  collatingTerms,
  createParser,
  parse,
  parseSuccessfully,
} from "./support/parser.js";

const invalidCharacterCases = [
  {
    name: "function at source end",
    source: "\0",
    issues: [["unknown_function", "[0, 0] - [0, 1]"]],
    encodingIssues: [["invalid_encoding", "[0, 0] - [0, 1]"]],
  },
  {
    name: "function between complete commands",
    source: "p\n\0\nq\n",
    issues: [["unknown_function", "[1, 0] - [1, 1]"]],
    encodingIssues: [["invalid_encoding", "[1, 0] - [1, 1]"]],
  },
  {
    name: "trailing command text",
    source: "pX\0q\0\n",
    issues: [["unexpected_command_text", "[0, 1] - [0, 5]"]],
    encodingIssues: [
      ["unexpected_command_text", "[0, 1] - [0, 5]"],
      ["invalid_encoding", "[0, 2] - [0, 3]"],
      ["invalid_encoding", "[0, 4] - [0, 5]"],
    ],
    nulIssues: [
      ["unexpected_command_text", "[0, 1] - [0, 5]"],
      ["nul_character", "[0, 2] - [0, 3]"],
      ["nul_character", "[0, 4] - [0, 5]"],
    ],
  },
  {
    name: "command text after block trailing blanks",
    source: "{p;} \0\n",
    issues: [
      ["unexpected_command_text", "[0, 5] - [0, 6]"],
      ["nul_character", "[0, 5] - [0, 6]"],
    ],
    encodingIssues: [["invalid_encoding", "[0, 5] - [0, 6]"]],
  },
  {
    name: "block command text before a blank",
    source: "{p;}\0 ;q\n",
    issues: [
      ["unexpected_command_text", "[0, 4] - [0, 6]"],
      ["nul_character", "[0, 4] - [0, 5]"],
    ],
    encodingIssues: [
      ["invalid_encoding", "[0, 4] - [0, 5]"],
      ["unexpected_command_text", "[0, 5] - [0, 6]"],
    ],
  },
  ...["s", "y"].map((verb) => ({
    name: `${verb} opening delimiter`,
    encodingIssues: [
      ["invalid_encoding", "[0, 1] - [0, 2]"],
      ["unexpected_command_text", "[0, 2] - [0, 3]"],
    ],
    source: `${verb}\0p\n`,
    issues: [
      ["invalid_delimiter", "[0, 1] - [0, 2]"],
      ["unexpected_command_text", "[0, 2] - [0, 3]"],
    ],
  })),
  {
    name: "context address opening delimiter",
    source: "\\\0p\n",
    issues: [["invalid_delimiter", "[0, 1] - [0, 2]"]],
    encodingIssues: [["invalid_encoding", "[0, 1] - [0, 2]"]],
  },
  {
    name: "function character repeated before command text",
    source: "\0\0z\n",
    issues: [
      ["unknown_function", "[0, 0] - [0, 1]"],
      ["unexpected_command_text", "[0, 1] - [0, 3]"],
      ["nul_character", "[0, 1] - [0, 2]"],
    ],
    encodingIssues: [
      ["invalid_encoding", "[0, 0] - [0, 2]"],
      ["unexpected_command_text", "[0, 2] - [0, 3]"],
    ],
  },
  ...["s", "y"].map((verb) => ({
    name: `${verb} opening delimiter character repeated before command text`,
    source: `${verb}\0\0p\n`,
    issues: [
      ["invalid_delimiter", "[0, 1] - [0, 2]"],
      ["unexpected_command_text", "[0, 2] - [0, 4]"],
      ["nul_character", "[0, 2] - [0, 3]"],
    ],
    encodingIssues: [
      ["invalid_encoding", "[0, 1] - [0, 3]"],
      ["unexpected_command_text", "[0, 3] - [0, 4]"],
    ],
  })),
  {
    name: "context address opening delimiter character repeated before a function",
    source: "\\\0\0p\n",
    issues: [
      ["invalid_delimiter", "[0, 1] - [0, 2]"],
      ["unknown_function", "[0, 2] - [0, 3]"],
      ["unexpected_command_text", "[0, 3] - [0, 4]"],
    ],
    encodingIssues: [["invalid_encoding", "[0, 1] - [0, 3]"]],
  },
];

for (const grammar of grammars) {
  for (const [name, character] of [
    ["NUL", "\0"],
    ["decode error", "\xff"],
  ]) {
    for (const testCase of invalidCharacterCases) {
      test(`${grammar.name}: ${name}: ${testCase.name}`, () => {
        const source = Buffer.from(
          testCase.source.replaceAll("\0", character),
          "latin1",
        );
        const fresh = parseSuccessfully(grammar.scope, source);
        assert.deepEqual(
          issueSignatures(fresh.nodes),
          (character === "\0"
            ? (testCase.nulIssues ?? testCase.issues)
            : testCase.encodingIssues
          ).map(([reason, range]) => ({
            outcome:
              reason === "invalid_encoding"
                ? "invalid_syntax"
                : "nonconforming_syntax",
            reason,
            range,
          })),
          fresh.stdout,
        );
        assertNoNodes(fresh.nodes, "ERROR", "MISSING");
        const incremental = parse(
          grammar.scope,
          Buffer.concat([Buffer.from("p\n"), source]),
          [{ byte: 0, deleteBytes: 2, insert: "" }],
        );
        assertIncrementalContract(
          fresh,
          incremental,
          `${name}: ${testCase.name}`,
        );
      });
    }
  }
}

const nulPayloadCases = [
  {
    name: "leading replacement NUL",
    source: "s/a/\u0000bc/\nq\n",
  },
  {
    name: "consecutive replacement NULs between literals",
    source: "s/a/a\u0000\u0000b/\nq\n",
  },
  {
    name: "trailing replacement NUL",
    source: "s/a/ab\u0000/\nq\n",
  },
  {
    name: "leading translation source NUL",
    source: "y/\u0000ab/xy/\nq\n",
  },
  {
    name: "trailing translation destination NUL",
    source: "y/ab/xy\u0000/\nq\n",
  },
  {
    name: "NUL as the only text character",
    source: "a\\\n\u0000\nq\n",
  },
  {
    name: "NULs on both sides of a continued text line",
    source: "a\\\n\u0000a\\\nb\u0000\nq\n",
  },
  {
    name: "label definition keeps one owner around NUL",
    source: ":a\u0000b\nq\n",
  },
  {
    name: "branch label begins with NUL",
    source: "b \u0000ab\nq\n",
  },
  {
    name: "test label ends with NUL",
    source: "t ab\u0000\nq\n",
  },
  {
    name: "read file keeps whitespace and semicolon after NUL",
    source: "r \u0000 a;\u0000\nq\n",
  },
  {
    name: "write file keeps its semicolon after NUL",
    source: "w a\u0000;b\nq\n",
  },
  {
    name: "substitution write file keeps its semicolon after NUL",
    source: "s/a/b/w \u0000 a;q\nq\n",
  },
  {
    name: "ordinary comment text splits around NUL",
    source: "#a\u0000b\nq\n",
  },
  {
    name: "default-output directive keeps its NUL-containing tail",
    source: "#n\u0000a\u0000\nq\n",
  },
  {
    name: "replacement escape prefix preserves the following NUL issue",
    source: "s/a/\\\u0000/\nq\n",
    repair: "\\",
  },
  {
    name: "translation escape prefix preserves the following NUL issue",
    source: "y/\\\u0000/x/\nq\n",
    repair: "\\",
  },
  {
    name: "text escape prefix preserves the following NUL issue",
    source: "a\\\n\\\u0000\nq\n",
    repair: "\\",
  },
];

for (const grammar of grammars) {
  for (const testCase of nulPayloadCases) {
    test(`${grammar.name}: NUL payload edits preserve owners and following commands: ${testCase.name}`, () => {
      const isolatedQuit = relativeChildren(
        parseSuccessfully(grammar.scope, "q\n").nodes,
        "command_list",
        "editing_command",
      )[0].nodes;

      const firstNul = testCase.source.indexOf("\0");
      const history = `${testCase.source.slice(0, firstNul)}x${testCase.source.slice(firstNul)}`;
      const edits = [{ byte: firstNul, deleteBytes: 1, insert: "" }];
      assert.deepEqual(
        applyEdits(history, edits),
        Buffer.from(testCase.source),
      );
      const fresh = parseSuccessfully(grammar.scope, testCase.source);
      const incremental = parseSuccessfully(grammar.scope, history, edits);
      assertIncrementalContract(fresh, incremental, testCase.name);
      const lastCommand = relativeChildren(
        fresh.nodes,
        "command_list",
        "editing_command",
      ).at(-1);
      assert.ok(lastCommand, testCase.name);
      assert.deepEqual(lastCommand.nodes, isolatedQuit, testCase.name);
      const repair = testCase.repair ?? "a";
      const repaired = testCase.source.replaceAll("\0", repair);
      const repairs = [];
      for (let index = testCase.source.length - 1; index >= 0; index--) {
        if (testCase.source[index] === "\0")
          repairs.push({ byte: index, deleteBytes: 1, insert: repair });
      }
      assert.deepEqual(
        applyEdits(testCase.source, repairs),
        Buffer.from(repaired),
      );
      const repairedFresh = parseSuccessfully(grammar.scope, repaired);
      assertNoNodes(repairedFresh.nodes, "ERROR", "MISSING");
      assert.deepEqual(issueSignatures(repairedFresh.nodes), []);
      assertIncrementalContract(
        repairedFresh,
        parse(grammar.scope, testCase.source, repairs),
        testCase.name,
      );
    });
  }
}

for (const grammar of grammars) {
  const expressionOwner =
    grammar.name === "posix_sed"
      ? "one_char_or_coll_elem_bre"
      : "one_char_or_coll_elem_ere";
  const duplicationOwner =
    grammar.name === "posix_sed" ? "bre_dupl_symbol" : "ere_dupl_symbol";
  const opening = grammar.name === "posix_sed" ? "\\{" : "{";
  const closing = grammar.name === "posix_sed" ? "\\}" : "}";
  for (const context of [
    { name: "function", prefix: "", suffix: "\np\n", owner: "editing_command" },
    {
      name: "command tail",
      prefix: "p",
      suffix: "\nq\n",
      owner: "editing_command",
    },
    {
      name: "substitution flags",
      prefix: "s/a/b/",
      suffix: "g\n",
      owner: "substitution_flags",
    },
    {
      name: "expression",
      prefix: "/a",
      suffix: "b/p\n",
      owner: expressionOwner,
    },
    {
      name: "escaped expression",
      prefix: "/a\\",
      suffix: "/p\n",
      owner: expressionOwner,
    },
    { name: "range end", prefix: "/[a-", suffix: "]/p\n", owner: "end_range" },
    {
      name: "collating symbol",
      prefix: "/[[.a",
      suffix: "b.]]/p\n",
      owner: "collating_symbol",
    },
    {
      name: "equivalence class",
      prefix: "/[[=a",
      suffix: "b=]]/p\n",
      owner: "equivalence_class",
    },
    {
      name: "character class",
      prefix: "/[[:a",
      suffix: "b:]]/p\n",
      owner: "character_class",
    },
    {
      name: "replacement",
      prefix: "s/a/b",
      suffix: "c/\n",
      owner: "replacement",
    },
    {
      name: "escaped replacement",
      prefix: "s/a/\\",
      suffix: "/\n",
      owner: "replacement",
    },
    {
      name: "translation",
      prefix: "y/a",
      suffix: "b/xy/\n",
      owner: "translation_string",
    },
    {
      name: "escaped translation",
      prefix: "y/\\",
      suffix: "/a/\n",
      owner: "translation_string",
    },
    { name: "label", prefix: ":ab", suffix: "cd\n", owner: "label" },
    { name: "read file", prefix: "r ab", suffix: "cd\n", owner: "rfile" },
    { name: "write file", prefix: "w ab", suffix: "cd\n", owner: "wfile" },
    {
      name: "substitution write file",
      prefix: "s/a/b/w ab",
      suffix: "cd\n",
      owner: "wfile",
    },
    { name: "comment", prefix: "# ab", suffix: "cd\n", owner: "comment" },
    { name: "text", prefix: "a\\\nab", suffix: "cd\n", owner: "text" },
    {
      name: "before count",
      prefix: `/a${opening}`,
      suffix: `1${closing}/p\n`,
      owner: duplicationOwner,
      counts: [["count", "1"]],
    },
    {
      name: "within count",
      prefix: `/a${opening}1`,
      suffix: `2${closing}/p\n`,
      owner: duplicationOwner,
      counts: [
        ["count", "1"],
        ["count", "2"],
      ],
    },
    {
      name: "after count",
      prefix: `/a${opening}1`,
      suffix: `${closing}/p\n`,
      owner: duplicationOwner,
      counts: [["count", "1"]],
    },
    {
      name: "before maximum",
      prefix: `/a${opening}1,`,
      suffix: `2${closing}/p\n`,
      owner: duplicationOwner,
      counts: [
        ["minimum", "1"],
        ["maximum", "2"],
      ],
    },
    {
      name: "within maximum",
      prefix: `/a${opening}1,2`,
      suffix: `3${closing}/p\n`,
      owner: duplicationOwner,
      counts: [
        ["minimum", "1"],
        ["maximum", "2"],
        ["maximum", "3"],
      ],
    },
    {
      name: "after maximum",
      prefix: `/a${opening}1,2`,
      suffix: `${closing}/p\n`,
      owner: duplicationOwner,
      counts: [
        ["minimum", "1"],
        ["maximum", "2"],
      ],
    },
    {
      name: "truncated sequence at EOF",
      prefix: "# ",
      suffix: "",
      owner: "comment",
      bytes: [0xf0, 0x9f, 0x98],
    },
  ]) {
    test(`${grammar.name}: decoding failure stays in ${context.name}`, () => {
      const prefix = Buffer.from(context.prefix);
      const bytes = Buffer.from(context.bytes ?? [0xff, 0x80, 0xfe]);
      const source = Buffer.concat([
        prefix,
        bytes,
        Buffer.from(context.suffix),
      ]);
      const result = parseSuccessfully(grammar.scope, source);
      assert.deepEqual(issuePaths(result.nodes), [
        "invalid_syntax/invalid_encoding",
      ]);
      const issue = result.nodes.find(({ kind }) => kind === "syntax_issue");
      assert.ok(issue);
      assert.deepEqual(
        [issue.startByte, issue.endByte],
        [prefix.length, prefix.length + bytes.length],
      );
      assert.equal(result.nodes[issue.parent].kind, context.owner);
      assertNoNodes(result.nodes, "ERROR", "MISSING");
      if (context.counts !== undefined) {
        assert.deepEqual(
          result.nodes
            .filter(({ kind }) => kind === "duplication_count")
            .map(({ field, startByte, endByte }) => [
              field,
              source.subarray(startByte, endByte).toString(),
            ]),
          context.counts,
        );
      }
      const history = Buffer.concat([
        prefix,
        Buffer.from("x"),
        bytes,
        Buffer.from(context.suffix),
      ]);
      assertIncrementalContract(
        result,
        parse(grammar.scope, history, [
          { byte: prefix.length, deleteBytes: 1, insert: "" },
        ]),
        context.name,
      );
    });
  }
}

test("a UTF-16 buffer boundary inside a character preserves the original leaf boundaries", () => {
  const range = (node) => `${node.type} [${node.startIndex},${node.endIndex})`;
  for (const language of [posix_sed, posix_sed_ere]) {
    const parser = createParser(language);
    for (const { source, leaf, issues = [] } of [
      { source: "#a日本😀éz\n", leaf: "comment_text [1,8)" },
      { source: "/a😀b/p\n", leaf: "ordinary_character [2,4)" },
      { source: "/[😀-z]/p\n", leaf: "collating_element_single [2,4)" },
      { source: "/[[.a😀b.]]/p\n", leaf: "collating_element_multi [4,8)" },
      { source: "s/\\c😀/x/\n", leaf: "escape_argument [4,6)" },
      { source: "s😀a😀b😀\n", leaf: "delimiter [1,3)" },
      { source: "s/a/b😀c/\n", leaf: "replacement_literal [4,8)" },
      { source: "s/a/\\😀/\n", leaf: "replacement_escape [4,7)" },
      { source: "y/a😀/bc/\n", leaf: "translation_literal [2,5)" },
      { source: "a\\\nx😀\\", leaf: "text_literal [3,6)" },
      { source: ":a😀b\n", leaf: "label_literal [1,5)" },
      { source: "r a😀b\n", leaf: "file_literal [2,6)" },
      {
        source: "s/a/b/😀\n",
        leaf: "invalid_substitution_flag [6,8)",
        issues: ["invalid_substitution_flag [6,8)"],
      },
      {
        source: "1, 😀p\n",
        leaf: "unknown_function [3,5)",
        issues: [
          "omitted_address [2,2)",
          "unknown_function [3,5)",
          "unexpected_command_text [5,6)",
        ],
      },
      {
        source: "p 😀;p\n",
        leaf: "unexpected_command_text [1,4)",
        issues: ["unexpected_command_text [1,4)"],
      },
    ]) {
      const index = source.search(/[\ud800-\udbff]/);
      for (const bufferSize of [2, 3, index + 2]) {
        const context = `${source} with bufferSize ${bufferSize}`;
        const root = parser.parse(source, null, { bufferSize }).rootNode;
        assert.equal(root.hasError, false, context);
        assert.equal(
          range(root.namedDescendantForIndex(index, index + 2)),
          leaf,
          context,
        );
        assert.deepEqual(
          root
            .descendantsOfType("syntax_issue")
            .map((issue) => range(issue.child(0)?.child(0))),
          issues,
          context,
        );
      }
    }
  }
});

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
}

for (const grammar of grammars) {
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
