const functionDefinitions = [
  { rule: "block_function", spelling: "{", form: "block" },
  {
    rule: "append_function",
    spelling: "a",
    form: "text",
    maxAddresses: 1,
    lineTerminated: true,
  },
  {
    rule: "branch_function",
    spelling: "b",
    form: "optionalLabel",
    labelTerminated: true,
  },
  {
    rule: "change_function",
    spelling: "c",
    form: "text",
    lineTerminated: true,
  },
  { rule: "delete_function", spelling: "d" },
  { rule: "delete_first_line_function", spelling: "D" },
  { rule: "get_function", spelling: "g" },
  { rule: "get_append_function", spelling: "G" },
  { rule: "hold_function", spelling: "h" },
  { rule: "hold_append_function", spelling: "H" },
  {
    rule: "insert_function",
    spelling: "i",
    form: "text",
    maxAddresses: 1,
    lineTerminated: true,
  },
  { rule: "list_function", spelling: "l" },
  { rule: "next_function", spelling: "n" },
  { rule: "next_append_function", spelling: "N" },
  { rule: "print_function", spelling: "p" },
  { rule: "print_first_line_function", spelling: "P" },
  { rule: "quit_function", spelling: "q", maxAddresses: 1 },
  {
    rule: "read_function",
    spelling: "r",
    form: "rfile",
    maxAddresses: 1,
    lineTerminated: true,
  },
  { rule: "substitute_function", spelling: "s", form: "substitute" },
  {
    rule: "_write_substitute_function",
    spelling: "s",
    form: "substitute",
    lineTerminated: true,
  },
  {
    rule: "test_function",
    spelling: "t",
    form: "optionalLabel",
    labelTerminated: true,
  },
  {
    rule: "write_function",
    spelling: "w",
    form: "wfile",
    lineTerminated: true,
  },
  { rule: "exchange_function", spelling: "x" },
  { rule: "translate_function", spelling: "y", form: "translate" },
  {
    rule: "label_function",
    spelling: ":",
    form: "requiredLabel",
    maxAddresses: 0,
    labelTerminated: true,
  },
  {
    rule: "line_number_function",
    spelling: "=",
    maxAddresses: 1,
  },
  {
    rule: "comment_function",
    spelling: "#",
    form: "comment",
    maxAddresses: 0,
    lineTerminated: true,
  },
];

const unknownFunctionCharacter = new RegExp(
  `[^ \\t0-9$\\/\\\\!;}\\n${functionDefinitions
    .map(({ spelling }) => spelling)
    .join("")}]`,
);

function defineIssueRules(definitions) {
  const rules = {};
  for (const { reason, id = reason, outcome, rule } of definitions) {
    rules[`_${id}_reason`] = rule;
    rules[`_${id}_outcome`] = ($) => alias($[`_${id}_reason`], $[reason]);
    rules[`_${id}_issue`] = ($) => alias($[`_${id}_outcome`], $[outcome]);
  }
  return rules;
}

function issueField($, id) {
  return field("issue", alias($[`_${id}_issue`], $.syntax_issue));
}

function issueFields($, ...ids) {
  return choice(...ids.map((id) => issueField($, id)));
}

function invalidCharacterIssue($, nulId) {
  return issueFields($, nulId, "invalid_encoding");
}

function controlEscapeIssue($) {
  return issueFields($, "invalid_control_escape", "incomplete_control_escape");
}

function missingAtEndOrBoundary($, reason) {
  return issueFields($, reason, `nonconforming_${reason}`);
}

function blankSeparatedFileOperand($, name, operand) {
  return seq(
    $._blanks,
    choice(operand, missingAtEndOrBoundary($, `missing_${name}`)),
  );
}

function fileOperandForms($, name, operand) {
  return [
    blankSeparatedFileOperand($, name, operand),
    seq(issueField($, "omitted_file_separator"), operand),
    missingAtEndOrBoundary($, `missing_${name}`),
  ];
}

function sourcePiece($, external, leaf) {
  return choice(
    alias(external, $[leaf]),
    invalidCharacterIssue($, "nul_character"),
  );
}

function lineOperand($, first, rest) {
  return prec.right(
    seq(
      sourcePiece($, first, "file_literal"),
      repeat(sourcePiece($, rest, "file_literal")),
    ),
  );
}

function operandAtoms($, literal, ...atoms) {
  return repeat1(
    choice(
      literal,
      $._escaped_invalid_character,
      invalidCharacterIssue($, "nul_character"),
      ...atoms,
    ),
  );
}

function missingCommandSeparator($, afterCommand = false) {
  return seq(
    ...(afterCommand ? [optional($._brace_leading_blanks)] : []),
    issueFields(
      $,
      "missing_command_separator",
      "incomplete_missing_command_separator",
    ),
  );
}

function functionVerb($, spelling) {
  return field("verb", alias(spelling, $.function_verb));
}

function substitutionFlagRules() {
  const flag = ($) =>
    choice(
      alias("g", $.global_flag),
      $.occurrence_flag,
      alias("i", $.case_insensitive_flag),
      alias("p", $.print_flag),
      issueField($, "invalid_substitution_flag"),
      issueField($, "invalid_encoding"),
    );
  return {
    _flags_plain: ($) => prec.right(repeat1(flag($))),
    _flags_write: ($) => prec.right(seq(repeat(flag($)), $.write_flag)),
    write_flag: ($) =>
      seq(
        field("verb", alias("w", $.substitution_flag)),
        choice(...fileOperandForms($, "wfile", field("wfile", $.wfile))),
      ),
  };
}

function delimiter($, name) {
  return alias($[`_${name}`], $.delimiter);
}

function missingOpeningDelimiter($) {
  return issueFields(
    $,
    "invalid_delimiter",
    "invalid_encoding",
    "missing_opening_delimiter",
    "nonconforming_missing_opening_delimiter",
  );
}

function unterminatedDelimiter($, construct) {
  return issueFields($, `incomplete_${construct}`, `unterminated_${construct}`);
}

function editingCommand($, kind) {
  return alias($[`_${kind}_editing_command`], $.editing_command);
}

function newlineSeparator($) {
  return alias("\n", $.command_separator);
}

function semicolonSeparator($) {
  return alias(";", $.command_separator);
}

function commandUnit($, block) {
  const beforeUnmatchedBrace = block
    ? []
    : [
        seq(
          optional($._brace_leading_blanks),
          issueField($, "missing_separator_before_unmatched_brace"),
        ),
      ];
  const separators = [
    semicolonSeparator($),
    newlineSeparator($),
    ...beforeUnmatchedBrace,
  ];
  return choice(
    seq($._separable_command_item, choice(...separators)),
    ...(block
      ? []
      : [
          seq(
            issueField($, "unmatched_closing_brace"),
            optional($._blanks),
            choice(
              ...separators,
              issueField($, "missing_separator_after_unmatched_brace"),
            ),
          ),
        ]),
    seq(
      editingCommand($, "line_terminated"),
      choice(newlineSeparator($), ...beforeUnmatchedBrace),
    ),
    editingCommand($, "recovered_line_terminated"),
    seq(
      editingCommand($, "label"),
      choice(
        seq(
          optional($._blanks),
          choice(semicolonSeparator($), newlineSeparator($)),
        ),
        $._label_command_end,
      ),
    ),
  );
}

function commandItem($, block) {
  return choice(
    $._separable_command_item,
    ...(block ? [] : [issueField($, "unmatched_closing_brace")]),
    editingCommand($, "line_terminated"),
  );
}

function commandList($, unit, finalItem) {
  return choice(
    seq(
      unit,
      repeat(seq(optional($._blanks), unit)),
      optional(seq(optional($._blanks), finalItem)),
    ),
    finalItem,
  );
}

function commandListRules() {
  return {
    script: ($) =>
      choice(
        seq(
          optional(alias($._script_command_list, $.command_list)),
          optional($._blanks),
        ),
        seq(
          $._blanks,
          alias($._command_list, $.command_list),
          optional($._blanks),
        ),
      ),

    _script_command_list: ($) =>
      choice($._initial_suppressing_comment_command_list, $._command_list),

    _initial_suppressing_comment_command_list: ($) =>
      seq(
        alias($._initial_suppressing_comment_command, $.editing_command),
        optional(
          seq(
            newlineSeparator($),
            optional(seq(optional($._blanks), $._command_list)),
          ),
        ),
      ),

    _initial_suppressing_comment_command: ($) =>
      field(
        "function",
        alias($._initial_suppressing_comment_function, $.function),
      ),

    _initial_suppressing_comment_function: ($) =>
      alias($._initial_suppressing_comment_function_body, $.comment_function),

    _initial_suppressing_comment_function_body: ($) =>
      seq(
        functionVerb($, "#"),
        field("comment", alias($._initial_suppressing_comment, $.comment)),
      ),

    _initial_suppressing_comment: ($) =>
      seq(
        field(
          "suppression",
          alias($._default_output_suppression, $.default_output_suppression),
        ),
        repeat(sourcePiece($, $._comment_text, "comment_text")),
      ),

    _command_list: ($) => commandList($, $._command_unit, $._command_item),

    _command_unit: ($) => commandUnit($, false),

    _command_item: ($) => commandItem($, false),

    _separable_command_item: ($) =>
      choice(
        $.empty_command,
        editingCommand($, "chainable"),
        seq(editingCommand($, "block"), optional($._block_trailing_blanks)),
        editingCommand($, "tailed_block"),
        editingCommand($, "recovered"),
      ),

    _block_commands: ($) =>
      choice(
        commandList(
          $,
          $._block_unit,
          seq($._block_item, missingCommandSeparator($, true)),
        ),
        missingCommandSeparator($),
      ),

    _block_unit: ($) => commandUnit($, true),

    _block_item: ($) => commandItem($, true),

    empty_command: ($) => $._empty_command_marker,

    _blanks: () => token(/[ \t]+/),
  };
}

function omittedAddress($) {
  return issueFields($, "omitted_address", "incomplete_omitted_address");
}

const regularExpressionNames = {
  bre: "basic_reg_exp",
  ere: "extended_reg_exp",
};

function addressRules(mode) {
  const expression = regularExpressionNames[mode];

  function addressChoice($) {
    return choice(
      $.line_number_address,
      $.last_line_address,
      $.context_address,
    );
  }

  function contextAddress($, opening) {
    return seq(
      field("opening", opening),
      optional(field("expression", $[expression])),
      choice(
        field("closing", delimiter($, "regex_address_end")),
        unterminatedDelimiter($, "regular_expression"),
      ),
    );
  }

  return {
    address_clause: ($) =>
      choice(
        $._single_address_clause,
        $._double_address_clause,
        $._max2_excess_address_clause,
      ),

    _single_address_clause: ($) => field("first", $.address),

    _double_address_clause: ($) =>
      choice(
        seq(
          field("first", $.address),
          $._address_separator,
          field("second", $.address),
        ),
        seq(
          issueField($, "omitted_first_address"),
          $._comma_address_separator,
          field("second", $.address),
        ),
        seq(
          choice(
            field("first", $.address),
            issueField($, "omitted_first_address"),
          ),
          $._comma_address_separator,
          omittedAddress($),
        ),
      ),

    _max2_excess_address_clause: ($) =>
      prec.dynamic(
        1,
        seq(
          $._double_address_clause,
          repeat1(issueField($, "excess_address_unit2")),
        ),
      ),

    _max1_address_clause: ($) =>
      choice($._single_address_clause, $._max1_excess_address_clause),

    _max1_excess_address_clause: ($) =>
      prec.dynamic(
        1,
        seq(
          choice(
            field("first", $.address),
            issueField($, "omitted_first_address_unit1"),
          ),
          repeat1(issueField($, "excess_address_unit1")),
        ),
      ),

    _max0_address_clause: ($) =>
      prec.dynamic(
        1,
        seq(
          choice(
            issueField($, "excess_address"),
            seq(
              issueField($, "omitted_first_address_unit0"),
              issueField($, "excess_address_unit0"),
            ),
          ),
          repeat(issueField($, "excess_address_unit0")),
        ),
      ),

    _address_separator: ($) =>
      choice(
        $._comma_address_separator,
        prec(
          -1,
          seq(issueField($, "missing_address_separator"), optional($._blanks)),
        ),
      ),

    _comma_address_separator: ($) =>
      seq(
        optional(issueField($, "blanks_around_address_separator")),
        field("separator", alias(",", $.address_separator)),
        optional(issueField($, "blanks_around_address_separator")),
      ),

    address: addressChoice,

    _max0_address: addressChoice,

    _max1_address: addressChoice,

    _max2_address: addressChoice,

    line_number_address: () => /[0-9]+/,

    last_line_address: () => "$",

    context_address: ($) =>
      choice(
        contextAddress($, delimiter($, "regex_address_start")),
        seq(
          field("escape", alias("\\", $.address_escape)),
          choice(
            contextAddress($, delimiter($, "escaped_regex_address_start")),
            missingOpeningDelimiter($),
          ),
        ),
      ),
  };
}

function delimitedFunction($, spelling, name, first, middleReason, rest) {
  return prec.right(
    seq(
      functionVerb($, spelling),
      choice(
        seq(
          field("opening", delimiter($, `${name}_start`)),
          optional(first),
          choice(
            seq(field("middle", delimiter($, `${name}_middle`)), ...rest),
            unterminatedDelimiter($, middleReason),
          ),
        ),
        missingOpeningDelimiter($),
      ),
    ),
  );
}

function operandRules(mode) {
  const expression = regularExpressionNames[mode];

  return {
    substitute_function: ($) =>
      delimitedFunction(
        $,
        "s",
        "substitute",
        field("expression", $[expression]),
        "regular_expression",
        [
          optional(field("replacement", $.replacement)),
          choice(
            seq(
              field("closing", delimiter($, "substitute_end")),
              optional(
                field("flags", alias($._flags_plain, $.substitution_flags)),
              ),
            ),
            unterminatedDelimiter($, "replacement"),
          ),
        ],
      ),

    _escaped_invalid_character: ($) =>
      seq(
        $._escaped_character_prefix,
        invalidCharacterIssue($, "escaped_nul_character"),
      ),

    replacement: ($) =>
      operandAtoms(
        $,
        $.replacement_literal,
        $.matched_text_reference,
        $.replacement_backreference,
        $.replacement_escaped_delimiter,
        $.replacement_escape,
        $.escaped_newline,
        $.replacement_case_conversion,
        controlEscapeIssue($),
        issueField($, "incomplete_replacement_escape"),
      ),

    replacement_literal: ($) => $._replacement_literal,

    matched_text_reference: ($) => $._replacement_match_reference,

    replacement_backreference: ($) =>
      reference($, $._replacement_backreference),

    replacement_escaped_delimiter: ($) => $._replacement_escaped_delimiter,

    replacement_escape: ($) =>
      escapeSpelling($, $._replacement_escape_sequence),
    replacement_case_conversion: ($) => $._replacement_case_conversion,

    escaped_newline: ($) => $._replacement_escaped_newline,

    _write_substitute_function: ($) =>
      seq(
        functionVerb($, "s"),
        field("opening", delimiter($, "substitute_start")),
        optional(field("expression", $[expression])),
        field("middle", delimiter($, "substitute_middle")),
        optional(field("replacement", $.replacement)),
        field("closing", delimiter($, "substitute_end")),
        field("flags", alias($._flags_write, $.substitution_flags)),
      ),

    ...substitutionFlagRules(),

    occurrence_flag: () => /[0-9]+/,

    translate_function: ($) =>
      delimitedFunction(
        $,
        "y",
        "translate",
        field("string1", $.translation_string),
        "translation",
        [
          optional(field("string2", $.translation_string)),
          choice(
            field("closing", delimiter($, "translate_end")),
            unterminatedDelimiter($, "translation"),
          ),
        ],
      ),

    translation_string: ($) =>
      operandAtoms(
        $,
        $.translation_literal,
        $.translation_escape,
        $.translation_escaped_delimiter,
        controlEscapeIssue($),
        issueField($, "incomplete_translation_escape"),
      ),

    translation_literal: ($) => $._translate_literal,

    translation_escape: ($) => escapeSpelling($, $._translate_escape),

    translation_escaped_delimiter: ($) => $._translate_escaped_delimiter,
  };
}

function functionRules() {
  const noArgumentDefinitions = functionDefinitions.filter(
    ({ form }) => form === undefined,
  );

  function fileOperand($) {
    return lineOperand($, $._file_argument, $._line_word);
  }

  const rules = {
    text: ($) =>
      seq(
        operandAtoms(
          $,
          $.text_literal,
          $.text_escape,
          $.text_escaped_newline,
          controlEscapeIssue($),
        ),
        $._text_tail,
      ),

    _text_tail: ($) =>
      seq(
        optional(issueField($, "missing_text")),
        choice($._text_line_end, $._text_eof),
      ),

    text_literal: ($) => $._text_literal,

    text_escape: ($) => escapeSpelling($, $._text_escape),

    text_escaped_newline: ($) => $._text_escaped_newline,

    text_introducer: ($) => $._text_command_start,

    rfile: fileOperand,

    wfile: fileOperand,

    label: ($) =>
      prec.right(repeat1(sourcePiece($, $._label_literal, "label_literal"))),

    comment: ($) =>
      prec.right(repeat1(sourcePiece($, $._comment_text, "comment_text"))),

    comment_function: ($) =>
      prec.right(
        seq(functionVerb($, "#"), optional(field("comment", $.comment))),
      ),

    closing_brace: () => token("}"),
  };

  function fileForm(form) {
    return ($) => [choice(...fileOperandForms($, form, field(form, $[form])))];
  }

  const formArguments = {
    block: ($) => [
      optional($._blanks),
      field("commands", alias($._block_commands, $.command_list)),
      optional($._brace_leading_blanks),
      choice(
        field("closing", $.closing_brace),
        issueField($, "missing_closing_brace"),
      ),
    ],
    text: ($) => [
      choice(
        seq(
          field("introducer", $.text_introducer),
          choice(field("text", $.text), $._text_tail),
        ),
        issueField($, "incomplete_text_introducer"),
        missingAtEndOrBoundary($, "missing_text_introducer"),
      ),
    ],
    optionalLabel: ($) => [
      optional(
        choice(
          seq(
            field(
              "separator",
              alias($._argument_separator, $.argument_separator),
            ),
            optional(field("label", $.label)),
          ),
          seq(
            issueField($, "omitted_label_separator"),
            field("label", $.label),
          ),
        ),
      ),
    ],
    requiredLabel: ($) => [
      optional($._blanks),
      choice(
        field("label", $.label),
        missingAtEndOrBoundary($, "missing_label"),
      ),
    ],
    rfile: fileForm("rfile"),
    wfile: fileForm("wfile"),
  };

  for (const { rule, spelling } of noArgumentDefinitions) {
    rules[rule] = ($) => functionVerb($, spelling);
  }

  for (const { form, rule, spelling } of functionDefinitions) {
    const argumentParts = formArguments[form];
    if (argumentParts === undefined) {
      continue;
    }
    rules[rule] = ($) => seq(functionVerb($, spelling), ...argumentParts($));
  }

  return rules;
}

function unknownFunction($, ...ids) {
  return seq(
    issueFields($, ...ids, "invalid_encoding"),
    optional($._command_tail),
  );
}

function editingCommandRules() {
  const addressClauses = {
    0: ($) => alias($._max0_address_clause, $.address_clause),
    1: ($) => alias($._max1_address_clause, $.address_clause),
    2: ($) => $.address_clause,
  };

  const wrappers = [];
  for (const [kind, isLineTerminated] of [
    ["chainable", false],
    ["block", false],
    ["label", false],
    ["line_terminated", true],
  ]) {
    for (const maximum of [0, 1, 2]) {
      const names = functionDefinitions
        .filter(
          ({
            lineTerminated = false,
            labelTerminated = false,
            maxAddresses = 2,
            form,
          }) =>
            (form === "block") === (kind === "block") &&
            labelTerminated === (kind === "label") &&
            lineTerminated === isLineTerminated &&
            maxAddresses === maximum,
        )
        .map(({ rule }) => rule);
      if (names.length > 0) {
        wrappers.push({
          kind,
          maximum,
          name: `_${kind}_${maximum}_address_function`,
          names,
        });
      }
    }
  }

  function addressesPrefix($, addresses) {
    return seq(field("addresses", addresses), optional($._blanks));
  }

  function addressedCommand($, addresses, body) {
    return seq(
      optional(addressesPrefix($, addresses)),
      optional(field("negation", $.negation)),
      body,
    );
  }

  function addressedForms($, kind) {
    return choice(
      ...wrappers
        .filter((wrapper) => wrapper.kind === kind)
        .map(({ maximum, name }) =>
          addressedCommand(
            $,
            addressClauses[maximum]($),
            field("function", alias($[name], $.function)),
          ),
        ),
    );
  }

  const rules = {
    _command_tail: ($) => {
      const text = issueFields(
        $,
        "unexpected_command_text",
        "incomplete_command_text",
      );
      return choice(
        seq(repeat1(issueField($, "invalid_encoding")), optional(text)),
        text,
      );
    },
    _chainable_editing_command: ($) =>
      seq(addressedForms($, "chainable"), optional($._command_tail)),

    _block_editing_command: ($) => addressedForms($, "block"),
    _label_editing_command: ($) => addressedForms($, "label"),

    _tailed_block_editing_command: ($) =>
      seq(addressedForms($, "block"), $._command_tail),

    _line_terminated_editing_command: ($) =>
      seq(addressedForms($, "line_terminated"), optional($._command_tail)),

    _recovered_line_terminated_editing_command: ($) =>
      seq(
        $._line_terminated_editing_command,
        issueField($, "forbidden_command_separator"),
      ),

    _recovered_editing_command: ($) =>
      seq(
        choice(
          seq(
            optional(addressesPrefix($, $.address_clause)),
            field("negation", $.negation),
            choice(
              unknownFunction(
                $,
                "unknown_function",
                "reserved_unknown_function",
              ),
              missingAtEndOrBoundary($, "missing_function"),
            ),
          ),
          seq(
            addressesPrefix($, $.address_clause),
            choice(
              unknownFunction($, "unknown_function"),
              missingAtEndOrBoundary($, "missing_function"),
            ),
          ),
          unknownFunction($, "unknown_function"),
        ),
      ),

    negation: ($) =>
      seq(
        field("operator", alias("!", $.negation_operator)),
        repeat(
          seq(
            optional(issueField($, "blanks_after_negation")),
            issueField($, "duplicate_negation"),
          ),
        ),
        optional(issueField($, "blanks_after_negation")),
      ),
  };

  for (const { name, names } of wrappers) {
    rules[name] = ($) =>
      choice(
        ...names.map((name) =>
          name === "_write_substitute_function"
            ? alias($[name], $.substitute_function)
            : $[name],
        ),
      );
  }

  return rules;
}

function sedRules(mode) {
  return {
    ...commandListRules(),
    ...addressRules(mode),
    ...operandRules(mode),
    ...functionRules(),
    ...editingCommandRules(),
  };
}

const nonportableRangeClasses = ["character_class", "equivalence_class"];

function escapedInvalidCharacter($) {
  return seq(
    $._escaped_character_prefix,
    invalidCharacterIssue($, "escaped_invalid_regular_expression_character"),
  );
}

function intervalSeparator($) {
  return seq(
    optional($._regex_numeric_start),
    regexSymbol($, "interval_separator", ","),
  );
}

function intervalHead($, opening) {
  const piece = (name) =>
    seq(
      optional($._regex_numeric_start),
      choice(
        field(name, regexSymbol($, "dup_count", $.duplication_count)),
        issueField($, "invalid_interval_character"),
        issueField($, "incomplete_interval_character"),
        controlEscapeIssue($),
        ...(opening === "{"
          ? [issueField($, "incomplete_regular_expression_escape")]
          : []),
        invalidCharacterIssue($, "invalid_regular_expression_character"),
        escapedInvalidCharacter($),
      ),
    );
  return seq(
    field("opening", regexSymbol($, "interval_open", opening)),
    choice(
      repeat1(piece("count")),
      issueField($, "missing_interval_minimum"),
      issueField($, "incomplete_interval_minimum"),
      seq(
        repeat(piece("minimum")),
        intervalSeparator($),
        repeat(
          choice(
            piece("maximum"),
            issueField($, "unexpected_interval_separator"),
          ),
        ),
      ),
    ),
  );
}

function intervalExpression($, closing) {
  return seq(
    $._interval_head,
    choice(intervalClose($, closing), $._marked_interval_close),
  );
}

function intervalClose($, closing) {
  return choice(
    field("closing", regexSymbol($, "interval_close", closing)),
    issueField($, "missing_interval_close"),
    issueField($, "incomplete_interval"),
    ...(closing === "\\}"
      ? [
          issueField($, "invalid_interval_close"),
          issueField($, "incomplete_interval_close"),
        ]
      : []),
  );
}

function compoundBracketExpression(
  $,
  openingExternal,
  marker,
  contentField,
  content,
  closingExternal,
  ...payloadIssues
) {
  const closingIssues = [
    issueField($, "missing_bracket_term_close"),
    issueField($, "incomplete_bracket_term"),
  ];
  const closing = seq(
    alias(closingExternal, marker),
    choice("]", ...closingIssues),
  );
  const payload = repeat1(
    choice(
      field(contentField, content),
      invalidCharacterIssue($, "invalid_regular_expression_character"),
      ...payloadIssues.map((reason) => issueField($, reason)),
    ),
  );
  return seq(
    alias(openingExternal, "["),
    marker,
    choice(
      payload,
      issueField($, "missing_bracket_term_payload"),
      issueField($, "incomplete_bracket_term_payload"),
    ),
    choice(closing, ...closingIssues),
  );
}

function bracketListBody($, list) {
  return choice(
    list,
    issueField($, "missing_bracket_list"),
    issueField($, "incomplete_missing_bracket_list"),
  );
}

function subexpression($, opening, body, closing) {
  return seq(
    field("opening", regexSymbol($, "group_open", opening)),
    optional(field("body", body)),
    closing === ")"
      ? choice(groupClose($, closing), $._marked_group_close)
      : groupClose($, closing),
  );
}

function groupClose($, closing) {
  return choice(
    field("closing", regexSymbol($, "group_close", closing)),
    issueField($, "unclosed_subexpression"),
    issueField($, "incomplete_unclosed_subexpression"),
  );
}

function bracketExpression($, ambiguous) {
  return seq(
    $._bracket_body,
    ...(ambiguous ? [$._ambiguous_bracket_expression_marker] : []),
    choice(
      field("closing", alias($._regex_bracket_close, "]")),
      issueField($, "unclosed_bracket_expression"),
      issueField($, "incomplete_unclosed_bracket_expression"),
    ),
  );
}

function rangeOperator($) {
  return field("operator", alias($._regex_bracket_hyphen, "-"));
}

function nonportableRangeRules() {
  const rules = {};
  for (const kind of nonportableRangeClasses) {
    rules[`_${kind}_start_range`] = ($) =>
      seq(issueField($, `${kind}_range_start`), rangeOperator($));
  }
  for (const kind of nonportableRangeClasses) {
    rules[`_${kind}_end_range`] = ($) => issueField($, `${kind}_range_end`);
  }
  return rules;
}

function bracketRules() {
  return {
    _bracket_body: ($) =>
      seq(
        field("opening", regexSymbol($, "bracket_open", "[")),
        bracketListBody($, choice($.matching_list, $.nonmatching_list)),
      ),
    bracket_expression: ($) => bracketExpression($, false),

    _ambiguous_bracket_expression: ($) => bracketExpression($, true),

    matching_list: ($) => $.bracket_list,

    nonmatching_list: ($) =>
      seq(
        alias($._regex_bracket_negation, "^"),
        bracketListBody($, $.bracket_list),
      ),

    bracket_list: ($) =>
      seq(
        $.follow_list,
        optional(alias($._regex_bracket_trailing_hyphen, "-")),
      ),

    follow_list: ($) => repeat1($.expression_term),

    expression_term: ($) =>
      choice(
        $.single_expression,
        $.range_expression,
        issueField($, "shared_range_endpoint"),
      ),

    single_expression: ($) =>
      choice($.end_range, $.character_class, $.equivalence_class),

    range_expression: ($) =>
      seq(
        choice(
          $.start_range,
          ...nonportableRangeClasses.map((kind) =>
            alias($[`_${kind}_start_range`], $.start_range),
          ),
        ),
        optional(alias($._continued_start_range, $.start_range)),
        field(
          "end",
          choice(
            $.end_range,
            ...nonportableRangeClasses.map((kind) =>
              alias($[`_${kind}_end_range`], $.end_range),
            ),
            alias($._regex_bracket_range_end_hyphen, "-"),
          ),
        ),
      ),

    ...nonportableRangeRules(),

    start_range: ($) => seq(field("start", $.end_range), rangeOperator($)),

    _continued_start_range: ($) =>
      seq(
        field("start", alias($._hyphen_endpoint, $.end_range)),
        rangeOperator($),
      ),

    _hyphen_endpoint: ($) =>
      alias($._regex_bracket_range_end_hyphen, $.collating_element_single),

    end_range: ($) =>
      choice(
        alias($._regex_bracket_literal, $.collating_element_single),
        $.collating_symbol,
        invalidCharacterIssue($, "invalid_regular_expression_character"),
      ),

    collating_symbol: ($) =>
      compoundBracketExpression(
        $,
        $._regex_open_dot,
        ".",
        "element",
        choice(
          alias($._regex_coll_elem_single, $.collating_element_single),
          alias($._regex_coll_elem_multi, $.collating_element_multi),
          alias($._regex_meta_char, $.meta_character),
        ),
        $._regex_dot_close,
      ),

    equivalence_class: ($) =>
      compoundBracketExpression(
        $,
        $._regex_open_equal,
        "=",
        "element",
        choice(
          alias($._regex_coll_elem_single, $.collating_element_single),
          alias($._regex_coll_elem_multi, $.collating_element_multi),
        ),
        $._regex_equal_close,
        "equivalence_class_meta_character",
        "incomplete_equivalence_class_meta_character",
      ),

    character_class: ($) =>
      compoundBracketExpression(
        $,
        $._regex_open_colon,
        ":",
        "name",
        alias($._regex_class_name, $.class_name),
        $._regex_colon_close,
        "invalid_character_class_name",
      ),
  };
}

function escapeSpelling($, start) {
  return choice(
    start,
    seq(
      alias(start, $.escape_introducer),
      repeat1(field("argument", alias($._escape_argument, $.escape_argument))),
    ),
  );
}

function reference($, start) {
  return seq(
    alias(start, "\\"),
    field("group", alias($._escape_argument, $.group_number)),
  );
}

function encodedRegexRules(mode) {
  const tokens = [
    ...regexSymbolTokens(mode).filter((name) =>
      name.startsWith("regex_encoded_"),
    ),
    "regex_encoded_backreference",
    "regex_invalid_encoded_interval",
    "regex_incomplete_encoded_interval",
    ...(mode === "bre"
      ? ["regex_invalid_interval_syntax", "regex_incomplete_interval_syntax"]
      : []),
  ];
  return Object.fromEntries(
    tokens.map((name) => [
      `_${name}_spelling`,
      ($) => escapeSpelling($, $[`_${name}`]),
    ]),
  );
}

function regexSymbol($, name, plain) {
  const isSpelling = typeof plain === "string";
  return choice(
    isSpelling ? alias($[`_regex_${name}`], plain) : plain,
    ...(isSpelling && plain.startsWith("\\")
      ? []
      : [alias($[`_regex_escaped_${name}`], $.escaped_delimiter)]),
    alias($[`_regex_encoded_${name}_spelling`], $.sed_character_escape),
  );
}

function regularExpressionEscape($) {
  return choice(
    $.quoted_character,
    $.sed_character_escape,
    escapedInvalidCharacter($),
    $.escaped_delimiter,
    controlEscapeIssue($),
    issueField($, "incomplete_regular_expression_escape"),
    issueField($, "trailing_regular_expression_backslash"),
    issueField($, "forbidden_regular_expression_newline"),
  );
}

function oneCharOrCollElem($, ...additional) {
  return choice(
    invalidCharacterIssue($, "invalid_regular_expression_character"),
    $.ordinary_character,
    regularExpressionEscape($),
    $.sed_newline_escape,
    $.sed_character_class,
    $.sed_boundary_assertion,
    regexSymbol($, "period", "."),
    $.bracket_expression,
    issueField($, "ambiguous_bracket_expression"),
    ...additional,
  );
}

function commonRegularExpressionRules() {
  return {
    duplication_count: ($) => $._regex_dup_count,

    ordinary_character: ($) => $._regex_literal,

    quoted_character: ($) => $._regex_quoted_escape,

    escaped_delimiter: ($) => $._regex_escaped_delimiter,

    sed_newline_escape: ($) => $._regex_newline_escape,

    _escaped_character_prefix: ($) => escapeSpelling($, $._escape_prefix),
    sed_character_escape: ($) => escapeSpelling($, $._regex_character_escape),
    sed_character_class: ($) => escapeSpelling($, $._regex_character_class),
    sed_boundary_assertion: ($) =>
      escapeSpelling($, $._regex_boundary_assertion),
    backreference: ($) =>
      choice(
        reference($, $._regex_backreference),
        seq(
          alias(
            $._regex_encoded_backreference_spelling,
            $.sed_character_escape,
          ),
          field(
            "group",
            choice(
              alias($._reference_number, $.group_number),
              alias(
                $._encoded_reference_number_spelling,
                $.sed_character_escape,
              ),
            ),
          ),
        ),
      ),
    _encoded_reference_number_spelling: ($) =>
      escapeSpelling($, $._encoded_reference_number),

    ...bracketRules(),
  };
}

function alternation(branch, alternative) {
  return choice(branch, seq(optional(branch), repeat1(alternative)));
}

function breRules() {
  return {
    ...commonRegularExpressionRules(),
    basic_reg_exp: ($) =>
      alternation(
        $.bre_branch,
        seq(
          regexSymbol($, "alternation_operator", "\\|"),
          optional($.bre_branch),
        ),
      ),

    bre_branch: ($) => repeat1($.bre_expression),

    bre_expression: ($) =>
      prec.right(
        choice(
          seq(
            regexSymbol($, "beginning_anchor", "^"),
            optional($.simple_bre),
            optional(regexSymbol($, "end_anchor", "$")),
          ),
          seq($.simple_bre, optional(regexSymbol($, "end_anchor", "$"))),
          regexSymbol($, "end_anchor", "$"),
        ),
      ),

    simple_bre: ($) =>
      seq(
        field("operand", $.nondupl_bre),
        repeat(field("quantifier", $.bre_dupl_symbol)),
      ),

    nondupl_bre: ($) =>
      choice(
        $.one_char_or_coll_elem_bre,
        subexpression($, "\\(", $.basic_reg_exp, "\\)"),
        $.backreference,
        issueField($, "unmatched_subexpression_close"),
      ),

    one_char_or_coll_elem_bre: ($) =>
      oneCharOrCollElem(
        $,
        issueFields($, "invalid_interval_syntax", "incomplete_interval_syntax"),
        issueField($, "bre_subexpression_right_anchor"),
        issueField($, "bre_subexpression_left_anchor"),
      ),

    bre_dupl_symbol: ($) =>
      choice(
        field(
          "operator",
          choice(
            regexSymbol($, "zero_or_more", "*"),
            regexSymbol($, "one_or_more", "\\+"),
            regexSymbol($, "zero_or_one", "\\?"),
          ),
        ),
        intervalExpression($, "\\}"),
      ),

    _interval_head: ($) => intervalHead($, "\\{"),
    _marked_interval_close: ($) =>
      seq($._regex_numeric_start, intervalClose($, "\\}")),
  };
}

function ereRules() {
  return {
    ...commonRegularExpressionRules(),
    extended_reg_exp: ($) => alternation($.ere_branch, $._ere_alternative),

    _ere_alternative: ($) =>
      seq(
        optional($._regex_numeric_start),
        regexSymbol($, "alternation_operator", "|"),
        optional($.ere_branch),
      ),

    _marked_group_close: ($) => seq($._regex_numeric_start, groupClose($, ")")),

    ere_branch: ($) => repeat1($.ere_expression),

    ere_expression: ($) =>
      prec.left(
        1,
        seq(
          optional($._regex_numeric_start),
          choice(
            field("operand", $.one_char_or_coll_elem_ere),
            regexSymbol($, "beginning_anchor", "^"),
            regexSymbol($, "end_anchor", "$"),
            subexpression($, "(", $.extended_reg_exp, ")"),
            issueField($, "leading_duplication_symbol"),
          ),
          repeat(field("quantifier", $.ere_dupl_symbol)),
        ),
      ),

    one_char_or_coll_elem_ere: ($) => oneCharOrCollElem($, $.backreference),

    ere_dupl_symbol: ($) =>
      seq(
        choice(
          field(
            "operator",
            choice(
              regexSymbol($, "zero_or_more", "*"),
              regexSymbol($, "one_or_more", "+"),
              regexSymbol($, "zero_or_one", "?"),
            ),
          ),
          intervalExpression($, "}"),
        ),
        optional(
          field(
            "modifier",
            regexSymbol($, "repetition_modifier", $.repetition_modifier),
          ),
        ),
      ),

    _interval_head: ($) => intervalHead($, "{"),
    _marked_interval_close: ($) =>
      seq($._regex_numeric_start, intervalClose($, "}")),

    repetition_modifier: ($) => $._regex_repetition_modifier,
  };
}

const missingCommandDefinitions = [
  { reason: "missing_function", atBoundary: true },
  { reason: "missing_label", atBoundary: true },
  { reason: "missing_rfile", atBoundary: true },
  { reason: "missing_wfile", atBoundary: true },
  { reason: "missing_text_introducer", atBoundary: true },
  {
    reason: "incomplete_text_introducer",
    rule: ($) => $._text_incomplete_introducer,
  },
  { reason: "missing_text" },
  { reason: "missing_closing_brace" },
  { reason: "missing_opening_delimiter", atBoundary: true },
];

const boundaryMissingReasons = missingCommandDefinitions
  .filter(({ atBoundary }) => atBoundary)
  .map(({ reason }) => reason);

function missingMarkerNames() {
  return [
    "omitted_address",
    "incomplete_omitted_address",
    "omitted_first_address",
    "missing_function",
    "missing_label",
    "missing_rfile",
    "missing_wfile",
    "omitted_file_separator",
    "omitted_label_separator",
    "missing_text_introducer",
    "missing_text",
    "missing_command_separator",
    "missing_address_separator",
    "missing_closing_brace",
    "missing_opening_delimiter",
    "missing_separator_before_unmatched_brace",
    "missing_separator_after_unmatched_brace",
    ...boundaryMissingReasons.map((reason) => `nonconforming_${reason}`),
    "incomplete_bracket_list",
    "incomplete_bracket_expression",
    "incomplete_command_separator",
  ];
}

function issueDefinitions(mode) {
  function missing(reason) {
    return ($) => $[`_${reason}_marker`];
  }

  return [
    {
      reason: "invalid_control_escape",
      outcome: "invalid_syntax",
      rule: ($) => escapeSpelling($, $._invalid_control_escape),
    },
    {
      id: "incomplete_control_escape",
      reason: "invalid_control_escape",
      outcome: "incomplete_syntax",
      rule: ($) => escapeSpelling($, $._incomplete_control_escape),
    },
    {
      reason: "missing_bracket_term_close",
      outcome: "undefined_syntax",
      rule: ($) => $._regex_missing_bracket_term_close,
    },
    {
      reason: "invalid_character_class_name",
      outcome: "undefined_syntax",
      rule: ($) => $._regex_invalid_class_name,
    },
    {
      id: "equivalence_class_meta_character",
      reason: "invalid_equivalence_class_element",
      outcome: "undefined_syntax",
      rule: ($) => alias($._regex_meta_char, $.meta_character),
    },
    {
      id: "incomplete_equivalence_class_meta_character",
      reason: "invalid_equivalence_class_element",
      outcome: "incomplete_syntax",
      rule: ($) => alias($._regex_incomplete_meta_char, $.meta_character),
    },
    {
      reason: "missing_bracket_term_payload",
      outcome: "undefined_syntax",
      rule: ($) => $._regex_missing_bracket_term_payload,
    },
    {
      id: "incomplete_bracket_term_payload",
      reason: "missing_bracket_term_payload",
      outcome: "incomplete_syntax",
      rule: ($) => $._regex_incomplete_bracket_term_payload,
    },
    {
      reason: "nul_character",
      outcome: "nonconforming_syntax",
      rule: ($) => $._nul_character,
    },
    {
      reason: "invalid_regular_expression_character",
      outcome: "invalid_syntax",
      rule: ($) => $._nul_character,
    },
    {
      id: "escaped_nul_character",
      reason: "nul_character",
      outcome: "nonconforming_syntax",
      rule: ($) => $._single_nul_character,
    },
    {
      id: "escaped_invalid_regular_expression_character",
      reason: "invalid_regular_expression_character",
      outcome: "invalid_syntax",
      rule: ($) => $._single_nul_character,
    },
    {
      reason: "invalid_encoding",
      outcome: "invalid_syntax",
      rule: ($) => $._invalid_character,
    },
    {
      reason: "character_class_range_start",
      outcome: "undefined_syntax",
      rule: ($) => $.character_class,
    },
    {
      reason: "character_class_range_end",
      outcome: "undefined_syntax",
      rule: ($) => seq($._nonportable_range_end_marker, $.character_class),
    },
    {
      reason: "shared_range_endpoint",
      outcome: "undefined_syntax",
      rule: ($) => alias($._regex_shared_range_endpoint, "-"),
    },
    {
      reason: "omitted_address",
      outcome: "undefined_syntax",
      rule: missing("omitted_address"),
    },
    {
      id: "incomplete_omitted_address",
      reason: "omitted_address",
      outcome: "incomplete_syntax",
      rule: missing("incomplete_omitted_address"),
    },
    {
      id: "omitted_first_address",
      reason: "omitted_address",
      outcome: "undefined_syntax",
      rule: missing("omitted_first_address"),
    },
    ...[0, 1].map((maximum) => ({
      id: `omitted_first_address_unit${maximum}`,
      reason: "omitted_address",
      outcome: "undefined_syntax",
      rule: missing("omitted_first_address"),
    })),

    {
      reason: "unclosed_subexpression",
      outcome: "undefined_syntax",
      rule: ($) => $._regex_unclosed_group,
    },
    ...(mode === "bre"
      ? [
          {
            reason: "unmatched_subexpression_close",
            outcome: "undefined_syntax",
            rule: ($) => escapeSpelling($, $._regex_unmatched_group_close),
          },
        ]
      : []),
    {
      reason: "invalid_interval_character",
      outcome: "undefined_syntax",
      rule: ($) =>
        choice(
          $._regex_invalid_interval,
          alias(
            $._regex_invalid_encoded_interval_spelling,
            $.sed_character_escape,
          ),
        ),
    },
    {
      id: "incomplete_interval_character",
      reason: "invalid_interval_character",
      outcome: "incomplete_syntax",
      rule: ($) =>
        alias(
          $._regex_incomplete_encoded_interval_spelling,
          $.sed_character_escape,
        ),
    },
    {
      reason: "unexpected_interval_separator",
      outcome: "undefined_syntax",
      rule: intervalSeparator,
    },
    {
      reason: "missing_interval_minimum",
      outcome: "undefined_syntax",
      rule: ($) => $._regex_missing_interval_minimum,
    },
    {
      id: "incomplete_interval_minimum",
      reason: "missing_interval_minimum",
      outcome: "incomplete_syntax",
      rule: ($) => $._regex_incomplete_interval_minimum,
    },
    {
      reason: "missing_interval_close",
      outcome: "undefined_syntax",
      rule: ($) => $._regex_missing_interval_close,
    },
    ...(mode === "bre"
      ? [
          {
            reason: "invalid_interval_syntax",
            outcome: "undefined_syntax",
            rule: ($) =>
              alias(
                $._regex_invalid_interval_syntax_spelling,
                $.sed_character_escape,
              ),
          },
          {
            id: "incomplete_interval_syntax",
            reason: "invalid_interval_syntax",
            outcome: "incomplete_syntax",
            rule: ($) =>
              alias(
                $._regex_incomplete_interval_syntax_spelling,
                $.sed_character_escape,
              ),
          },
          {
            reason: "invalid_interval_close",
            outcome: "undefined_syntax",
            rule: ($) => escapeSpelling($, $._regex_invalid_interval_close),
          },
          {
            id: "incomplete_interval_close",
            reason: "invalid_interval_close",
            outcome: "incomplete_syntax",
            rule: ($) => escapeSpelling($, $._regex_incomplete_interval_close),
          },
        ]
      : [
          {
            reason: "leading_duplication_symbol",
            outcome: "undefined_syntax",
            rule: ($) =>
              seq(
                $._regex_leading_duplication_marker,
                field("operator", $.ere_dupl_symbol),
              ),
          },
        ]),

    {
      reason: "missing_bracket_list",
      outcome: "undefined_syntax",
      rule: ($) => $._missing_bracket_list_marker,
    },
    {
      reason: "unclosed_bracket_expression",
      outcome: "undefined_syntax",
      rule: ($) => $._unclosed_bracket_expression_marker,
    },

    {
      reason: "equivalence_class_range_start",
      outcome: "unspecified_syntax",
      rule: ($) => $.equivalence_class,
    },
    {
      reason: "equivalence_class_range_end",
      outcome: "unspecified_syntax",
      rule: ($) => seq($._nonportable_range_end_marker, $.equivalence_class),
    },
    {
      reason: "ambiguous_bracket_expression",
      outcome: "unspecified_syntax",
      rule: ($) => alias($._ambiguous_bracket_expression, $.bracket_expression),
    },
    {
      reason: "blanks_after_negation",
      outcome: "nonconforming_syntax",
      rule: ($) => alias(token.immediate(/[ \t]+/), $.blank),
    },

    ...(mode === "bre"
      ? [
          {
            reason: "bre_subexpression_left_anchor",
            outcome: "nonconforming_syntax",
            rule: ($) =>
              regexSymbol(
                $,
                "bre_subexpression_caret",
                $._regex_bre_subexpression_caret,
              ),
          },
          {
            reason: "bre_subexpression_right_anchor",
            outcome: "nonconforming_syntax",
            rule: ($) =>
              regexSymbol(
                $,
                "bre_subexpression_dollar",
                $._regex_bre_subexpression_dollar,
              ),
          },
        ]
      : []),
    ...["omitted_file_separator", "omitted_label_separator"].map((reason) => ({
      reason,
      outcome: "nonconforming_syntax",
      rule: missing(reason),
    })),
    {
      reason: "excess_address",
      outcome: "nonconforming_syntax",
      rule: ($) => field("address", alias($._max0_address, $.address)),
    },
    ...[0, 1, 2].map((maximum) => ({
      id: `excess_address_unit${maximum}`,
      reason: "excess_address",
      outcome: "nonconforming_syntax",
      rule: ($) =>
        choice(
          seq(
            $._address_separator,
            field("address", alias($[`_max${maximum}_address`], $.address)),
          ),
          seq($._comma_address_separator, omittedAddress($)),
        ),
    })),
    {
      reason: "unknown_function",
      outcome: "nonconforming_syntax",
      rule: ($) =>
        choice(
          token(prec(-2, unknownFunctionCharacter)),
          $._single_nul_character,
        ),
    },
    {
      id: "reserved_unknown_function",
      reason: "unknown_function",
      outcome: "nonconforming_syntax",
      rule: ($) => $._reserved_unknown_function_token,
    },
    {
      reason: "unexpected_command_text",
      outcome: "nonconforming_syntax",
      rule: ($) =>
        seq(
          choice($._unexpected_command_text, issueField($, "nul_character")),
          repeat(
            choice(
              $._unexpected_command_text,
              invalidCharacterIssue($, "nul_character"),
            ),
          ),
        ),
    },
    {
      reason: "forbidden_command_separator",
      outcome: "nonconforming_syntax",
      rule: ($) => alias(token.immediate(";"), $.command_separator),
    },
    {
      id: "incomplete_command_text",
      reason: "unexpected_command_text",
      outcome: "incomplete_syntax",
      rule: ($) => $._incomplete_command_text,
    },
    {
      reason: "blanks_around_address_separator",
      outcome: "nonconforming_syntax",
      rule: ($) => alias($._blanks_around_address_separator, $.blank),
    },
    {
      reason: "missing_address_separator",
      outcome: "nonconforming_syntax",
      rule: missing("missing_address_separator"),
    },
    {
      reason: "duplicate_negation",
      outcome: "nonconforming_syntax",
      rule: ($) => field("operator", alias("!", $.negation_operator)),
    },
    {
      reason: "unmatched_closing_brace",
      outcome: "nonconforming_syntax",
      rule: ($) => $.closing_brace,
    },
    {
      reason: "missing_command_separator",
      outcome: "nonconforming_syntax",
      rule: missing("missing_command_separator"),
    },
    {
      id: "missing_separator_before_unmatched_brace",
      reason: "missing_command_separator",
      outcome: "nonconforming_syntax",
      rule: missing("missing_separator_before_unmatched_brace"),
    },
    {
      id: "missing_separator_after_unmatched_brace",
      reason: "missing_command_separator",
      outcome: "nonconforming_syntax",
      rule: missing("missing_separator_after_unmatched_brace"),
    },

    {
      reason: "invalid_substitution_flag",
      outcome: "nonconforming_syntax",
      rule: ($) => $._invalid_substitution_flag,
    },
    {
      reason: "invalid_delimiter",
      outcome: "nonconforming_syntax",
      rule: ($) => choice(token(/\\/), $._single_nul_character),
    },
    {
      reason: "unterminated_regular_expression",
      outcome: "nonconforming_syntax",
      rule: ($) =>
        choice(
          $._regex_line_unterminated_address,
          $._regex_line_unterminated_substitute,
        ),
    },
    {
      reason: "trailing_regular_expression_backslash",
      outcome: "undefined_syntax",
      rule: ($) => escapeSpelling($, $._regex_trailing_backslash),
    },
    {
      reason: "forbidden_regular_expression_newline",
      outcome: "nonconforming_syntax",
      rule: ($) => escapeSpelling($, $._regex_forbidden_newline_escape),
    },
    {
      reason: "unterminated_replacement",
      outcome: "nonconforming_syntax",
      rule: ($) => $._replacement_line_unterminated,
    },
    {
      reason: "unterminated_translation",
      outcome: "nonconforming_syntax",
      rule: ($) =>
        choice(
          $._translate_line_unterminated_source,
          $._translate_line_unterminated_destination,
        ),
    },
    ...boundaryMissingReasons.map((reason) => ({
      id: `nonconforming_${reason}`,
      reason,
      outcome: "nonconforming_syntax",
      rule: missing(`nonconforming_${reason}`),
    })),
    ...missingCommandDefinitions.map(({ reason, rule }) => ({
      reason,
      outcome: "incomplete_syntax",
      rule: rule ?? missing(reason),
    })),
    {
      id: "incomplete_unclosed_subexpression",
      reason: "unclosed_subexpression",
      outcome: "incomplete_syntax",
      rule: ($) => $._regex_incomplete_group,
    },
    {
      id: "incomplete_bracket_term",
      reason: "missing_bracket_term_close",
      outcome: "incomplete_syntax",
      rule: ($) => $._regex_incomplete_bracket_term,
    },
    {
      id: "incomplete_missing_bracket_list",
      reason: "missing_bracket_list",
      outcome: "incomplete_syntax",
      rule: ($) => $._incomplete_bracket_list_marker,
    },
    {
      id: "incomplete_unclosed_bracket_expression",
      reason: "unclosed_bracket_expression",
      outcome: "incomplete_syntax",
      rule: ($) => $._incomplete_bracket_expression_marker,
    },
    {
      id: "incomplete_interval",
      reason: "missing_interval_close",
      outcome: "incomplete_syntax",
      rule: ($) => $._regex_incomplete_interval,
    },
    {
      id: "incomplete_missing_command_separator",
      reason: "missing_command_separator",
      outcome: "incomplete_syntax",
      rule: ($) => $._incomplete_command_separator_marker,
    },
    {
      id: "incomplete_regular_expression",
      reason: "unterminated_regular_expression",
      outcome: "incomplete_syntax",
      rule: ($) =>
        choice($._regex_unterminated_address, $._regex_unterminated_substitute),
    },
    {
      reason: "incomplete_regular_expression_escape",
      outcome: "incomplete_syntax",
      rule: ($) => escapeSpelling($, $._regex_incomplete_escape),
    },
    {
      id: "incomplete_replacement",
      reason: "unterminated_replacement",
      outcome: "incomplete_syntax",
      rule: ($) => $._replacement_unterminated,
    },
    {
      reason: "incomplete_replacement_escape",
      outcome: "incomplete_syntax",
      rule: ($) => $._replacement_incomplete_escape,
    },
    {
      id: "incomplete_translation",
      reason: "unterminated_translation",
      outcome: "incomplete_syntax",
      rule: ($) =>
        choice(
          $._translate_unterminated_source,
          $._translate_unterminated_destination,
        ),
    },
    {
      reason: "incomplete_translation_escape",
      outcome: "incomplete_syntax",
      rule: ($) => $._translate_incomplete_escape,
    },
  ];
}

function regexSymbolTokens(mode) {
  const operators = [
    "one_or_more",
    "zero_or_one",
    "alternation_operator",
    "group_open",
    "group_close",
    "interval_open",
    "interval_close",
  ];
  const characters = [
    "beginning_anchor",
    "end_anchor",
    "period",
    "zero_or_more",
    "bracket_open",
    "dup_count",
    "interval_separator",
    ...(mode === "bre"
      ? ["bre_subexpression_caret", "bre_subexpression_dollar"]
      : ["repetition_modifier"]),
  ];
  return [
    ...[...characters, ...operators].flatMap((name) => [
      `regex_${name}`,
      `regex_encoded_${name}`,
    ]),
    ...(mode === "bre" ? characters : [...characters, ...operators]).map(
      (name) => `regex_escaped_${name}`,
    ),
  ];
}

export function externalTokens(mode) {
  return [
    "regex_address_start",
    "escaped_regex_address_start",
    "regex_address_end",
    "substitute_start",
    "substitute_middle",
    "substitute_end",
    "translate_start",
    "translate_middle",
    "translate_end",
    ...regexSymbolTokens(mode),
    "regex_literal",
    "regex_escaped_delimiter",
    "regex_character_escape",
    "regex_quoted_escape",
    "regex_newline_escape",
    "regex_character_class",
    "regex_boundary_assertion",
    "regex_backreference",
    "escape_argument",
    "reference_number",
    "encoded_reference_number",
    "regex_encoded_backreference",
    "regex_incomplete_escape",
    "regex_trailing_backslash",
    "regex_forbidden_newline_escape",
    "escape_prefix",
    "invalid_control_escape",
    "incomplete_control_escape",
    "invalid_character",
    "nul_character",
    "single_nul_character",
    "regex_unclosed_group",
    "regex_incomplete_group",
    "regex_invalid_interval",
    "regex_numeric_start",
    "regex_invalid_encoded_interval",
    "regex_incomplete_encoded_interval",
    "regex_missing_interval_minimum",
    "regex_incomplete_interval_minimum",
    "regex_missing_interval_close",
    "regex_incomplete_interval",
    ...(mode === "bre"
      ? [
          "regex_unmatched_group_close",
          "regex_invalid_interval_syntax",
          "regex_incomplete_interval_syntax",
          "regex_invalid_interval_close",
          "regex_incomplete_interval_close",
        ]
      : ["regex_leading_duplication_marker"]),
    "regex_bracket_close",
    "regex_bracket_literal",
    "regex_bracket_negation",
    "regex_bracket_hyphen",
    "regex_bracket_range_end_hyphen",
    "regex_bracket_trailing_hyphen",
    "regex_open_colon",
    "regex_class_name",
    "regex_invalid_class_name",
    "regex_colon_close",
    "regex_open_dot",
    "regex_coll_elem_single",
    "regex_coll_elem_multi",
    "regex_meta_char",
    "regex_incomplete_meta_char",
    "regex_dot_close",
    "regex_open_equal",
    "regex_equal_close",
    "regex_missing_bracket_term_close",
    "regex_missing_bracket_term_payload",
    "regex_incomplete_bracket_term_payload",
    "regex_shared_range_endpoint",
    "ambiguous_bracket_expression_marker",
    "missing_bracket_list_marker",
    "unclosed_bracket_expression_marker",
    "nonportable_range_end_marker",
    "regex_unterminated_address",
    "regex_unterminated_substitute",
    "replacement_literal",
    "replacement_match_reference",
    "replacement_backreference",
    "replacement_escaped_delimiter",
    "replacement_escape_sequence",
    "replacement_case_conversion",
    "replacement_escaped_newline",
    "replacement_incomplete_escape",
    "replacement_unterminated",
    "translate_literal",
    "translate_escaped_delimiter",
    "translate_escape",
    "translate_incomplete_escape",
    "translate_unterminated_source",
    "translate_unterminated_destination",
    "invalid_substitution_flag",
    "text_command_start",
    "text_incomplete_introducer",
    "text_literal",
    "text_escape",
    "text_escaped_newline",
    "text_line_end",
    "text_eof",
    "default_output_suppression",
    "comment_text",
    "file_argument",
    "line_word",
    "label_literal",
    "label_command_end",
    "argument_separator",
    "brace_leading_blanks",
    "block_trailing_blanks",
    "empty_command_marker",
    "reserved_unknown_function_token",
    "regex_incomplete_bracket_term",
    "regex_line_unterminated_address",
    "regex_line_unterminated_substitute",
    "replacement_line_unterminated",
    "translate_line_unterminated_source",
    "translate_line_unterminated_destination",
    "blanks_around_address_separator",
    ...missingMarkerNames().map((name) => `${name}_marker`),
    "unexpected_command_text",
    "incomplete_command_text",
    "error_sentinel",
  ];
}

function defineGrammar(name, mode) {
  if (mode !== "bre" && mode !== "ere") {
    throw new Error(`Unsupported regular-expression mode: ${mode}`);
  }

  const options = {
    name,

    externals: ($) => externalTokens(mode).map((name) => $[`_${name}`]),

    extras: () => [],

    conflicts: ($) => [
      [$._interval_head],
      ...(mode === "ere"
        ? [[$.ere_branch], [$.extended_reg_exp], [$._ere_alternative]]
        : []),
      [$._command_list],
      [$._initial_suppressing_comment_command_list],
      [$._command_unit, $._command_item],
      [$.address_clause, $._max1_address_clause],
      [$._double_address_clause, $._excess_address_unit1_reason],
      [$.address, $._max0_address],
      [$.address, $._max1_address],
      [
        $._omitted_first_address_reason,
        $._omitted_first_address_unit0_reason,
        $._omitted_first_address_unit1_reason,
      ],
      [
        $._omitted_first_address_unit0_reason,
        $._omitted_first_address_unit1_reason,
      ],
    ],
  };
  const rules = { ...sedRules(mode), ...encodedRegexRules(mode) };
  const issues = defineIssueRules(issueDefinitions(mode));
  return mode === "bre"
    ? grammar({ ...options, rules: { ...rules, ...breRules(), ...issues } })
    : grammar({ ...options, rules: { ...rules, ...ereRules(), ...issues } });
}

export default defineGrammar;
