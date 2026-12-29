import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { posix_sed, posix_sed_ere } from "@konomanoasa/tree-sitter-posix-sed";
import { grammars, root } from "../scripts/tree-sitter.js";
import {
  assertNoNodes,
  issueSignatures,
  nodeRange,
  parseCst,
  publicNodes,
  relativeChildren,
} from "./support/cst.js";
import {
  assertIncrementalContract,
  createParser,
  parse,
  parseSuccessfully,
} from "./support/parser.js";

function parseCorpus(text) {
  const sections = text.split("==================\n");
  assert.equal(sections.shift(), "", "corpus must begin with a header");
  assert.equal(sections.length % 2, 0, "corpus headers must be paired");
  const cases = [];
  for (let index = 0; index < sections.length; index += 2) {
    const [name, ...attributes] = sections[index].trimEnd().split("\n");
    assert.ok(name, "corpus case must have a name");
    const languages = [];
    for (const attribute of attributes) {
      if (attribute === ":cst") continue;
      const match = /^:language\(([a-z_]+)\)$/.exec(attribute);
      assert.ok(match, `unsupported corpus attribute: ${attribute}`);
      assert.ok(!languages.includes(match[1]), `${name}: duplicate language`);
      languages.push(match[1]);
    }
    assert.ok(languages.length > 0, `${name}: missing language`);
    const body = sections[index + 1];
    const end = body.lastIndexOf("\n---\n");
    assert.notEqual(end, -1, `${name}: missing output separator`);
    const input = body.slice(0, end);
    const source = input.endsWith("\r") ? input.slice(0, -1) : input;
    cases.push({ name, languages, source });
  }
  return cases;
}

const nodeLanguages = { posix_sed, posix_sed_ere };
const fieldNames = [
  ...new Set(
    Object.values(nodeLanguages).flatMap(({ nodeTypeInfo }) =>
      nodeTypeInfo.flatMap((info) =>
        "fields" in info ? Object.keys(info.fields) : [],
      ),
    ),
  ),
];

function assertFieldLookups(language, source) {
  const parser = createParser(language);
  const nodes = [parser.parse(source).rootNode];
  for (const node of nodes) {
    const fields = node.children.map((_, index) =>
      node.fieldNameForChild(index),
    );
    for (const field of fieldNames) {
      assert.equal(
        node.childForFieldName(field)?.id,
        node.children[fields.indexOf(field)]?.id,
        `${JSON.stringify(source)}: ${field} of ${node.type} at ${node.startIndex}`,
      );
    }
    nodes.push(...node.children);
  }
}

test("posix_sed: corpus reader preserves source and language selection", () => {
  const header = "==================\n";
  const separator = "\n---\n";
  const source = "p\0\n";
  assert.deepEqual(
    parseCorpus(
      `${header}Shared input\n:language(posix_sed)\n:language(posix_sed_ere)\n:cst\n${header}${source}${separator}expected\n\n` +
        `${header}Input at EOF\n:language(posix_sed)\n${header}p${separator}(script)\n`,
    ),
    [
      {
        name: "Shared input",
        languages: ["posix_sed", "posix_sed_ere"],
        source,
      },
      { name: "Input at EOF", languages: ["posix_sed"], source: "p" },
    ],
  );
});

const corpusDirectory = join(root, "test", "corpus");
for (const file of readdirSync(corpusDirectory).sort()) {
  const cases = parseCorpus(readFileSync(join(corpusDirectory, file), "utf8"));
  for (const [name, language] of Object.entries(nodeLanguages)) {
    test(`${name}: ${file}: field lookups return only direct children`, () => {
      for (const { languages, source } of cases) {
        if (languages.includes(name)) assertFieldLookups(language, source);
      }
    });
  }
  for (const { name, languages, source } of cases) {
    for (const language of languages) {
      const grammar = grammars.find(({ name }) => name === language);
      assert.ok(grammar, `${file}: unknown language ${language}`);
      test(`${language}: ${file}: ${name}: CST invariants and fresh determinism`, () => {
        const first = parseSuccessfully(grammar.scope, source);
        const second = parseSuccessfully(grammar.scope, source);
        issueSignatures(first.nodes);
        assertNoNodes(first.nodes, "ERROR", "MISSING");
        assert.deepEqual(second.nodes, first.nodes);
      });
    }
  }
}

for (const [name, language] of Object.entries(nodeLanguages)) {
  test(`${name}: nested fields belong only to their direct owner`, () => {
    for (const source of [
      "{",
      "}",
      "a/",
      "#n",
      "#n\0",
      "1q",
      ",q",
      "1 :",
      ",,",
      "!!",
      "p\0",
      "s///wp",
      "s/a/b/w",
      "s//b/\0g",
      "s/[[=a=]-z",
      "/[----c]/p",
      "/[:alpha:]/p",
      "/{/p",
      String.raw`/a\x2a/p`,
      String.raw`/a\x5cw\x5cb\x5c/p`,
      String.raw`/\c\\/p`,
      String.raw`s/a/\x41\c\x/`,
      String.raw`y/\x41\c\x/ab/`,
      "a\\\n\\cA\\c\\x\n",
    ]) {
      assertFieldLookups(language, source);
    }
  });

  test(`${name}: a parse resumed after any stop keeps its tree`, () => {
    const parser = createParser(language);
    for (const [opening, unit, closing] of [
      ["", "p\n}", ""],
      ["{", "p\n\ud800\n", "}"],
      ["/[", "a\ud800", "]/p"],
      ["", ";", "/[[:a:]-\\"],
    ]) {
      for (let count = 1; count <= 45; count++) {
        const source = opening + unit.repeat(count) + closing;
        let callbacks = 0;
        const countCallbacks = () => {
          callbacks++;
          return false;
        };
        const expected = parser
          .parse(source, null, { progressCallback: countCallbacks })
          .rootNode.toString();
        for (let stop = 1; stop <= callbacks; stop++) {
          let calls = 0;
          const options = { progressCallback: () => ++calls === stop };
          const context = `${JSON.stringify(unit)} x ${count}, stop ${stop}`;
          assert.equal(parser.parse(source, null, options), null, context);
          assert.equal(
            parser.parse(source, null, options).rootNode.toString(),
            expected,
            context,
          );
        }
      }
    }
  });
}

const cstSource = "# é\n1,";
const cstOutput = [
  "0:0 - 1:2   script",
  "0:0 - 1:2     command_list",
  "0:0 - 0:4       editing_command",
  "0:0 - 0:4         function: function",
  "0:0 - 0:4           comment_function",
  "0:0 - 0:1             verb: function_verb `#`",
  "0:1 - 0:4             comment: comment",
  "0:1 - 0:4               comment_text ` é`",
  "0:4 - 1:0       command_separator",
  "0:4 - 0:5         `\\n`",
  "1:0 - 1:2       editing_command",
  "1:0 - 1:2         addresses: address_clause",
  "1:0 - 1:1           first: address",
  "1:0 - 1:1             line_number_address `1`",
  "1:1 - 1:2           separator: address_separator `,`",
  "1:2 - 1:2           issue: syntax_issue",
  "1:2 - 1:2             incomplete_syntax",
  "1:2 - 1:2               omitted_address",
  "1:2 - 1:2         issue: syntax_issue",
  "1:2 - 1:2           incomplete_syntax",
  "1:2 - 1:2             missing_function",
].join("\n");

test("posix_sed: CST helpers retain fields, UTF-8 byte offsets and zero-width issues", () => {
  const nodes = parseCst(cstOutput, cstSource);
  assert.deepEqual(
    nodes.map(({ kind, field, parent, start, end, startByte, endByte }) => [
      kind,
      field,
      parent,
      start,
      end,
      startByte,
      endByte,
    ]),
    [
      ["script", null, null, [0, 0], [1, 2], 0, 7],
      ["command_list", null, 0, [0, 0], [1, 2], 0, 7],
      ["editing_command", null, 1, [0, 0], [0, 4], 0, 4],
      ["function", "function", 2, [0, 0], [0, 4], 0, 4],
      ["comment_function", null, 3, [0, 0], [0, 4], 0, 4],
      ["function_verb", "verb", 4, [0, 0], [0, 1], 0, 1],
      ["comment", "comment", 4, [0, 1], [0, 4], 1, 4],
      ["comment_text", null, 6, [0, 1], [0, 4], 1, 4],
      ["command_separator", null, 1, [0, 4], [1, 0], 4, 5],
      ["editing_command", null, 1, [1, 0], [1, 2], 5, 7],
      ["address_clause", "addresses", 9, [1, 0], [1, 2], 5, 7],
      ["address", "first", 10, [1, 0], [1, 1], 5, 6],
      ["line_number_address", null, 11, [1, 0], [1, 1], 5, 6],
      ["address_separator", "separator", 10, [1, 1], [1, 2], 6, 7],
      ["syntax_issue", "issue", 10, [1, 2], [1, 2], 7, 7],
      ["incomplete_syntax", null, 14, [1, 2], [1, 2], 7, 7],
      ["omitted_address", null, 15, [1, 2], [1, 2], 7, 7],
      ["syntax_issue", "issue", 9, [1, 2], [1, 2], 7, 7],
      ["incomplete_syntax", null, 17, [1, 2], [1, 2], 7, 7],
      ["missing_function", null, 18, [1, 2], [1, 2], 7, 7],
    ],
  );
  assert.deepEqual(issueSignatures(nodes), [
    {
      outcome: "incomplete_syntax",
      reason: "omitted_address",
      range: "[1, 2] - [1, 2]",
    },
    {
      outcome: "incomplete_syntax",
      reason: "missing_function",
      range: "[1, 2] - [1, 2]",
    },
  ]);
  const commands = relativeChildren(nodes, "command_list", "editing_command");
  assert.deepEqual(
    commands.map(({ start }) => start),
    [
      [0, 0],
      [1, 0],
    ],
  );
  assert.deepEqual(commands[1].nodes.at(-1), {
    kind: "missing_function",
    parent: 9,
    field: null,
    start: [0, 2],
    end: [0, 2],
    startByte: 2,
    endByte: 2,
  });
});

test("posix_sed: CST helpers reject truncated roots and malformed issue ownership", () => {
  assert.throws(() => parseCst("", cstSource), assert.AssertionError);
  assert.throws(
    () => parseCst(cstOutput, `${cstSource}p`),
    /root must reach the edited source end/,
  );
  for (const [name, before, after] of [
    ["wrong field", "issue: syntax_issue", "reason: syntax_issue"],
    [
      "outcome without an issue owner",
      "1:2 - 1:2             incomplete_syntax",
      "1:2 - 1:2           incomplete_syntax",
    ],
    [
      "reason without an outcome owner",
      "1:2 - 1:2               omitted_address",
      "1:2 - 1:2             omitted_address",
    ],
    [
      "outcome range differs",
      "1:2 - 1:2             incomplete_syntax",
      "1:1 - 1:2             incomplete_syntax",
    ],
    [
      "reason range differs",
      "1:2 - 1:2               omitted_address",
      "1:1 - 1:2               omitted_address",
    ],
  ]) {
    const nodes = parseCst(cstOutput.replace(before, after), cstSource);
    assert.throws(() => issueSignatures(nodes), assert.AssertionError, name);
  }
});

test("posix_sed: public CST comparison retains source children inside native recovery", () => {
  const nodes = parseCst(
    [
      "0:0 - 0:1   script",
      "0:0 - 0:1     command_list",
      "0:0 - 0:1       ERROR",
      "0:0 - 0:1         function: editing_command",
      "0:0 - 0:1           function: function",
      "0:0 - 0:1             print_function",
      "0:0 - 0:1               verb: function_verb `p`",
      "0:1 - 0:1       MISSING",
      "0:1 - 0:1         closing_brace",
    ].join("\n"),
    "p",
  );
  assert.deepEqual(
    publicNodes(nodes).map(({ kind, field, parent }) => [kind, field, parent]),
    [
      ["script", null, null],
      ["command_list", null, 0],
      ["editing_command", null, 1],
      ["function", "function", 2],
      ["print_function", null, 3],
      ["function_verb", "verb", 4],
    ],
  );
});

const issueOutcomeNames = new Set([
  "undefined_syntax",
  "unspecified_syntax",
  "implementation_defined_syntax",
  "invalid_syntax",
  "nonconforming_syntax",
  "incomplete_syntax",
]);

function namedNode(nodeTypes, type, path) {
  const matches = nodeTypes.filter((node) => node.named && node.type === type);
  if (matches.length !== 1) {
    throw new Error(`${path}: expected one named ${type} node`);
  }
  return matches[0];
}

function requiredSingleChildren(node, path) {
  const { children } = node;
  if (
    !children?.required ||
    children.multiple ||
    Object.keys(node.fields ?? {}).length !== 0
  ) {
    throw new Error(`${path}: expected one required child`);
  }
  if (
    children.types.length === 0 ||
    children.types.some((type) => !type.named)
  ) {
    throw new Error(`${path}: expected named child types`);
  }
  return children.types;
}

function checkSourceChildren(nodeTypes, grammar, displayPath) {
  const expectedChildren = [
    ["blanks_after_negation", "blank"],
    ["blanks_around_address_separator", "blank"],
  ];
  const bre = grammar.name === "posix_sed";
  const closer = "unmatched_subexpression_close";
  if (bre) {
    assert.deepEqual(namedNode(nodeTypes, closer, displayPath).children, {
      multiple: false,
      required: false,
      types: [{ type: "sed_character_escape", named: true }],
    });
  } else {
    namedNode(nodeTypes, "leading_duplication_symbol", displayPath);
  }
  const absent = bre ? "leading_duplication_symbol" : closer;
  assert.ok(
    !nodeTypes.some((node) => node.named && node.type === absent),
    `${displayPath}: unexpected ${absent}`,
  );
  for (const [reason, child] of expectedChildren) {
    const node = namedNode(nodeTypes, reason, displayPath);
    assert.deepEqual(
      requiredSingleChildren(node, `${displayPath}:${reason}`),
      [{ type: child, named: true }],
      `${displayPath}: ${reason} must own one ${child} source child`,
    );
  }
  assert.deepEqual(
    nodeTypes
      .filter(({ children }) =>
        children?.types.some(({ type }) => type === "escape_introducer"),
      )
      .map(({ type }) => type)
      .sort(),
    [
      "replacement_escape",
      "sed_character_escape",
      "text_escape",
      "translation_escape",
    ],
    `${displayPath}: only escape nodes own an escape introducer`,
  );
}

function checkBracketTerms(nodeTypes, displayPath) {
  const invalidName = namedNode(
    nodeTypes,
    "invalid_character_class_name",
    displayPath,
  );
  assert.deepEqual(invalidName.fields, {});
  assert.equal(invalidName.children, undefined);
  const invalidElement = namedNode(
    nodeTypes,
    "invalid_equivalence_class_element",
    displayPath,
  );
  assert.deepEqual(requiredSingleChildren(invalidElement, displayPath), [
    { type: "meta_character", named: true },
  ]);
  for (const obsolete of [
    "open_colon",
    "colon_close",
    "open_dot",
    "dot_close",
    "open_equal",
    "equal_close",
  ]) {
    assert.ok(
      !nodeTypes.some((node) => node.type === obsolete),
      `${displayPath}: ${obsolete} must not be public`,
    );
  }
  for (const { type, field, payloadTypes } of [
    { type: "character_class", field: "name", payloadTypes: ["class_name"] },
    {
      type: "collating_symbol",
      field: "element",
      payloadTypes: [
        "collating_element_multi",
        "collating_element_single",
        "meta_character",
      ],
    },
    {
      type: "equivalence_class",
      field: "element",
      payloadTypes: ["collating_element_multi", "collating_element_single"],
    },
  ]) {
    const node = namedNode(nodeTypes, type, displayPath);
    assert.deepEqual(
      Object.keys(node.fields).sort(),
      [field, "issue"].sort(),
      `${displayPath}: ${type} fields`,
    );
    assert.deepEqual(
      node.fields[field],
      {
        multiple: true,
        required: false,
        types: payloadTypes.map((payload) => ({ type: payload, named: true })),
      },
      `${displayPath}: ${type}.${field} payload`,
    );
  }
}

function checkPublicCst(grammar, generatedRoot) {
  const path = join(generatedRoot, grammar.path, "src", "node-types.json");
  const displayPath = relative(generatedRoot, path);
  const nodeTypes = JSON.parse(readFileSync(path, "utf8"));
  const syntaxIssue = namedNode(nodeTypes, "syntax_issue", displayPath);
  const outcomeTypes = requiredSingleChildren(
    syntaxIssue,
    `${displayPath}:syntax_issue`,
  );
  const actualOutcomes = new Set(outcomeTypes.map(({ type }) => type));
  const reasons = new Set();

  for (const { type } of outcomeTypes) {
    if (!issueOutcomeNames.has(type)) {
      throw new Error(
        `${displayPath}: unexpected syntax_issue outcome ${type}`,
      );
    }
    const outcome = namedNode(nodeTypes, type, displayPath);
    for (const reason of requiredSingleChildren(
      outcome,
      `${displayPath}:${type}`,
    )) {
      if (
        reason.type === "syntax_issue" ||
        issueOutcomeNames.has(reason.type)
      ) {
        throw new Error(`${displayPath}: invalid issue reason ${reason.type}`);
      }
      namedNode(nodeTypes, reason.type, displayPath);
      reasons.add(reason.type);
    }
  }

  for (const outcome of issueOutcomeNames) {
    const present = nodeTypes.some(
      (node) => node.named && node.type === outcome,
    );
    if (present !== actualOutcomes.has(outcome)) {
      throw new Error(`${displayPath}: ${outcome} bypasses syntax_issue`);
    }
  }

  for (const node of nodeTypes) {
    if (
      node.named &&
      !reasons.has(node.type) &&
      /(^_|(^|_)(recovery|control|marker|placeholder)($|_)|_token$)/.test(
        node.type,
      )
    ) {
      throw new Error(`${displayPath}: internal node ${node.type} is public`);
    }
    for (const reference of [
      node.children,
      ...Object.values(node.fields ?? {}),
    ]) {
      for (const child of reference?.types ?? []) {
        if (!child.named) {
          continue;
        }
        if (actualOutcomes.has(child.type) && node.type !== "syntax_issue") {
          throw new Error(
            `${displayPath}: ${node.type} owns ${child.type} outside syntax_issue`,
          );
        }
        if (reasons.has(child.type) && !actualOutcomes.has(node.type)) {
          throw new Error(
            `${displayPath}: ${node.type} owns reason ${child.type} outside an outcome`,
          );
        }
      }
    }
  }

  for (const type of [
    "address_separator",
    "delimiter",
    "closing_brace",
    "text_introducer",
    "collating_element_single",
    "collating_element_multi",
    "duplication_count",
    "escape_introducer",
    "escape_argument",
    "group_number",
    "ordinary_character",
    "quoted_character",
    "invalid_encoding",
    "class_name",
    "meta_character",
    "escaped_delimiter",
    "replacement_escaped_delimiter",
  ]) {
    const node = namedNode(nodeTypes, type, displayPath);
    assert.ok(
      node.children === undefined &&
        Object.keys(node.fields ?? {}).length === 0,
      `${displayPath}: ${type} must be a lexical leaf`,
    );
  }

  checkSourceChildren(nodeTypes, grammar, displayPath);
  checkBracketTerms(nodeTypes, displayPath);
  assert.deepEqual(
    nodeTypes
      .filter((node) => !node.named)
      .map((node) => node.type)
      .sort(),
    [
      "$",
      "*",
      ",",
      "-",
      ".",
      ":",
      "=",
      "[",
      "\\",
      "]",
      "^",
      ...(grammar.name === "posix_sed"
        ? ["\\(", "\\)", "\\+", "\\?", "\\{", "\\|", "\\}"]
        : ["(", ")", "+", "?", "{", "|", "}"]),
    ].sort(),
    `${displayPath}: POSIX regular expression punctuation`,
  );
}

for (const grammar of grammars) {
  test(`${grammar.name}: public nodes preserve issue ownership, source children and bracket fields`, () => {
    checkPublicCst(grammar, root);
  });
}

for (const grammar of grammars) {
  test(`${grammar.name}: CST reader retains Unicode line separators in ordinary and issue leaves`, () => {
    const cases = [
      {
        source: "/\u2028/p\n",
        kind: "ordinary_character",
        byte: 1,
        character: "\u2028",
      },
      {
        source: "/\u2029/p\n",
        kind: "ordinary_character",
        byte: 1,
        character: "\u2029",
      },
      {
        source:
          grammar.name === "posix_sed" ? "/a\\{\u2028/p\n" : "/a{\u2028/p\n",
        kind: "invalid_interval_character",
        byte: grammar.name === "posix_sed" ? 4 : 3,
        character: "\u2028",
      },
      {
        source:
          grammar.name === "posix_sed" ? "/a\\{\u2029/p\n" : "/a{\u2029/p\n",
        kind: "invalid_interval_character",
        byte: grammar.name === "posix_sed" ? 4 : 3,
        character: "\u2029",
      },
    ];
    for (const { source, kind, byte, character } of cases) {
      const fresh = parseSuccessfully(grammar.scope, source);
      const characterBytes = Buffer.byteLength(character);
      const range = `[0, ${byte}] - [0, ${byte + characterBytes}]`;
      assert.deepEqual(
        fresh.nodes.filter((node) => node.kind === kind).map(nodeRange),
        [range],
        JSON.stringify(source),
      );
      assert.deepEqual(
        issueSignatures(fresh.nodes),
        kind === "ordinary_character"
          ? []
          : [
              { outcome: "undefined_syntax", reason: kind, range },
              {
                outcome: "undefined_syntax",
                reason: "missing_interval_close",
                range: `[0, ${byte + characterBytes}] - [0, ${byte + characterBytes}]`,
              },
            ],
      );
      const incremental = parse(grammar.scope, source, [
        { byte, deleteBytes: characterBytes, insert: "" },
        { byte, deleteBytes: 0, insert: character },
      ]);
      assertIncrementalContract(fresh, incremental, JSON.stringify(source));
    }
  });
}
