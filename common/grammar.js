const functionDefinitions = [
  { rule: "block_function", spelling: "{", form: "block" },
  { rule: "append_function", spelling: "a", form: "text" },
  { rule: "branch_function", spelling: "b", form: "optionalLabel" },
  { rule: "change_function", spelling: "c", form: "text" },
  { rule: "delete_function", spelling: "d" },
  { rule: "delete_first_line_function", spelling: "D" },
  { rule: "get_function", spelling: "g" },
  { rule: "get_append_function", spelling: "G" },
  { rule: "hold_function", spelling: "h" },
  { rule: "hold_append_function", spelling: "H" },
  { rule: "insert_function", spelling: "i", form: "text" },
  { rule: "list_function", spelling: "l" },
  { rule: "next_function", spelling: "n" },
  { rule: "next_append_function", spelling: "N" },
  { rule: "print_function", spelling: "p" },
  { rule: "print_first_line_function", spelling: "P" },
  { rule: "quit_function", spelling: "q" },
  { rule: "read_function", spelling: "r", form: "rfile" },
  { rule: "substitute_function", spelling: "s", form: "substitute" },
  { rule: "write_substitute_function", spelling: "s", form: "writeSubstitute" },
  { rule: "test_function", spelling: "t", form: "optionalLabel" },
  { rule: "write_function", spelling: "w", form: "wfile" },
  { rule: "exchange_function", spelling: "x" },
  { rule: "translate_function", spelling: "y", form: "translate" },
  { rule: "label_function", spelling: ":", form: "requiredLabel" },
  { rule: "line_number_function", spelling: "=" },
  { rule: "comment_function", spelling: "#", form: "comment" },
];

// How a command ends, for the operand forms that are not chainable.
const functionKinds = {
  block: "block",
  optionalLabel: "label",
  requiredLabel: "label",
  text: "line_terminated",
  rfile: "line_terminated",
  wfile: "line_terminated",
  writeSubstitute: "line_terminated",
  comment: "line_terminated",
};

const unknownFunctionCharacter = new RegExp(
  `[^ \\t0-9$\\/\\\\!;}\\n${functionDefinitions
    .map(({ spelling }) => spelling)
    .join("")}]`,
);

function defineIssueRules(definitions) {
  const rules = {};
  for (const [id, definition] of Object.entries(definitions)) {
    const { reason = id, ...outcomes } = definition;
    for (const [outcome, rule] of Object.entries(outcomes)) {
      const name = `${outcome}_${id}`;
      rules[`${name}_reason`] = rule;
      rules[`_${name}_outcome`] = ($) => alias($[`${name}_reason`], $[reason]);
      rules[`_${name}_issue`] = ($) =>
        alias($[`_${name}_outcome`], $[`${outcome}_syntax`]);
    }
  }
  return rules;
}

function issueField($, id) {
  const { reason, ...outcomes } = issueDefinitions[id];
  return choice(
    ...Object.keys(outcomes).map((outcome) =>
      field("issue", alias($[`_${outcome}_${id}_issue`], $.syntax_issue)),
    ),
  );
}

function issueFields($, ...ids) {
  return choice(...ids.map((id) => issueField($, id)));
}

function invalidCharacterIssue($, nulId) {
  return issueFields($, nulId, "invalid_encoding");
}

const escapeNodes = {
  sed_character_escape: "escaped_invalid_regular_expression_character",
  replacement_escape: "escaped_nul_character",
  translation_escape: "escaped_nul_character",
  text_escape: "escaped_nul_character",
};

function escapeIssue($, node) {
  return choice(
    $[`_interrupted_${node}`],
    issueField($, `invalid_control_${node}`),
  );
}

function interruptedEscapeRules() {
  return Object.fromEntries(
    Object.entries(escapeNodes).map(([node, nulId]) => [
      `_interrupted_${node}`,
      ($) =>
        seq(
          choice(
            $._escape_prefix,
            alias($.character_escape_prefix_spelling, $[node]),
          ),
          invalidCharacterIssue($, nulId),
        ),
    ]),
  );
}

function fileOperand($, name) {
  const operand = field(name, $[name]);
  const missing = issueField($, `missing_${name}`);
  return choice(
    seq($._blanks, choice(operand, missing)),
    seq(issueField($, "omitted_file_separator"), operand),
    missing,
  );
}

function sourcePiece($, external, leaf) {
  return choice(
    alias(external, $[leaf]),
    invalidCharacterIssue($, "nul_character"),
  );
}

function fileName($) {
  return prec.right(
    seq(
      sourcePiece($, $._file_argument, "file_literal"),
      repeat(sourcePiece($, $._line_word, "file_literal")),
    ),
  );
}

function operandAtoms($, literal, escapeNode, ...atoms) {
  return repeat1(
    choice(
      $[literal],
      $[escapeNode],
      escapeIssue($, escapeNode),
      invalidCharacterIssue($, "nul_character"),
      ...atoms,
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
    flags_plain: ($) => prec.right(repeat1(flag($))),
    flags_write: ($) => prec.right(seq(repeat(flag($)), $.write_flag)),
    write_flag: ($) =>
      seq(
        field("verb", alias("w", $.substitution_flag)),
        fileOperand($, "wfile"),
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
  );
}

function editingCommand($, kind) {
  return alias($[`${kind}_editing_command`], $.editing_command);
}

function newlineSeparator($) {
  return alias("\n", $.command_separator);
}

function commandSeparator($) {
  return choice(alias(";", $.command_separator), newlineSeparator($));
}

function commandListRules() {
  return {
    script: ($) =>
      seq(
        optional(
          choice(
            alias($.directed_commands, $.command_list),
            seq(optional($._blanks), alias($.root_commands, $.command_list)),
          ),
        ),
        optional($._script_trailing_blanks),
      ),

    directed_commands: ($) =>
      seq(
        alias($.initial_suppressing_comment_command, $.editing_command),
        optional(
          seq(
            newlineSeparator($),
            optional(seq(optional($._blanks), $._root_commands)),
          ),
        ),
      ),

    initial_suppressing_comment_command: ($) =>
      field(
        "function",
        alias($._initial_suppressing_comment_function, $.function),
      ),

    _initial_suppressing_comment_function: ($) =>
      alias($.initial_suppressing_comment_function, $.comment_function),

    initial_suppressing_comment_function: ($) =>
      seq(
        functionVerb($, "#"),
        field("comment", alias($.initial_suppressing_comment, $.comment)),
      ),

    initial_suppressing_comment: ($) =>
      seq(
        field(
          "suppression",
          alias($._default_output_suppression, $.default_output_suppression),
        ),
        repeat(sourcePiece($, $._comment_text, "comment_text")),
      ),

    root_commands: ($) => $._root_commands,

    _root_commands: ($) =>
      choice(
        $._root_command_units,
        seq(
          optional($._root_command_units),
          choice($._final_command, issueField($, "unmatched_closing_brace")),
        ),
      ),

    _root_command_units: ($) =>
      repeat1(choice($._command_unit, $._recovered_command_unit)),

    command_list: ($) =>
      choice(
        $._command_units,
        seq(
          optional(
            seq(
              optional($._command_units),
              $._final_command,
              optional($._brace_leading_blanks),
            ),
          ),
          issueField($, "missing_command_separator"),
        ),
      ),

    _recovered_command_unit: ($) =>
      seq(
        choice(
          seq($._final_command, $._unmatched_brace_separator),
          seq(
            issueField($, "unmatched_closing_brace"),
            choice(
              seq(
                optional($._blanks),
                choice(
                  commandSeparator($),
                  issueField($, "missing_separator_after_unmatched_brace"),
                ),
              ),
              $._unmatched_brace_separator,
            ),
          ),
        ),
        optional($._blanks),
      ),

    _unmatched_brace_separator: ($) =>
      seq(
        optional($._brace_leading_blanks),
        issueField($, "missing_separator_before_unmatched_brace"),
      ),

    _command_units: ($) => repeat1($._command_unit),

    _command_unit: ($) =>
      seq(
        choice(
          seq($._separable_command, commandSeparator($)),
          seq(editingCommand($, "line_terminated"), newlineSeparator($)),
          editingCommand($, "recovered_line_terminated"),
          seq(
            editingCommand($, "label"),
            choice(
              seq(optional($._blanks), commandSeparator($)),
              $._label_command_end,
            ),
          ),
        ),
        optional($._blanks),
      ),

    _final_command: ($) =>
      choice($._separable_command, editingCommand($, "line_terminated")),

    _separable_command: ($) =>
      choice(
        $.empty_command,
        editingCommand($, "chainable"),
        seq(editingCommand($, "block"), optional($._block_trailing_blanks)),
        editingCommand($, "tailed_block"),
        editingCommand($, "recovered"),
      ),

    empty_command: ($) => $._empty_command_marker,

    _blanks: () => token(/[ \t]+/),
  };
}

function laterAddress($, name) {
  return choice(
    seq($._address_separator, field(name, $.address)),
    seq($._comma_address_separator, issueField($, "omitted_address")),
  );
}

const regularExpressionNames = {
  bre: "basic_reg_exp",
  ere: "extended_reg_exp",
};

function addressRules(mode) {
  const expression = regularExpressionNames[mode];

  function firstAddress($) {
    return choice(
      field("first", $.address),
      issueField($, "omitted_first_address"),
    );
  }

  function contextAddress($, opening) {
    return seq(
      field("opening", opening),
      optional(field("expression", $[expression])),
      choice(
        field("closing", delimiter($, "regex_address_end")),
        issueField($, "unterminated_regular_expression"),
      ),
    );
  }

  return {
    address_clause: ($) =>
      choice(
        seq(
          $._address_limit_2_marker,
          firstAddress($),
          optional(
            seq(
              laterAddress($, "second"),
              repeat(issueField($, "excess_address")),
            ),
          ),
        ),
        seq(
          $._address_limit_1_marker,
          firstAddress($),
          repeat(issueField($, "excess_address")),
        ),
        seq(
          $._address_limit_0_marker,
          choice(
            issueField($, "excess_first_address"),
            issueField($, "omitted_first_address"),
          ),
          repeat(issueField($, "excess_address")),
        ),
      ),

    _address_separator: ($) =>
      choice(
        $._comma_address_separator,
        seq(issueField($, "missing_address_separator"), optional($._blanks)),
      ),

    _comma_address_separator: ($) =>
      seq(
        optional(issueField($, "blanks_around_address_separator")),
        field("separator", alias(",", $.address_separator)),
        optional(issueField($, "blanks_around_address_separator")),
      ),

    address: ($) =>
      choice($.line_number_address, $.last_line_address, $.context_address),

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

function delimitedFunction($, spelling, name, first, middleIssue, rest) {
  return prec.right(
    seq(
      functionVerb($, spelling),
      choice(
        seq(
          field("opening", delimiter($, `${name}_start`)),
          optional(first),
          choice(
            seq(field("middle", delimiter($, `${name}_middle`)), ...rest),
            issueField($, middleIssue),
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
        "unterminated_regular_expression",
        [
          optional(field("replacement", $.replacement)),
          choice(
            seq(
              field("closing", delimiter($, "substitute_end")),
              optional(
                field("flags", alias($.flags_plain, $.substitution_flags)),
              ),
            ),
            issueField($, "unterminated_replacement"),
          ),
        ],
      ),

    replacement: ($) =>
      operandAtoms(
        $,
        "replacement_literal",
        "replacement_escape",
        $.matched_text_reference,
        $.replacement_backreference,
        $.replacement_escaped_delimiter,
        $.escaped_newline,
        $.replacement_case_conversion,
        issueField($, "incomplete_replacement_escape"),
      ),

    replacement_literal: ($) => $._replacement_literal,

    matched_text_reference: ($) => $._replacement_match_reference,

    replacement_backreference: ($) =>
      seq(
        alias($._replacement_backreference, "\\"),
        field("group", alias($._reference_number, $.group_number)),
      ),

    replacement_escaped_delimiter: ($) => $._replacement_escaped_delimiter,

    replacement_escape: ($) =>
      escapeSpelling($, $._replacement_escape_sequence),
    replacement_case_conversion: ($) => $._replacement_case_conversion,

    escaped_newline: ($) => $._replacement_escaped_newline,

    write_substitute_function: ($) =>
      seq(
        functionVerb($, "s"),
        field("opening", delimiter($, "substitute_start")),
        optional(field("expression", $[expression])),
        field("middle", delimiter($, "substitute_middle")),
        optional(field("replacement", $.replacement)),
        field("closing", delimiter($, "substitute_end")),
        field("flags", alias($.flags_write, $.substitution_flags)),
      ),

    ...substitutionFlagRules(),

    occurrence_flag: () => /[0-9]+/,

    translate_function: ($) =>
      delimitedFunction(
        $,
        "y",
        "translate",
        field("string1", $.translation_string),
        "unterminated_translation",
        [
          optional(field("string2", $.translation_string)),
          choice(
            field("closing", delimiter($, "translate_end")),
            issueField($, "unterminated_translation"),
          ),
        ],
      ),

    translation_string: ($) =>
      operandAtoms(
        $,
        "translation_literal",
        "translation_escape",
        $.translation_escaped_delimiter,
        issueField($, "incomplete_translation_escape"),
      ),

    translation_literal: ($) => $._translate_literal,

    translation_escape: ($) => escapeSpelling($, $._translate_escape),

    translation_escaped_delimiter: ($) => $._translate_escaped_delimiter,
  };
}

function functionRules() {
  const rules = {
    text: ($) =>
      seq(
        operandAtoms($, "text_literal", "text_escape", $.text_escaped_newline),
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

    rfile: fileName,

    wfile: fileName,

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

  const formOperands = {
    none: () => blank(),
    block: ($) =>
      seq(
        optional($._blanks),
        field("commands", $.command_list),
        optional($._brace_leading_blanks),
        choice(
          field("closing", $.closing_brace),
          issueField($, "missing_closing_brace"),
        ),
      ),
    text: ($) =>
      choice(
        seq(
          field("introducer", $.text_introducer),
          choice(field("text", $.text), $._text_tail),
        ),
        issueField($, "incomplete_text_introducer"),
        issueField($, "missing_text_introducer"),
      ),
    optionalLabel: ($) =>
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
    requiredLabel: ($) =>
      seq(
        optional($._blanks),
        choice(field("label", $.label), issueField($, "missing_label")),
      ),
    rfile: ($) => fileOperand($, "rfile"),
    wfile: ($) => fileOperand($, "wfile"),
  };

  for (const { form = "none", rule, spelling } of functionDefinitions) {
    const operands = formOperands[form];
    if (operands) {
      rules[rule] = ($) => seq(functionVerb($, spelling), operands($));
    }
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
  function addresses($) {
    return seq(field("addresses", $.address_clause), optional($._blanks));
  }

  function addressedFunction($, kind) {
    return seq(
      optional(addresses($)),
      optional(field("negation", $.negation)),
      field("function", alias($[`_${kind}_function`], $.function)),
    );
  }

  function lineTerminatedCommand($) {
    return seq(
      addressedFunction($, "line_terminated"),
      optional($._command_tail),
    );
  }

  const rules = {
    _command_tail: ($) => {
      const text = issueField($, "unexpected_command_text");
      return choice(
        seq(repeat1(issueField($, "invalid_encoding")), optional(text)),
        text,
      );
    },
    chainable_editing_command: ($) =>
      seq(addressedFunction($, "chainable"), optional($._command_tail)),

    block_editing_command: ($) => addressedFunction($, "block"),
    label_editing_command: ($) => addressedFunction($, "label"),

    tailed_block_editing_command: ($) =>
      seq(addressedFunction($, "block"), $._command_tail),

    line_terminated_editing_command: lineTerminatedCommand,

    recovered_line_terminated_editing_command: ($) =>
      seq(
        lineTerminatedCommand($),
        issueField($, "forbidden_command_separator"),
      ),

    recovered_editing_command: ($) =>
      choice(
        seq(
          optional(addresses($)),
          field("negation", $.negation),
          choice(
            unknownFunction($, "unknown_function", "reserved_unknown_function"),
            issueField($, "missing_function"),
          ),
        ),
        seq(
          addresses($),
          choice(
            unknownFunction($, "unknown_function"),
            issueField($, "missing_function"),
          ),
        ),
        unknownFunction($, "unknown_function"),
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

  for (const kind of ["chainable", "block", "label", "line_terminated"]) {
    rules[`_${kind}_function`] = ($) =>
      choice(
        ...functionDefinitions
          .filter(({ form }) => (functionKinds[form] ?? "chainable") === kind)
          .map(({ rule }) =>
            rule === "write_substitute_function"
              ? alias($[rule], $.substitute_function)
              : $[rule],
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
        ...(opening === "{"
          ? [issueField($, "incomplete_regular_expression_escape")]
          : []),
        invalidCharacterIssue($, "invalid_regular_expression_character"),
        escapeIssue($, "sed_character_escape"),
      ),
    );
  return seq(
    field("opening", regexSymbol($, "interval_open", opening)),
    choice(
      repeat1(piece("count")),
      issueField($, "missing_interval_minimum"),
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
    ...(closing === "\\}" ? [issueField($, "invalid_interval_close")] : []),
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
  const missingClose = issueField($, "missing_bracket_term_close");
  const payload = repeat1(
    choice(
      field(contentField, content),
      invalidCharacterIssue($, "invalid_regular_expression_character"),
      ...payloadIssues.map((id) => issueField($, id)),
    ),
  );
  return seq(
    alias(openingExternal, "["),
    marker,
    choice(payload, issueField($, "missing_bracket_term_payload")),
    choice(
      seq(alias(closingExternal, marker), choice("]", missingClose)),
      missingClose,
    ),
  );
}

function bracketListBody($, list) {
  return choice(list, issueField($, "missing_bracket_list"));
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
  );
}

function bracketExpression($, ambiguous) {
  return seq(
    $._bracket_body,
    ...(ambiguous ? [$._ambiguous_bracket_expression_marker] : []),
    choice(
      field("closing", alias($._regex_bracket_close, "]")),
      issueField($, "unclosed_bracket_expression"),
    ),
  );
}

function rangeOperator($) {
  return field("operator", alias($._regex_bracket_hyphen, "-"));
}

function nonportableRangeRules() {
  const rules = {};
  for (const kind of nonportableRangeClasses) {
    rules[`${kind}_start_range`] = ($) =>
      seq(issueField($, `${kind}_range_start`), rangeOperator($));
  }
  for (const kind of nonportableRangeClasses) {
    rules[`${kind}_end_range`] = ($) => issueField($, `${kind}_range_end`);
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

    colon_bracket_expression: ($) => bracketExpression($, true),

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
            alias($[`${kind}_start_range`], $.start_range),
          ),
        ),
        optional(alias($.continued_start_range, $.start_range)),
        field(
          "end",
          choice(
            $.end_range,
            ...nonportableRangeClasses.map((kind) =>
              alias($[`${kind}_end_range`], $.end_range),
            ),
            alias($._regex_bracket_range_end_hyphen, "-"),
          ),
        ),
      ),

    ...nonportableRangeRules(),

    start_range: ($) => seq(field("start", $.end_range), rangeOperator($)),

    continued_start_range: ($) =>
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
        "invalid_equivalence_class_element",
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

function escapeWithArguments($, start) {
  return seq(
    alias(start, $.escape_introducer),
    repeat1(field("argument", alias($._escape_argument, $.escape_argument))),
  );
}

function escapeSpelling($, start) {
  return choice(start, escapeWithArguments($, start));
}

function escapeSpellingRules(mode) {
  const bre = mode === "bre";
  const withArguments = [
    ...regexSymbolTokens(mode).filter((name) =>
      name.startsWith("regex_encoded_"),
    ),
    "regex_encoded_backreference",
    "encoded_reference_number",
    // An escape can also spell the backslash of these symbols.
    "regex_character_class",
    "regex_boundary_assertion",
    "regex_incomplete_escape",
    "regex_trailing_backslash",
    "regex_forbidden_newline_escape",
    ...(bre
      ? [
          "regex_unmatched_group_close",
          "regex_invalid_interval_close",
          "regex_incomplete_interval_close",
        ]
      : []),
  ];
  const withOptionalArguments = [
    "regex_invalid_encoded_interval",
    "regex_incomplete_encoded_interval",
    ...(bre
      ? ["regex_invalid_interval_syntax", "regex_incomplete_interval_syntax"]
      : []),
    "character_escape_prefix",
    "invalid_control_escape",
    "incomplete_control_escape",
  ];
  const spellings = (names, spelling) =>
    names.map((name) => [
      `${name}_spelling`,
      ($) => spelling($, $[`_${name}`]),
    ]);
  return Object.fromEntries([
    ...spellings(withArguments, escapeWithArguments),
    ...spellings(withOptionalArguments, escapeSpelling),
  ]);
}

function escapeForBackslash($, name) {
  return alias($[`${name}_spelling`], $.sed_character_escape);
}

function backslashReason(name) {
  return ($) => choice($[`_${name}`], escapeForBackslash($, name));
}

function regexSymbol($, name, plain) {
  return choice(
    typeof plain === "string" ? alias($[`_regex_${name}`], plain) : plain,
    alias($[`_regex_escaped_${name}`], $.escaped_delimiter),
    alias($[`regex_encoded_${name}_spelling`], $.sed_character_escape),
  );
}

function oneCharOrCollElem($, ...additional) {
  return choice(
    invalidCharacterIssue($, "invalid_regular_expression_character"),
    $.ordinary_character,
    $.quoted_character,
    $.sed_character_escape,
    escapeIssue($, "sed_character_escape"),
    $.escaped_delimiter,
    issueField($, "incomplete_regular_expression_escape"),
    issueField($, "trailing_regular_expression_backslash"),
    issueField($, "forbidden_regular_expression_newline"),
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

    sed_character_escape: ($) => escapeSpelling($, $._regex_character_escape),
    sed_character_class: ($) =>
      choice(
        $._regex_character_class,
        field("escape", escapeForBackslash($, "regex_character_class")),
      ),
    sed_boundary_assertion: ($) =>
      choice(
        $._regex_boundary_assertion,
        field("escape", escapeForBackslash($, "regex_boundary_assertion")),
      ),
    backreference: ($) =>
      seq(
        choice(
          alias($._regex_backreference, "\\"),
          alias($.regex_encoded_backreference_spelling, $.sed_character_escape),
        ),
        field(
          "group",
          choice(
            alias($._reference_number, $.group_number),
            alias($._escaped_reference_number, $.escaped_delimiter),
            alias($.encoded_reference_number_spelling, $.sed_character_escape),
          ),
        ),
      ),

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
        issueField($, "invalid_interval_syntax"),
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

const missingAtBoundary = [
  "missing_function",
  "missing_label",
  "missing_rfile",
  "missing_wfile",
  "missing_text_introducer",
  "missing_opening_delimiter",
];

const markers = [
  "omitted_address",
  "incomplete_omitted_address",
  "omitted_first_address",
  "address_limit_0",
  "address_limit_1",
  "address_limit_2",
  ...missingAtBoundary.flatMap((id) => [id, `nonconforming_${id}`]),
  "omitted_file_separator",
  "omitted_label_separator",
  "missing_text",
  "missing_command_separator",
  "incomplete_command_separator",
  "missing_address_separator",
  "missing_closing_brace",
  "missing_separator_before_unmatched_brace",
  "missing_separator_after_unmatched_brace",
  "empty_command",
  "missing_bracket_list",
  "incomplete_bracket_list",
  "unclosed_bracket_expression",
  "incomplete_bracket_expression",
  "ambiguous_bracket_expression",
  "nonportable_range_end",
];

function marker(name) {
  return ($) => $[`_${name}_marker`];
}

const commonIssues = {
  ...Object.fromEntries(
    Object.keys(escapeNodes).map((node) => [
      `invalid_control_${node}`,
      {
        reason: "invalid_control_escape",
        invalid: ($) => alias($.invalid_control_escape_spelling, $[node]),
        incomplete: ($) => alias($.incomplete_control_escape_spelling, $[node]),
      },
    ]),
  ),
  ...Object.fromEntries(
    missingAtBoundary.map((id) => [
      id,
      {
        nonconforming: marker(`nonconforming_${id}`),
        incomplete: marker(id),
      },
    ]),
  ),
  nul_character: { nonconforming: ($) => $._nul_character },
  escaped_nul_character: {
    reason: "nul_character",
    nonconforming: ($) => $._single_character,
  },
  invalid_regular_expression_character: { invalid: ($) => $._nul_character },
  escaped_invalid_regular_expression_character: {
    reason: "invalid_regular_expression_character",
    invalid: ($) => $._single_character,
  },
  invalid_encoding: { invalid: ($) => $._invalid_character },

  omitted_address: {
    undefined: marker("omitted_address"),
    incomplete: marker("incomplete_omitted_address"),
  },
  omitted_first_address: {
    reason: "omitted_address",
    undefined: marker("omitted_first_address"),
  },
  excess_address: { nonconforming: ($) => laterAddress($, "address") },
  excess_first_address: {
    reason: "excess_address",
    nonconforming: ($) => field("address", $.address),
  },
  missing_address_separator: {
    nonconforming: marker("missing_address_separator"),
  },
  blanks_around_address_separator: {
    nonconforming: ($) => alias($._blanks_around_address_separator, $.blank),
  },
  duplicate_negation: {
    nonconforming: ($) => field("operator", alias("!", $.negation_operator)),
  },
  blanks_after_negation: {
    nonconforming: ($) => alias(token.immediate(/[ \t]+/), $.blank),
  },

  unknown_function: {
    nonconforming: ($) =>
      choice(token(prec(-2, unknownFunctionCharacter)), $._single_character),
  },
  reserved_unknown_function: {
    reason: "unknown_function",
    nonconforming: ($) => $._reserved_unknown_function_token,
  },
  unexpected_command_text: {
    nonconforming: ($) =>
      seq(
        choice($._unexpected_command_text, issueField($, "nul_character")),
        repeat(
          choice(
            $._unexpected_command_text,
            invalidCharacterIssue($, "nul_character"),
          ),
        ),
      ),
    incomplete: ($) => $._incomplete_command_text,
  },
  missing_command_separator: {
    nonconforming: marker("missing_command_separator"),
    incomplete: marker("incomplete_command_separator"),
  },
  missing_separator_before_unmatched_brace: {
    reason: "missing_command_separator",
    nonconforming: marker("missing_separator_before_unmatched_brace"),
  },
  missing_separator_after_unmatched_brace: {
    reason: "missing_command_separator",
    nonconforming: marker("missing_separator_after_unmatched_brace"),
  },
  forbidden_command_separator: {
    nonconforming: ($) => alias(token.immediate(";"), $.command_separator),
  },
  unmatched_closing_brace: { nonconforming: ($) => $.closing_brace },
  missing_closing_brace: { incomplete: marker("missing_closing_brace") },

  omitted_file_separator: { nonconforming: marker("omitted_file_separator") },
  omitted_label_separator: { nonconforming: marker("omitted_label_separator") },
  missing_text: { incomplete: marker("missing_text") },
  incomplete_text_introducer: {
    incomplete: ($) => $._text_incomplete_introducer,
  },
  invalid_substitution_flag: {
    nonconforming: ($) => $._invalid_substitution_flag,
  },
  invalid_delimiter: {
    nonconforming: ($) => choice(token(/\\/), $._single_character),
  },
  unterminated_regular_expression: {
    nonconforming: ($) =>
      choice(
        $._regex_line_unterminated_address,
        $._regex_line_unterminated_substitute,
      ),
    incomplete: ($) =>
      choice($._regex_unterminated_address, $._regex_unterminated_substitute),
  },
  unterminated_replacement: {
    nonconforming: ($) => $._replacement_line_unterminated,
    incomplete: ($) => $._replacement_unterminated,
  },
  unterminated_translation: {
    nonconforming: ($) =>
      choice(
        $._translate_line_unterminated_source,
        $._translate_line_unterminated_destination,
      ),
    incomplete: ($) =>
      choice(
        $._translate_unterminated_source,
        $._translate_unterminated_destination,
      ),
  },
  incomplete_replacement_escape: {
    incomplete: ($) => $._replacement_incomplete_escape,
  },
  incomplete_translation_escape: {
    incomplete: ($) => $._translate_incomplete_escape,
  },

  incomplete_regular_expression_escape: {
    incomplete: backslashReason("regex_incomplete_escape"),
  },
  trailing_regular_expression_backslash: {
    undefined: backslashReason("regex_trailing_backslash"),
  },
  forbidden_regular_expression_newline: {
    nonconforming: backslashReason("regex_forbidden_newline_escape"),
  },
  unclosed_subexpression: {
    undefined: ($) => $._regex_unclosed_group,
    incomplete: ($) => $._regex_incomplete_group,
  },
  invalid_interval_character: {
    undefined: ($) =>
      choice(
        $._regex_invalid_interval,
        alias(
          $.regex_invalid_encoded_interval_spelling,
          $.sed_character_escape,
        ),
      ),
    incomplete: ($) =>
      alias(
        $.regex_incomplete_encoded_interval_spelling,
        $.sed_character_escape,
      ),
  },
  unexpected_interval_separator: { undefined: intervalSeparator },
  missing_interval_minimum: {
    undefined: ($) => $._regex_missing_interval_minimum,
    incomplete: ($) => $._regex_incomplete_interval_minimum,
  },
  missing_interval_close: {
    undefined: ($) => $._regex_missing_interval_close,
    incomplete: ($) => $._regex_incomplete_interval,
  },

  missing_bracket_list: {
    undefined: marker("missing_bracket_list"),
    incomplete: marker("incomplete_bracket_list"),
  },
  unclosed_bracket_expression: {
    undefined: marker("unclosed_bracket_expression"),
    incomplete: marker("incomplete_bracket_expression"),
  },
  ambiguous_bracket_expression: {
    unspecified: ($) => alias($.colon_bracket_expression, $.bracket_expression),
  },
  missing_bracket_term_payload: {
    undefined: ($) => $._regex_missing_bracket_term_payload,
    incomplete: ($) => $._regex_incomplete_bracket_term_payload,
  },
  missing_bracket_term_close: {
    undefined: ($) => $._regex_missing_bracket_term_close,
    incomplete: ($) => $._regex_incomplete_bracket_term,
  },
  invalid_character_class_name: {
    undefined: ($) => $._regex_invalid_class_name,
  },
  invalid_equivalence_class_element: {
    undefined: ($) => alias($._regex_meta_char, $.meta_character),
    incomplete: ($) => alias($._regex_incomplete_meta_char, $.meta_character),
  },
  shared_range_endpoint: {
    undefined: ($) => alias($._regex_shared_range_endpoint, "-"),
  },
  character_class_range_start: { undefined: ($) => $.character_class },
  character_class_range_end: {
    undefined: ($) => seq($._nonportable_range_end_marker, $.character_class),
  },
  equivalence_class_range_start: { unspecified: ($) => $.equivalence_class },
  equivalence_class_range_end: {
    unspecified: ($) =>
      seq($._nonportable_range_end_marker, $.equivalence_class),
  },
};

const breIssues = {
  unmatched_subexpression_close: {
    undefined: backslashReason("regex_unmatched_group_close"),
  },
  bre_subexpression_left_anchor: {
    nonconforming: ($) =>
      regexSymbol(
        $,
        "bre_subexpression_caret",
        $._regex_bre_subexpression_caret,
      ),
  },
  bre_subexpression_right_anchor: {
    nonconforming: ($) =>
      regexSymbol(
        $,
        "bre_subexpression_dollar",
        $._regex_bre_subexpression_dollar,
      ),
  },
  invalid_interval_syntax: {
    undefined: ($) =>
      alias($.regex_invalid_interval_syntax_spelling, $.sed_character_escape),
    incomplete: ($) =>
      alias(
        $.regex_incomplete_interval_syntax_spelling,
        $.sed_character_escape,
      ),
  },
  invalid_interval_close: {
    undefined: backslashReason("regex_invalid_interval_close"),
    incomplete: backslashReason("regex_incomplete_interval_close"),
  },
};

const ereIssues = {
  leading_duplication_symbol: {
    undefined: ($) =>
      seq(
        $._regex_leading_duplication_marker,
        field("operator", $.ere_dupl_symbol),
      ),
  },
};

const issueDefinitions = { ...commonIssues, ...breIssues, ...ereIssues };

function regexSymbolTokens(mode) {
  return [
    "one_or_more",
    "zero_or_one",
    "alternation_operator",
    "group_open",
    "group_close",
    "interval_open",
    "interval_close",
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
  ].flatMap((name) => [
    `regex_${name}`,
    `regex_escaped_${name}`,
    `regex_encoded_${name}`,
  ]);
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
    "escaped_reference_number",
    "encoded_reference_number",
    "regex_encoded_backreference",
    "regex_incomplete_escape",
    "regex_trailing_backslash",
    "regex_forbidden_newline_escape",
    "escape_prefix",
    "character_escape_prefix",
    "invalid_control_escape",
    "incomplete_control_escape",
    "invalid_character",
    "nul_character",
    "single_character",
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
    "script_trailing_blanks",
    "reserved_unknown_function_token",
    "regex_incomplete_bracket_term",
    "regex_line_unterminated_address",
    "regex_line_unterminated_substitute",
    "replacement_line_unterminated",
    "translate_line_unterminated_source",
    "translate_line_unterminated_destination",
    "blanks_around_address_separator",
    ...markers.map((name) => `${name}_marker`),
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
    ],
  };
  const rules = {
    ...sedRules(mode),
    ...escapeSpellingRules(mode),
    ...interruptedEscapeRules(),
    ...defineIssueRules(commonIssues),
  };
  return mode === "bre"
    ? grammar({
        ...options,
        rules: { ...rules, ...breRules(), ...defineIssueRules(breIssues) },
      })
    : grammar({
        ...options,
        rules: { ...rules, ...ereRules(), ...defineIssueRules(ereIssues) },
      });
}

export default defineGrammar;
