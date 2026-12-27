#ifndef TREE_SITTER_SED_COMMON_SCANNER_H_
#define TREE_SITTER_SED_COMMON_SCANNER_H_

#ifndef SED_REGEX_EXTENDED
#error "SED_REGEX_EXTENDED must be defined before including scanner.h"
#endif
#if SED_REGEX_EXTENDED
#include "../posix_sed_ere/src/tokens.h"
#else
#include "../src/tokens.h"
#endif
#include "tree_sitter/alloc.h"
#include "tree_sitter/parser.h"

#include <stdbool.h>
#include <stdint.h>

enum ScannerMode {
  MODE_NONE,
  MODE_REGEX_ADDRESS,
  MODE_SUBSTITUTE_PATTERN,
  MODE_SUBSTITUTE_REPLACEMENT,
  MODE_TRANSLATE_SOURCE,
  MODE_TRANSLATE_DESTINATION,
  MODE_TEXT,
};

enum RegexState {
  REGEX_OUTSIDE_BRACKET,
  REGEX_BRACKET_FIRST,
  REGEX_BRACKET_AFTER_CARET,
  REGEX_BRACKET_BODY,
};

enum RegexPosition {
  REGEX_AFTER_ATOM,
  REGEX_AT_BRANCH_START,
  REGEX_AFTER_ALTERNATION,
#if !SED_REGEX_EXTENDED
  REGEX_AFTER_ANCHOR,
  REGEX_AFTER_NONINITIAL_BOUNDARY,
#endif
  REGEX_IN_INTERVAL,
  REGEX_AFTER_INTERVAL_SEPARATOR,
  REGEX_AFTER_DUPLICATION_SYMBOL,
};

enum RegexBracketTermState {
  REGEX_BRACKET_TERM_NONE,
  REGEX_BRACKET_TERM_COLON,
  REGEX_BRACKET_TERM_DOT,
  REGEX_BRACKET_TERM_EQUAL,
};

enum RegexBracketPendingElement {
  REGEX_BRACKET_PENDING_NONE,
  REGEX_BRACKET_PENDING_OTHER,
  REGEX_BRACKET_PENDING_COLON,
  REGEX_BRACKET_PENDING_HYPHEN,
};

enum RegexSourceBracket {
  REGEX_SOURCE_OUTSIDE,
  REGEX_SOURCE_FIRST,
  REGEX_SOURCE_AFTER_CARET,
  REGEX_SOURCE_BODY,
  REGEX_SOURCE_AFTER_OPEN,
  REGEX_SOURCE_AFTER_MARKER_ELEMENT,
};

typedef struct {
  enum RegexSourceBracket bracket;
  enum RegexBracketTermState term;
  bool term_closing;
  bool escaped;
  bool control;
  bool split;
} RegexSource;

typedef struct {
  int32_t delimiter;
  enum ScannerMode mode;
  enum RegexState regex_state;
  enum RegexPosition regex_position;
  bool text_line_has_content;
  bool text_raw;
  bool text_at_eof;
  RegexSource regex_source;
  enum RegexBracketTermState regex_bracket_term_state;
  bool regex_bracket_term_has_content;
  enum RegexBracketPendingElement regex_bracket_pending_element;
  uint8_t regex_bracket_element_count;
  uint8_t argument_remaining;
  uint8_t suffix_length;
  uint32_t regex_group_depth;
} ScannerState;

enum { SCANNER_SERIALIZED_STATE_SIZE = 18 };

enum {
  SERIALIZED_TEXT_HAS_CONTENT_FLAG = 1 << 0,
  SERIALIZED_BRACKET_TERM_HAS_CONTENT_FLAG = 1 << 1,
  SERIALIZED_TEXT_RAW_FLAG = 1 << 2,
  SERIALIZED_TEXT_AT_EOF_FLAG = 1 << 3,
  SERIALIZED_SPLIT_ESCAPE_FLAG = 1 << 4,
};

enum {
  SERIALIZED_SOURCE_BRACKET_MASK = 7,
  SERIALIZED_SOURCE_TERM_SHIFT = 3,
  SERIALIZED_SOURCE_TERM_CLOSING_FLAG = 1 << 5,
  SERIALIZED_SOURCE_ESCAPED_FLAG = 1 << 6,
  SERIALIZED_SOURCE_CONTROL_FLAG = 1 << 7,
};

static inline bool is_regex_mode(enum ScannerMode mode) {
  return mode == MODE_REGEX_ADDRESS || mode == MODE_SUBSTITUTE_PATTERN;
}

static inline void
enter_mode(ScannerState *state, enum ScannerMode mode, int32_t delimiter) {
  *state = (ScannerState){.mode = mode, .delimiter = delimiter};
}

static inline void *sed_scanner_create(void) {
  return ts_calloc(1, sizeof(ScannerState));
}

static inline void sed_scanner_destroy(void *payload) {
  ts_free(payload);
}

static inline void
serialize_uint32(char *buffer, unsigned offset, uint32_t value) {
  buffer[offset] = (char)(value & UINT32_C(0xff));
  buffer[offset + 1] = (char)((value >> 8) & UINT32_C(0xff));
  buffer[offset + 2] = (char)((value >> 16) & UINT32_C(0xff));
  buffer[offset + 3] = (char)((value >> 24) & UINT32_C(0xff));
}

static inline uint32_t deserialize_uint32(const char *buffer, unsigned offset) {
  return (uint32_t)(unsigned char)buffer[offset] |
    ((uint32_t)(unsigned char)buffer[offset + 1] << 8) |
    ((uint32_t)(unsigned char)buffer[offset + 2] << 16) |
    ((uint32_t)(unsigned char)buffer[offset + 3] << 24);
}

static inline unsigned sed_scanner_serialize(void *payload, char *buffer) {
  const ScannerState *state = payload;

  buffer[0] = (char)state->mode;
  buffer[1] = (char)state->regex_state;
  buffer[2] = (char)state->regex_position;
  buffer[3] =
    (state->text_line_has_content ? SERIALIZED_TEXT_HAS_CONTENT_FLAG : 0) |
    (state->text_raw ? SERIALIZED_TEXT_RAW_FLAG : 0) |
    (state->text_at_eof ? SERIALIZED_TEXT_AT_EOF_FLAG : 0) |
    (state->regex_bracket_term_has_content
        ? SERIALIZED_BRACKET_TERM_HAS_CONTENT_FLAG
        : 0) |
    (state->regex_source.split ? SERIALIZED_SPLIT_ESCAPE_FLAG : 0);
  serialize_uint32(buffer, 4, (uint32_t)state->delimiter);
  serialize_uint32(buffer, 8, state->regex_group_depth);
  buffer[12] = (char)state->regex_bracket_term_state;
  buffer[13] = (char)state->regex_bracket_pending_element;
  buffer[14] = (char)state->regex_bracket_element_count;
  buffer[15] = (char)(state->regex_source.bracket |
    state->regex_source.term << SERIALIZED_SOURCE_TERM_SHIFT |
    (state->regex_source.term_closing ? SERIALIZED_SOURCE_TERM_CLOSING_FLAG
                                      : 0) |
    (state->regex_source.escaped ? SERIALIZED_SOURCE_ESCAPED_FLAG : 0) |
    (state->regex_source.control ? SERIALIZED_SOURCE_CONTROL_FLAG : 0));
  buffer[16] = (char)state->argument_remaining;
  buffer[17] = (char)state->suffix_length;
  for (unsigned index = 0; index < SCANNER_SERIALIZED_STATE_SIZE; index++) {
    if (buffer[index] != 0) return SCANNER_SERIALIZED_STATE_SIZE;
  }
  return 0;
}

static inline void
sed_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  ScannerState *state = payload;
  if (length == 0) {
    enter_mode(state, MODE_NONE, 0);
    return;
  }

  const unsigned char flags = (unsigned char)buffer[3];
  const unsigned char source = (unsigned char)buffer[15];
  *state = (ScannerState){
    .mode = (enum ScannerMode)(unsigned char)buffer[0],
    .regex_state = (enum RegexState)(unsigned char)buffer[1],
    .regex_position = (enum RegexPosition)(unsigned char)buffer[2],
    .text_line_has_content = (flags & SERIALIZED_TEXT_HAS_CONTENT_FLAG) != 0,
    .text_raw = (flags & SERIALIZED_TEXT_RAW_FLAG) != 0,
    .text_at_eof = (flags & SERIALIZED_TEXT_AT_EOF_FLAG) != 0,
    .regex_source =
      {.bracket =
          (enum RegexSourceBracket)(source & SERIALIZED_SOURCE_BRACKET_MASK),
        .term = (enum RegexBracketTermState)(
          source >> SERIALIZED_SOURCE_TERM_SHIFT & 3
        ),
        .term_closing = (source & SERIALIZED_SOURCE_TERM_CLOSING_FLAG) != 0,
        .escaped = (source & SERIALIZED_SOURCE_ESCAPED_FLAG) != 0,
        .control = (source & SERIALIZED_SOURCE_CONTROL_FLAG) != 0,
        .split = (flags & SERIALIZED_SPLIT_ESCAPE_FLAG) != 0},
    .regex_bracket_term_has_content =
      (flags & SERIALIZED_BRACKET_TERM_HAS_CONTENT_FLAG) != 0,
    .delimiter = (int32_t)deserialize_uint32(buffer, 4),
    .regex_group_depth = deserialize_uint32(buffer, 8),
    .regex_bracket_term_state =
      (enum RegexBracketTermState)(unsigned char)buffer[12],
    .regex_bracket_pending_element =
      (enum RegexBracketPendingElement)(unsigned char)buffer[13],
    .regex_bracket_element_count = (uint8_t)(unsigned char)buffer[14],
    .argument_remaining = (uint8_t)buffer[16],
    .suffix_length = (uint8_t)buffer[17],
  };
}

static inline bool source_character_is_decoded(int32_t character) {
  const uint32_t code_point = (uint32_t)character;
  return code_point <= UINT32_C(0x10ffff) &&
    !(code_point >= UINT32_C(0xd800) && code_point <= UINT32_C(0xdfff));
}

typedef struct {
  TSLexer lexer;
  TSLexer *source;
  ScannerState *state;
  RegexSource marked;
  bool pending;
  bool keep_end;
  unsigned consumed;
  unsigned prefix;
  unsigned suffix_start;
} SourceLexer;

static inline void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static inline bool is_high_surrogate(int32_t character) {
  return character >= 0xd800 && character <= 0xdbff;
}

static inline bool is_low_surrogate(int32_t character) {
  return character >= 0xdc00 && character <= 0xdfff;
}

static inline int32_t peek(TSLexer *lexer) {
  SourceLexer *input = (SourceLexer *)lexer;
  if (!input->pending) {
    if (!input->keep_end) lexer->mark_end(lexer);
    advance(input->source);
    input->pending = true;
  }
  return input->source->lookahead;
}

static inline bool at_decoded_character(TSLexer *lexer) {
  const int32_t high = lexer->lookahead;
  if (is_high_surrogate(high) && is_low_surrogate(peek(lexer))) {
    SourceLexer *input = (SourceLexer *)lexer;
    input->pending = false;
    lexer->lookahead =
      0x10000 + ((high - 0xd800) << 10) + input->source->lookahead - 0xdc00;
  }
  return source_character_is_decoded(lexer->lookahead);
}

static inline void consume(TSLexer *lexer) {
  advance(lexer);
  lexer->mark_end(lexer);
}

static inline bool is_blank(int32_t character) {
  return character == ' ' || character == '\t';
}

static inline bool is_digit(int32_t character) {
  return character >= '0' && character <= '9';
}

static inline bool is_letter(int32_t character) {
  return (character >= 'a' && character <= 'z') ||
    (character >= 'A' && character <= 'Z');
}

static inline void advance_past_blanks(TSLexer *lexer) {
  while (is_blank(lexer->lookahead)) {
    advance(lexer);
  }
}

static inline bool at_line_end(const TSLexer *lexer) {
  return lexer->eof(lexer) || lexer->lookahead == '\n';
}

static inline bool at_invalid_character(TSLexer *lexer) {
  return (!at_decoded_character(lexer) || lexer->lookahead == 0) &&
    !lexer->eof(lexer);
}

static inline bool at_line_character(TSLexer *lexer) {
  return at_decoded_character(lexer) &&
    lexer->lookahead != 0 &&
    lexer->lookahead != '\n';
}

static inline bool at_delimiter(TSLexer *lexer, const ScannerState *state) {
  at_decoded_character(lexer);
  return lexer->lookahead == state->delimiter;
}

static inline bool delimiter_active(const ScannerState *state) {
  return state->regex_source.bracket == REGEX_SOURCE_OUTSIDE &&
    !state->regex_source.escaped &&
    !state->regex_source.control;
}

static inline bool
at_closing_delimiter(TSLexer *lexer, const ScannerState *state) {
  return delimiter_active(state) && at_delimiter(lexer, state);
}

static inline bool at_operand_end(TSLexer *lexer, const ScannerState *state) {
  return at_line_end(lexer) || at_closing_delimiter(lexer, state);
}

static inline bool
at_operand_character(TSLexer *lexer, const ScannerState *state) {
  return at_line_character(lexer) && !at_closing_delimiter(lexer, state);
}

static inline bool
at_escaped_delimiter(TSLexer *lexer, const ScannerState *state) {
  return state->regex_source.escaped && at_delimiter(lexer, state);
}

static inline bool
emit_symbol(TSLexer *lexer, const bool *valid_symbols, TSSymbol candidate) {
  if (!valid_symbols[candidate]) return false;
  lexer->result_symbol = candidate;
  return true;
}

static inline bool
end_token_as(TSLexer *lexer, const bool *valid_symbols, TSSymbol candidate) {
  if (!emit_symbol(lexer, valid_symbols, candidate)) {
    return false;
  }
  lexer->mark_end(lexer);
  return true;
}

static inline bool
consume_as(TSLexer *lexer, const bool *valid_symbols, TSSymbol candidate) {
  if (!emit_symbol(lexer, valid_symbols, candidate)) {
    return false;
  }
  consume(lexer);
  return true;
}

static inline bool consume_run_as(
  TSLexer *lexer,
  const bool *valid_symbols,
  bool (*accepts)(TSLexer *lexer),
  TSSymbol candidate
) {
  if (!valid_symbols[candidate] || !accepts(lexer)) return false;
  do {
    advance(lexer);
  } while (accepts(lexer));
  return end_token_as(lexer, valid_symbols, candidate);
}

static inline bool
consume_invalid_character(TSLexer *lexer, const bool *valid_symbols) {
  const bool nul = lexer->lookahead == 0;
  TSSymbol candidate = INVALID_CHARACTER;
  if (nul) {
    candidate =
      valid_symbols[SINGLE_CHARACTER] ? SINGLE_CHARACTER : NUL_CHARACTER;
  }
  if (!emit_symbol(lexer, valid_symbols, candidate)) {
    return false;
  }
  do {
    advance(lexer);
  } while (
    candidate != SINGLE_CHARACTER &&
    !lexer->eof(lexer) &&
    (nul ? lexer->lookahead == 0 : !at_decoded_character(lexer))
  );
  lexer->mark_end(lexer);
  return true;
}

static const struct {
  TSSymbol closing;
  enum ScannerMode next_mode;
  TSSymbol unterminated_at_end_of_source;
  TSSymbol unterminated_at_line_end;
} delimited_modes[] = {
  [MODE_REGEX_ADDRESS] =
    {REGEX_ADDRESS_END,
      MODE_NONE,
      REGEX_UNTERMINATED_ADDRESS,
      REGEX_LINE_UNTERMINATED_ADDRESS},
  [MODE_SUBSTITUTE_PATTERN] =
    {SUBSTITUTE_MIDDLE,
      MODE_SUBSTITUTE_REPLACEMENT,
      REGEX_UNTERMINATED_SUBSTITUTE,
      REGEX_LINE_UNTERMINATED_SUBSTITUTE},
  [MODE_SUBSTITUTE_REPLACEMENT] =
    {SUBSTITUTE_END,
      MODE_NONE,
      REPLACEMENT_UNTERMINATED,
      REPLACEMENT_LINE_UNTERMINATED},
  [MODE_TRANSLATE_SOURCE] =
    {TRANSLATE_MIDDLE,
      MODE_TRANSLATE_DESTINATION,
      TRANSLATE_UNTERMINATED_SOURCE,
      TRANSLATE_LINE_UNTERMINATED_SOURCE},
  [MODE_TRANSLATE_DESTINATION] =
    {TRANSLATE_END,
      MODE_NONE,
      TRANSLATE_UNTERMINATED_DESTINATION,
      TRANSLATE_LINE_UNTERMINATED_DESTINATION},
  [MODE_TEXT] = {ERROR_SENTINEL, MODE_NONE, TEXT_EOF, TEXT_LINE_END},
};

static inline bool scan_closing_delimiter(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const enum ScannerMode mode = state->mode;
  const enum ScannerMode next_mode = delimited_modes[mode].next_mode;
  enter_mode(state, next_mode, next_mode == MODE_NONE ? 0 : state->delimiter);
  return consume_as(lexer, valid_symbols, delimited_modes[mode].closing);
}

static inline bool end_unterminated_mode(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const TSSymbol candidate = lexer->eof(lexer)
    ? delimited_modes[state->mode].unterminated_at_end_of_source
    : delimited_modes[state->mode].unterminated_at_line_end;
  enter_mode(state, MODE_NONE, 0);
  return emit_symbol(lexer, valid_symbols, candidate);
}

static inline unsigned escape_radix(int32_t letter) {
  return letter == 'x' ? 16 : letter == 'o' ? 8 : letter == 'd' ? 10 : 0;
}

static inline int32_t simple_escape_value(int32_t letter) {
  switch (letter) {
    case 'a':
      return '\a';
    case 'f':
      return '\f';
    case 'n':
      return '\n';
    case 'r':
      return '\r';
    case 't':
      return '\t';
    case 'v':
      return '\v';
    default:
      return 0;
  }
}

static inline bool is_character_escape_letter(int32_t character) {
  return character == 'c' ||
    escape_radix(character) != 0 ||
    simple_escape_value(character) != 0;
}

static inline int digit_value(int32_t character, unsigned radix) {
  const int value = is_digit(character)    ? character - '0'
    : character >= 'a' && character <= 'f' ? character - 'a' + 10
    : character >= 'A' && character <= 'F' ? character - 'A' + 10
                                           : -1;
  return value < (int)radix ? value : -1;
}

static inline void start_argument(TSLexer *lexer) {
  SourceLexer *input = (SourceLexer *)lexer;
  if (input->prefix) return;
  if (!input->keep_end) lexer->mark_end(lexer);
  input->prefix = input->consumed;
}

static inline void start_reference_number(SourceLexer *input) {
  if (!input->suffix_start) input->prefix = input->suffix_start = 1;
}

typedef struct {
  int32_t value;
  TSSymbol error;
  unsigned radix;
  unsigned prefix;
  unsigned remaining;
  bool continued;
} DecodedCharacter;

static inline DecodedCharacter decoded_character(int32_t value) {
  return (DecodedCharacter){.value = value, .error = ERROR_SENTINEL};
}

static inline bool
escape_can_become(DecodedCharacter escape, int32_t character) {
  unsigned low = escape.prefix;
  if (escape.continued && (low & 255) == (unsigned)character) return true;
  unsigned width = 1;
  for (unsigned digits = 0; digits < escape.remaining; digits++) {
    low *= escape.radix;
    width *= escape.radix;
    if ((((unsigned)character - low) & 255) < width) return true;
  }
  return false;
}

static inline DecodedCharacter
read_numeric_escape(TSLexer *lexer, const ScannerState *state, int32_t letter) {
  DecodedCharacter result = decoded_character(letter);
  const unsigned radix = escape_radix(letter);
  const unsigned limit = radix == 16 ? 2 : 3;
  unsigned value = 0;
  unsigned count = 0;
  while (count < limit && !at_closing_delimiter(lexer, state)) {
    const bool escaped = lexer->lookahead == '\\' && delimiter_active(state);
    const int digit =
      digit_value(escaped ? state->delimiter : lexer->lookahead, radix);
    if (digit < 0) break;
    if (escaped) {
      if (peek(lexer) != state->delimiter) {
        TSLexer *source = ((SourceLexer *)lexer)->source;
        result.continued = source->eof(source);
        break;
      }
      advance(lexer);
    }
    value = value * radix + (unsigned)digit;
    count++;
    advance(lexer);
  }
  if (count > 0) result.value = (int32_t)(value & 255);
  if (lexer->eof(lexer) || result.continued) {
    if (result.continued) {
      value = value * radix + (unsigned)digit_value(state->delimiter, radix);
      count++;
    }
    result.radix = radix;
    result.prefix = value;
    result.remaining = limit - count;
  }
  return result;
}

static inline DecodedCharacter
invalid_control_escape(TSLexer *lexer, const ScannerState *state) {
  lexer->mark_end(lexer);
  return (DecodedCharacter){
    .error = lexer->eof(lexer) || state->text_at_eof ? INCOMPLETE_CONTROL_ESCAPE
                                                     : INVALID_CONTROL_ESCAPE,
  };
}

static inline DecodedCharacter interrupted_escape(TSLexer *lexer) {
  lexer->mark_end(lexer);
  return (DecodedCharacter){.error = CHARACTER_ESCAPE_PREFIX};
}

static inline DecodedCharacter
read_control_escape(TSLexer *lexer, const ScannerState *state) {
  const bool regex = is_regex_mode(state->mode);
  if (at_invalid_character(lexer)) return interrupted_escape(lexer);
  if (at_operand_end(lexer, state)) {
    return regex ? invalid_control_escape(lexer, state)
                 : decoded_character('c');
  }
  int32_t argument = lexer->lookahead;
  advance(lexer);
  if (argument == '\\') {
    const bool quoting =
      regex ? state->regex_source.escaped : state->mode != MODE_TEXT;
    if (lexer->lookahead == '\\') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (
        regex &&
        state->regex_source.escaped &&
        (lexer->lookahead == state->delimiter || lexer->lookahead == '\n')
      ) {
        return (DecodedCharacter){.error = INVALID_CONTROL_ESCAPE};
      }
    } else if (
      quoting &&
      (lexer->lookahead == state->delimiter ||
        (!regex && lexer->lookahead == '\n'))
    ) {
      argument = lexer->lookahead;
      advance(lexer);
      if (!regex && argument == '&') {
        return invalid_control_escape(lexer, state);
      }
    } else {
      return at_decoded_character(lexer) ? invalid_control_escape(lexer, state)
                                         : interrupted_escape(lexer);
    }
  }
  if (argument >= 'a' && argument <= 'z') argument -= 'a' - 'A';
  return decoded_character(argument ^ 64);
}

static inline DecodedCharacter
read_character_escape(TSLexer *lexer, const ScannerState *state) {
  const int32_t letter = lexer->lookahead;
  advance(lexer);
  if (letter == 'c' || escape_radix(letter) != 0) start_argument(lexer);
  if (letter == 'c') return read_control_escape(lexer, state);
  return escape_radix(letter) != 0
    ? read_numeric_escape(lexer, state, letter)
    : decoded_character(simple_escape_value(letter));
}

static inline void
record_bracket_element(ScannerState *state, int32_t character) {
  const bool colon = character == ':';
  const uint8_t count = state->regex_bracket_element_count;
  if (state->regex_state != REGEX_BRACKET_BODY) {
    state->regex_state = REGEX_BRACKET_BODY;
    state->regex_bracket_element_count = colon ? 1 : 0;
  } else if (count > 0 && count < 3 && !(colon && count == 1)) {
    state->regex_bracket_element_count++;
  }
  state->regex_bracket_pending_element = colon ? REGEX_BRACKET_PENDING_COLON
    : character == '-'                         ? REGEX_BRACKET_PENDING_HYPHEN
                                               : REGEX_BRACKET_PENDING_OTHER;
}

static inline void end_bracket_term(ScannerState *state) {
  state->regex_bracket_term_state = REGEX_BRACKET_TERM_NONE;
  state->regex_bracket_term_has_content = false;
}

static inline void end_bracket_expression(ScannerState *state) {
  state->regex_state = REGEX_OUTSIDE_BRACKET;
  state->regex_bracket_pending_element = REGEX_BRACKET_PENDING_NONE;
  state->regex_bracket_element_count = 0;
}

static const struct {
  int32_t marker;
  TSSymbol opening;
  TSSymbol content;
  TSSymbol closing;
} bracket_terms[] = {
  [REGEX_BRACKET_TERM_COLON] =
    {':', REGEX_OPEN_COLON, REGEX_CLASS_NAME, REGEX_COLON_CLOSE},
  [REGEX_BRACKET_TERM_DOT] =
    {'.', REGEX_OPEN_DOT, REGEX_COLL_ELEM_SINGLE, REGEX_DOT_CLOSE},
  [REGEX_BRACKET_TERM_EQUAL] =
    {'=', REGEX_OPEN_EQUAL, REGEX_COLL_ELEM_SINGLE, REGEX_EQUAL_CLOSE},
};

static inline enum RegexBracketTermState
bracket_term_for_marker(int32_t character) {
  for (
    enum RegexBracketTermState term_state = REGEX_BRACKET_TERM_COLON;
    term_state <= REGEX_BRACKET_TERM_EQUAL;
    term_state++
  ) {
    if (bracket_terms[term_state].marker == character) {
      return term_state;
    }
  }
  return REGEX_BRACKET_TERM_NONE;
}

static inline void track_regex_source(ScannerState *state, int32_t character) {
  RegexSource *source = &state->regex_source;
  source->split = false;
  if (source->bracket == REGEX_SOURCE_OUTSIDE) {
    if (source->control) {
      source->control = false;
    } else if (source->escaped) {
      source->escaped = false;
      source->control = character == 'c' && character != state->delimiter;
    } else if (character == '\\') {
      source->escaped = true;
    } else if (character == '[') {
      source->bracket = REGEX_SOURCE_FIRST;
    }
  } else if (source->term != REGEX_BRACKET_TERM_NONE) {
    const enum RegexSourceBracket position = source->bracket;
    const bool marker = character == bracket_terms[source->term].marker;
    source->bracket = REGEX_SOURCE_BODY;
    if (source->term_closing && character == ']') {
      source->term = REGEX_BRACKET_TERM_NONE;
      source->term_closing = false;
    } else if (
      !source->term_closing || position == REGEX_SOURCE_AFTER_MARKER_ELEMENT
    ) {
      source->term_closing = marker;
      if (marker && position == REGEX_SOURCE_AFTER_OPEN) {
        source->bracket = REGEX_SOURCE_AFTER_OPEN;
      }
    } else if (
      marker &&
      position == REGEX_SOURCE_AFTER_OPEN &&
      source->term != REGEX_BRACKET_TERM_COLON
    ) {
      source->bracket = REGEX_SOURCE_AFTER_MARKER_ELEMENT;
    } else if (character != '[') {
      source->term_closing = false;
    }
  } else if (
    source->bracket == REGEX_SOURCE_AFTER_OPEN &&
    bracket_term_for_marker(character) != REGEX_BRACKET_TERM_NONE
  ) {
    source->term = bracket_term_for_marker(character);
  } else if (character == ']' && source->bracket >= REGEX_SOURCE_BODY) {
    source->bracket = REGEX_SOURCE_OUTSIDE;
  } else if (character == '^' && source->bracket == REGEX_SOURCE_FIRST) {
    source->bracket = REGEX_SOURCE_AFTER_CARET;
  } else {
    source->bracket =
      character == '[' ? REGEX_SOURCE_AFTER_OPEN : REGEX_SOURCE_BODY;
  }
}

static inline bool scan_regex_bracket_opener(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  advance(lexer);
  const enum RegexBracketTermState term = at_closing_delimiter(lexer, state)
    ? REGEX_BRACKET_TERM_NONE
    : bracket_term_for_marker(lexer->lookahead);
  if (
    (term == REGEX_BRACKET_TERM_COLON || term == REGEX_BRACKET_TERM_EQUAL) &&
    emit_symbol(lexer, valid_symbols, NONPORTABLE_RANGE_END_MARKER)
  ) {
    return true;
  }

  record_bracket_element(state, '[');
  if (term == REGEX_BRACKET_TERM_NONE) {
    return end_token_as(lexer, valid_symbols, REGEX_BRACKET_LITERAL);
  }
  state->regex_bracket_element_count = 0;
  state->regex_bracket_term_state = term;
  track_regex_source(state, lexer->lookahead);
  return end_token_as(lexer, valid_symbols, bracket_terms[term].opening);
}

static inline TSSymbol regex_bracket_term_content_symbol(
  TSLexer *lexer,
  const ScannerState *state,
  unsigned length,
  int32_t first
) {
  if (length > 1) return REGEX_COLL_ELEM_MULTI;
  if (first != '-' && first != ']') return REGEX_COLL_ELEM_SINGLE;
  if (state->regex_bracket_term_state == REGEX_BRACKET_TERM_EQUAL) {
    if (state->regex_bracket_term_has_content || at_invalid_character(lexer)) {
      return REGEX_COLL_ELEM_SINGLE;
    }
    if (lexer->eof(lexer)) return REGEX_INCOMPLETE_META_CHAR;
  }
  return REGEX_META_CHAR;
}

static inline bool emit_regex_bracket_term_close(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const TSSymbol closing =
    bracket_terms[state->regex_bracket_term_state].closing;
  if (!at_operand_end(lexer, state)) {
    track_regex_source(state, ']');
    end_bracket_term(state);
  }
  return end_token_as(lexer, valid_symbols, closing);
}

static inline bool scan_regex_bracket_term_content(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const bool has_content = state->regex_bracket_term_has_content;
  const bool is_class =
    state->regex_bracket_term_state == REGEX_BRACKET_TERM_COLON;
  if (at_invalid_character(lexer)) {
    state->regex_bracket_term_has_content = true;
    return consume_invalid_character(lexer, valid_symbols);
  }

  int32_t first = 0;
  unsigned length = 0;
  bool valid_name = true;
  while (at_operand_character(lexer, state)) {
    const int32_t character = lexer->lookahead;
    const bool name_character =
      is_letter(character) || (length > 0 && valid_name && is_digit(character));
    if (is_class && length > 0 && name_character != valid_name) break;
    advance(lexer);
    if (
      character == bracket_terms[state->regex_bracket_term_state].marker &&
      (at_operand_end(lexer, state) ? is_class || has_content || length > 0
                                    : lexer->lookahead == ']')
    ) {
      break;
    }
    lexer->mark_end(lexer);
    if (length == 0) first = character;
    valid_name = name_character;
    length++;
  }

  if (length == 0) {
    return emit_symbol(
             lexer,
             valid_symbols,
             REGEX_MISSING_BRACKET_TERM_PAYLOAD
           ) ||
      emit_regex_bracket_term_close(lexer, state, valid_symbols);
  }
  const TSSymbol class_name =
    valid_name ? REGEX_CLASS_NAME : REGEX_INVALID_CLASS_NAME;
  const TSSymbol content = is_class
    ? class_name
    : regex_bracket_term_content_symbol(lexer, state, length, first);
  state->regex_bracket_term_has_content = true;
  return emit_symbol(lexer, valid_symbols, content);
}

static inline bool scan_regex_bracket_term_close(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  advance(lexer);
  return (lexer->lookahead == ']' || at_operand_end(lexer, state)) &&
    emit_regex_bracket_term_close(lexer, state, valid_symbols);
}

static inline bool scan_regex_bracket_close(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  if (
    state->regex_bracket_element_count == 3 &&
    state->regex_bracket_pending_element == REGEX_BRACKET_PENDING_COLON &&
    emit_symbol(lexer, valid_symbols, AMBIGUOUS_BRACKET_EXPRESSION_MARKER)
  ) {
    return true;
  }
  end_bracket_expression(state);
  return consume_as(lexer, valid_symbols, REGEX_BRACKET_CLOSE);
}

static inline bool scan_regex_bracket_hyphen(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const bool after_literal_hyphen =
    state->regex_bracket_pending_element == REGEX_BRACKET_PENDING_HYPHEN;
  state->regex_bracket_element_count = 0;
  state->regex_bracket_pending_element = REGEX_BRACKET_PENDING_OTHER;
  consume(lexer);
  if (emit_symbol(lexer, valid_symbols, REGEX_BRACKET_RANGE_END_HYPHEN)) {
    return true;
  }
  if (lexer->lookahead == ']' || at_operand_end(lexer, state)) {
    return emit_symbol(lexer, valid_symbols, REGEX_BRACKET_TRAILING_HYPHEN);
  }
  if (!after_literal_hyphen && lexer->lookahead == '-') {
    advance(lexer);
    if (lexer->lookahead == '-' && !at_operand_end(lexer, state)) {
      record_bracket_element(state, '-');
      return emit_symbol(lexer, valid_symbols, REGEX_BRACKET_LITERAL);
    }
  }
  return emit_symbol(lexer, valid_symbols, REGEX_BRACKET_HYPHEN) ||
    emit_symbol(lexer, valid_symbols, REGEX_SHARED_RANGE_ENDPOINT);
}

static inline bool scan_regex_inside_bracket(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const enum RegexBracketTermState term = state->regex_bracket_term_state;
  if (term != REGEX_BRACKET_TERM_NONE) {
    return valid_symbols[bracket_terms[term].content]
      ? scan_regex_bracket_term_content(lexer, state, valid_symbols)
      : scan_regex_bracket_term_close(lexer, state, valid_symbols);
  }

  const bool in_body = state->regex_state == REGEX_BRACKET_BODY;
  if (lexer->lookahead == '[') {
    return scan_regex_bracket_opener(lexer, state, valid_symbols);
  }
  if (lexer->lookahead == '^' && state->regex_state == REGEX_BRACKET_FIRST) {
    state->regex_state = REGEX_BRACKET_AFTER_CARET;
    return consume_as(lexer, valid_symbols, REGEX_BRACKET_NEGATION);
  }
  if (lexer->lookahead == ']' && in_body) {
    return scan_regex_bracket_close(lexer, state, valid_symbols);
  }
  if (lexer->lookahead == '-' && in_body) {
    return scan_regex_bracket_hyphen(lexer, state, valid_symbols);
  }

  record_bracket_element(state, lexer->lookahead);
  return at_invalid_character(lexer)
    ? consume_invalid_character(lexer, valid_symbols)
    : consume_as(lexer, valid_symbols, REGEX_BRACKET_LITERAL);
}

enum RegexSpelling {
  SPELLED_PLAIN,
  SPELLED_ESCAPED_DELIMITER,
  SPELLED_CHARACTER_ESCAPE,
};

#define REGEX_SPELLINGS(name) \
  {REGEX_##name, REGEX_ESCAPED_##name, REGEX_ENCODED_##name}

static const TSSymbol regex_spellings[][3] = {
  {REGEX_LITERAL, REGEX_ESCAPED_DELIMITER, REGEX_CHARACTER_ESCAPE},
  {REGEX_BACKREFERENCE, ERROR_SENTINEL, REGEX_ENCODED_BACKREFERENCE},
  {REGEX_QUOTED_ESCAPE, REGEX_QUOTED_ESCAPE, REGEX_CHARACTER_ESCAPE},
  {REGEX_NEWLINE_ESCAPE, REGEX_NEWLINE_ESCAPE, REGEX_CHARACTER_ESCAPE},
  {ESCAPE_PREFIX, ERROR_SENTINEL, CHARACTER_ESCAPE_PREFIX},
  {REGEX_INVALID_INTERVAL,
    REGEX_INVALID_INTERVAL,
    REGEX_INVALID_ENCODED_INTERVAL},
  REGEX_SPELLINGS(PERIOD),
  REGEX_SPELLINGS(BEGINNING_ANCHOR),
  REGEX_SPELLINGS(END_ANCHOR),
  REGEX_SPELLINGS(ZERO_OR_MORE),
  REGEX_SPELLINGS(BRACKET_OPEN),
  REGEX_SPELLINGS(DUP_COUNT),
  REGEX_SPELLINGS(INTERVAL_SEPARATOR),
  REGEX_SPELLINGS(ONE_OR_MORE),
  REGEX_SPELLINGS(ZERO_OR_ONE),
  REGEX_SPELLINGS(ALTERNATION_OPERATOR),
  REGEX_SPELLINGS(GROUP_OPEN),
  REGEX_SPELLINGS(GROUP_CLOSE),
  REGEX_SPELLINGS(INTERVAL_OPEN),
  REGEX_SPELLINGS(INTERVAL_CLOSE),
#if SED_REGEX_EXTENDED
  REGEX_SPELLINGS(REPETITION_MODIFIER),
#else
  REGEX_SPELLINGS(BRE_SUBEXPRESSION_CARET),
  REGEX_SPELLINGS(BRE_SUBEXPRESSION_DOLLAR),
#endif
};

enum {
  REGEX_SPELLING_COUNT = sizeof(regex_spellings) / sizeof(regex_spellings[0]),
};

static inline TSSymbol
spelled_regex_symbol(TSSymbol symbol, enum RegexSpelling spelling) {
  if (spelling == SPELLED_PLAIN) return symbol;
  for (unsigned index = 0; index < REGEX_SPELLING_COUNT; index++) {
    if (regex_spellings[index][SPELLED_PLAIN] == symbol) {
      return regex_spellings[index][spelling];
    }
  }
  return symbol;
}

static inline TSSymbol plain_regex_symbol(TSSymbol symbol) {
  for (unsigned index = 0; index < REGEX_SPELLING_COUNT; index++) {
    if (
      regex_spellings[index][SPELLED_ESCAPED_DELIMITER] == symbol ||
      regex_spellings[index][SPELLED_CHARACTER_ESCAPE] == symbol
    ) {
      return regex_spellings[index][SPELLED_PLAIN];
    }
  }
  return symbol;
}

static inline bool in_interval(const ScannerState *state) {
  return state->regex_position == REGEX_IN_INTERVAL ||
    state->regex_position == REGEX_AFTER_INTERVAL_SEPARATOR;
}

static inline bool regex_has_operand(const ScannerState *state) {
  return state->regex_position == REGEX_AFTER_ATOM ||
    state->regex_position == REGEX_AFTER_DUPLICATION_SYMBOL;
}

static inline TSSymbol
bare_regex_symbol(const ScannerState *state, int32_t character) {
  switch (character) {
    case '[':
      return REGEX_BRACKET_OPEN;
    case '.':
      return REGEX_PERIOD;
    case '$':
      return REGEX_END_ANCHOR;
#if SED_REGEX_EXTENDED
    case '^':
      return REGEX_BEGINNING_ANCHOR;
    case '(':
      return REGEX_GROUP_OPEN;
    case ')':
      return state->regex_group_depth > 0 ? REGEX_GROUP_CLOSE : REGEX_LITERAL;
    case '|':
      return REGEX_ALTERNATION_OPERATOR;
    case '*':
      return REGEX_ZERO_OR_MORE;
    case '+':
      return REGEX_ONE_OR_MORE;
    case '?':
      return state->regex_position == REGEX_AFTER_DUPLICATION_SYMBOL
        ? REGEX_REPETITION_MODIFIER
        : REGEX_ZERO_OR_ONE;
    case '{':
      return REGEX_INTERVAL_OPEN;
#else
    case '^':
      if (
        state->regex_position != REGEX_AT_BRANCH_START &&
        state->regex_position != REGEX_AFTER_ALTERNATION
      ) {
        return REGEX_LITERAL;
      }
      return state->regex_group_depth > 0 ? REGEX_BRE_SUBEXPRESSION_CARET
                                          : REGEX_BEGINNING_ANCHOR;
    case '*':
      return regex_has_operand(state) ? REGEX_ZERO_OR_MORE : REGEX_LITERAL;
#endif
    default:
      return REGEX_LITERAL;
  }
}

static inline TSSymbol
escaped_regex_symbol(const ScannerState *state, int32_t character) {
  switch (character) {
    case '\n':
      return REGEX_NEWLINE_ESCAPE;
#if SED_REGEX_EXTENDED
    case '(':
    case ')':
    case '+':
    case '?':
    case '{':
    case '|':
    case '}':
#endif
    case '$':
    case '*':
    case '.':
    case '[':
    case '\\':
    case ']':
    case '^':
      return REGEX_QUOTED_ESCAPE;
#if !SED_REGEX_EXTENDED
    case '(':
      return REGEX_GROUP_OPEN;
    case ')':
      return state->regex_group_depth > 0 ? REGEX_GROUP_CLOSE
                                          : REGEX_UNMATCHED_GROUP_CLOSE;
    case '|':
      return REGEX_ALTERNATION_OPERATOR;
    case '+':
      return regex_has_operand(state) ? REGEX_ONE_OR_MORE
                                      : REGEX_CHARACTER_ESCAPE;
    case '?':
      return regex_has_operand(state) ? REGEX_ZERO_OR_ONE
                                      : REGEX_CHARACTER_ESCAPE;
    case '{':
      return regex_has_operand(state) ? REGEX_INTERVAL_OPEN
                                      : REGEX_CHARACTER_ESCAPE;
#endif
    case 'S':
    case 'W':
    case 's':
    case 'w':
      return REGEX_CHARACTER_CLASS;
    case '\'':
    case '<':
    case '>':
    case 'B':
    case '`':
    case 'b':
      return REGEX_BOUNDARY_ASSERTION;
    default:
      (void)state;
      return is_digit(character) && character != '0' ? REGEX_BACKREFERENCE
                                                     : REGEX_CHARACTER_ESCAPE;
  }
}

static inline TSSymbol
interval_symbol(const ScannerState *state, int32_t character, bool escaped) {
  if (escaped != SED_REGEX_EXTENDED) {
    if (character == '}') return REGEX_INTERVAL_CLOSE;
    if (
      character == '(' ||
      character == '|' ||
      (character == ')' &&
        (!SED_REGEX_EXTENDED || state->regex_group_depth > 0))
    ) {
      return REGEX_MISSING_INTERVAL_CLOSE;
    }
  }
  if (escaped) return REGEX_INVALID_INTERVAL;
  if (character == '[') return REGEX_MISSING_INTERVAL_CLOSE;
  if (character == ',') return REGEX_INTERVAL_SEPARATOR;
  return is_digit(character) ? REGEX_DUP_COUNT : REGEX_INVALID_INTERVAL;
}

typedef struct {
  DecodedCharacter decoded;
  enum RegexSpelling spelling;
  bool escaped;
  bool read;
  bool split;
} RegexCharacter;

enum { NO_CHARACTER = -1 };

static inline RegexCharacter read_escaped_regex_character(
  TSLexer *lexer,
  const ScannerState *state,
  enum RegexSpelling spelling
) {
  RegexCharacter character = {
    .decoded = decoded_character(lexer->lookahead),
    .spelling = spelling,
    .escaped = true,
  };
  if (!at_operand_character(lexer, state)) {
    character.decoded.value = NO_CHARACTER;
    character.read = true;
    return character;
  }
  if (lexer->lookahead != '\\') return character;

  const bool plain = spelling == SPELLED_PLAIN;
  advance(lexer);
  character.read = true;
  if (at_escaped_delimiter(lexer, state)) {
    character.decoded.value = lexer->lookahead;
    if (plain) character.spelling = SPELLED_ESCAPED_DELIMITER;
    advance(lexer);
  } else if (is_character_escape_letter(lexer->lookahead)) {
    if (plain) ((SourceLexer *)lexer)->prefix = 1;
    character.decoded = read_character_escape(lexer, state);
    character.spelling = SPELLED_CHARACTER_ESCAPE;
  } else {
    character.split = true;
    if (at_line_end(lexer)) character.decoded.value = NO_CHARACTER;
  }
  return character;
}

// Whether the second backslash of a pair still waits for a delimiter or newline.
static inline bool
at_open_backslash_pair(TSLexer *lexer, const ScannerState *state) {
  if (!in_interval(state)) return lexer->lookahead == '\n';
  const int32_t delimiter = state->delimiter;
  return lexer->eof(lexer) &&
    (escape_radix(delimiter) != 0 ||
      interval_symbol(state, delimiter, true) == REGEX_INTERVAL_CLOSE);
}

static inline RegexCharacter
read_regex_character(TSLexer *lexer, const ScannerState *state) {
  RegexCharacter character = {.decoded = decoded_character(lexer->lookahead)};
  if (lexer->lookahead != '\\') return character;

  const bool split = state->regex_source.split;
  const bool residual =
    state->regex_source.escaped || state->regex_source.control;
  SourceLexer *input = (SourceLexer *)lexer;
  advance(lexer);
  if (!input->keep_end) lexer->mark_end(lexer);
  if (split) return read_escaped_regex_character(lexer, state, SPELLED_PLAIN);

  character.decoded.value = lexer->lookahead;
  if (at_escaped_delimiter(lexer, state)) {
    character.spelling = SPELLED_ESCAPED_DELIMITER;
    return character;
  }
  if (!at_operand_character(lexer, state)) {
    character.decoded.value = NO_CHARACTER;
    character.read = true;
    character.split = !residual;
    return character;
  }

  character.escaped = true;
  if (residual && lexer->lookahead == '\\') {
    advance(lexer);
    if (!at_escaped_delimiter(lexer, state)) {
      character.read = true;
      character.split = at_open_backslash_pair(lexer, state);
      character.escaped = !character.split;
      if (character.split) character.decoded.value = NO_CHARACTER;
      return character;
    }
    character.decoded.value = lexer->lookahead;
    character.spelling = SPELLED_ESCAPED_DELIMITER;
  } else if (lexer->lookahead == 'n' && !in_interval(state)) {
    character.decoded.value = '\n';
    return character;
  }
  if (!is_character_escape_letter(lexer->lookahead)) return character;

  character = (RegexCharacter){
    .decoded = read_character_escape(lexer, state),
    .spelling = SPELLED_CHARACTER_ESCAPE,
    .read = true,
  };
  if (character.decoded.value != '\\') return character;
  input->suffix_start = input->consumed;
  return read_escaped_regex_character(lexer, state, SPELLED_CHARACTER_ESCAPE);
}

static inline TSSymbol unpaired_backslash_symbol(
  TSLexer *lexer,
  const ScannerState *state,
  RegexCharacter backslash
) {
  const bool at_end_of_source = lexer->eof(lexer);
  if (at_invalid_character(lexer)) return ESCAPE_PREFIX;
  if (!in_interval(state)) {
    return at_end_of_source ? REGEX_INCOMPLETE_ESCAPE
      : backslash.split     ? REGEX_FORBIDDEN_NEWLINE_ESCAPE
                            : REGEX_TRAILING_BACKSLASH;
  }
#if SED_REGEX_EXTENDED
  return at_end_of_source && !backslash.escaped ? REGEX_INCOMPLETE_ESCAPE
                                                : REGEX_INVALID_INTERVAL;
#else
  return at_end_of_source ? REGEX_INCOMPLETE_INTERVAL_CLOSE
                          : REGEX_INVALID_INTERVAL_CLOSE;
#endif
}

static inline TSSymbol regex_character_symbol(
  TSLexer *lexer,
  const ScannerState *state,
  RegexCharacter character
) {
  const int32_t value = character.decoded.value;
  if (character.decoded.error != ERROR_SENTINEL) return character.decoded.error;
  if (value == NO_CHARACTER) {
    return unpaired_backslash_symbol(lexer, state, character);
  }
  if (in_interval(state)) {
    return interval_symbol(state, value, character.escaped);
  }
  return character.escaped ? escaped_regex_symbol(state, value)
                           : bare_regex_symbol(state, value);
}

static inline bool can_belong_to_interval(
  const ScannerState *state,
  RegexCharacter character,
  bool separated,
  bool closable
) {
  for (int32_t value = ','; value <= '}'; value++) {
    if (!escape_can_become(character.decoded, value)) continue;
    const TSSymbol part = interval_symbol(state, value, character.escaped);
    if (
      part == REGEX_DUP_COUNT ||
      (part == REGEX_INTERVAL_SEPARATOR && !separated) ||
      (closable &&
        (part == REGEX_INTERVAL_CLOSE ||
          (!SED_REGEX_EXTENDED && !character.escaped && value == '\\')))
    ) {
      return true;
    }
  }
  return false;
}

static inline TSSymbol missing_regex_marker(
  const ScannerState *state,
  RegexCharacter character,
  TSSymbol symbol
) {
  switch (symbol) {
#if SED_REGEX_EXTENDED
    case REGEX_ZERO_OR_MORE:
    case REGEX_ONE_OR_MORE:
    case REGEX_ZERO_OR_ONE:
    case REGEX_INTERVAL_OPEN:
      return regex_has_operand(state) ? ERROR_SENTINEL
                                      : REGEX_LEADING_DUPLICATION_MARKER;
#else
    case REGEX_INCOMPLETE_INTERVAL_CLOSE:
      return character.escaped ? REGEX_MISSING_INTERVAL_MINIMUM
                               : REGEX_INCOMPLETE_INTERVAL_MINIMUM;
    case REGEX_INVALID_INTERVAL_CLOSE:
#endif
    case REGEX_INTERVAL_CLOSE:
    case REGEX_MISSING_INTERVAL_CLOSE:
      return REGEX_MISSING_INTERVAL_MINIMUM;
    default:
      (void)state;
      (void)character;
      return ERROR_SENTINEL;
  }
}

#if !SED_REGEX_EXTENDED
static inline void keep_token_end(TSLexer *lexer) {
  (void)lexer;
}

static inline TSSymbol
bre_literal_interval(TSLexer *lexer, ScannerState *state) {
  lexer->mark_end = keep_token_end;
  bool count = false;
  bool comma = false;
  bool unknown = false;
  while (!at_operand_end(lexer, state)) {
    if (at_invalid_character(lexer)) {
      unknown = true;
      advance(lexer);
      continue;
    }
    const RegexCharacter next = read_regex_character(lexer, state);
    if (
      next.decoded.error != ERROR_SENTINEL ||
      (at_invalid_character(lexer) && next.decoded.value == NO_CHARACTER)
    ) {
      unknown = true;
      continue;
    }
    if (!next.read) advance(lexer);
    state->regex_source.split = next.split;
    const TSSymbol token =
      interval_symbol(state, next.decoded.value, next.escaped);
    const bool closable = count || comma || unknown;
    if (token == REGEX_DUP_COUNT) {
      count = true;
    } else if (token == REGEX_INTERVAL_SEPARATOR && !comma) {
      comma = true;
    } else if (token == REGEX_INTERVAL_CLOSE && closable) {
      return REGEX_CHARACTER_ESCAPE;
    } else {
      const bool open_backslash =
        next.decoded.value == NO_CHARACTER && lexer->eof(lexer);
      return (open_backslash && (closable || !next.escaped)) ||
          can_belong_to_interval(state, next, comma, closable)
        ? REGEX_INCOMPLETE_INTERVAL_SYNTAX
        : REGEX_INVALID_INTERVAL_SYNTAX;
    }
  }
  if (unknown) return REGEX_CHARACTER_ESCAPE;
  return lexer->eof(lexer) ? REGEX_INCOMPLETE_INTERVAL_SYNTAX
                           : REGEX_INVALID_INTERVAL_SYNTAX;
}

static inline TSSymbol
bre_dollar_symbol(TSLexer *lexer, const ScannerState *state) {
  if (at_operand_end(lexer, state)) return REGEX_END_ANCHOR;
  lexer->mark_end = keep_token_end;
  const RegexCharacter next = read_regex_character(lexer, state);
  if (!next.escaped) return REGEX_LITERAL;
  const bool alternation = next.decoded.value == '|';
  if (
    state->regex_group_depth > 0 && (alternation || next.decoded.value == ')')
  ) {
    return REGEX_BRE_SUBEXPRESSION_DOLLAR;
  }
  return alternation ? REGEX_END_ANCHOR : REGEX_LITERAL;
}
#endif

static inline bool scan_regex_outside_bracket(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  if (at_invalid_character(lexer)) {
    return consume_invalid_character(lexer, valid_symbols);
  }

  const bool raw = lexer->lookahead != '\\';
  SourceLexer *input = (SourceLexer *)lexer;
  input->keep_end = valid_symbols[REGEX_MISSING_INTERVAL_MINIMUM] ||
    (valid_symbols[REGEX_NUMERIC_START] && !regex_has_operand(state));
  RegexCharacter character = read_regex_character(lexer, state);
  TSSymbol candidate = regex_character_symbol(lexer, state, character);
  const TSSymbol marker = missing_regex_marker(state, character, candidate);
  if (emit_symbol(lexer, valid_symbols, marker)) return true;

  if (
    candidate == REGEX_INVALID_INTERVAL &&
    can_belong_to_interval(
      state,
      character,
      state->regex_position == REGEX_AFTER_INTERVAL_SEPARATOR,
      true
    )
  ) {
    candidate = REGEX_INCOMPLETE_ENCODED_INTERVAL;
    if (character.decoded.continued) advance(lexer);
  }

  if (candidate == REGEX_BACKREFERENCE) {
    character.spelling =
      input->suffix_start ? SPELLED_CHARACTER_ESCAPE : SPELLED_PLAIN;
    start_reference_number(input);
  }
  if (
    input->keep_end &&
    (input->pending || input->prefix) &&
    candidate != REGEX_MISSING_INTERVAL_CLOSE
  ) {
    return emit_symbol(lexer, valid_symbols, REGEX_NUMERIC_START);
  }

  if (
    character.decoded.error == ERROR_SENTINEL &&
    candidate != REGEX_MISSING_INTERVAL_CLOSE
  ) {
    state->regex_source.split = character.split;
    if (!character.read) advance(lexer);
    lexer->mark_end(lexer);
  }
  if (
    raw && (candidate == REGEX_DUP_COUNT || candidate == REGEX_INVALID_INTERVAL)
  ) {
    while (
      at_operand_character(lexer, state) &&
      lexer->lookahead != '\\' &&
      interval_symbol(state, lexer->lookahead, false) == candidate
    ) {
      consume(lexer);
    }
  }
#if !SED_REGEX_EXTENDED
  if (candidate == REGEX_END_ANCHOR) {
    candidate = bre_dollar_symbol(lexer, state);
  } else if (
    candidate == REGEX_CHARACTER_ESCAPE &&
    character.escaped &&
    character.decoded.value == '{' &&
    state->regex_position == REGEX_AFTER_NONINITIAL_BOUNDARY
  ) {
    candidate = bre_literal_interval(lexer, state);
  }
#endif
  return emit_symbol(
    lexer,
    valid_symbols,
    spelled_regex_symbol(candidate, character.spelling)
  );
}

static const struct {
  TSSymbol literal;
  TSSymbol escape;
  TSSymbol escaped_delimiter;
  TSSymbol escaped_newline;
  TSSymbol incomplete_escape;
} operand_symbols[] = {
  [MODE_SUBSTITUTE_REPLACEMENT] =
    {REPLACEMENT_LITERAL,
      REPLACEMENT_ESCAPE_SEQUENCE,
      REPLACEMENT_ESCAPED_DELIMITER,
      REPLACEMENT_ESCAPED_NEWLINE,
      REPLACEMENT_INCOMPLETE_ESCAPE},
  [MODE_TRANSLATE_SOURCE] =
    {TRANSLATE_LITERAL,
      TRANSLATE_ESCAPE,
      TRANSLATE_ESCAPED_DELIMITER,
      TRANSLATE_ESCAPE,
      TRANSLATE_INCOMPLETE_ESCAPE},
  [MODE_TRANSLATE_DESTINATION] =
    {TRANSLATE_LITERAL,
      TRANSLATE_ESCAPE,
      TRANSLATE_ESCAPED_DELIMITER,
      TRANSLATE_ESCAPE,
      TRANSLATE_INCOMPLETE_ESCAPE},
  [MODE_TEXT] = {
    TEXT_LITERAL,
    TEXT_ESCAPE,
    ERROR_SENTINEL,
    TEXT_ESCAPED_NEWLINE,
    TEXT_ESCAPE
  },
};

static inline TSSymbol
operand_escape_symbol(const ScannerState *state, int32_t character) {
  const bool replacement = state->mode == MODE_SUBSTITUTE_REPLACEMENT;
  if (character == '\n') return operand_symbols[state->mode].escaped_newline;
  if (character == state->delimiter && (replacement || character != 'n')) {
    return operand_symbols[state->mode].escaped_delimiter;
  }
  if (replacement && is_digit(character)) return REPLACEMENT_BACKREFERENCE;
  if (
    replacement &&
    (character == 'E' ||
      character == 'L' ||
      character == 'U' ||
      character == 'l' ||
      character == 'u')
  ) {
    return REPLACEMENT_CASE_CONVERSION;
  }
  return operand_symbols[state->mode].escape;
}

static inline bool scan_operand_escape(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  if (lexer->eof(lexer) || at_invalid_character(lexer)) {
    const TSSymbol dangling = lexer->eof(lexer)
      ? operand_symbols[state->mode].incomplete_escape
      : ESCAPE_PREFIX;
    return end_token_as(lexer, valid_symbols, dangling);
  }

  const int32_t character = lexer->lookahead;
  TSSymbol candidate = operand_escape_symbol(state, character);
  if (candidate == REPLACEMENT_BACKREFERENCE) {
    lexer->mark_end(lexer);
    start_reference_number((SourceLexer *)lexer);
  }
  if (
    candidate != operand_symbols[state->mode].escape ||
    !is_character_escape_letter(character)
  ) {
    if (character == '\n') state->text_line_has_content = false;
    return consume_as(lexer, valid_symbols, candidate);
  }

  const TSSymbol error = read_character_escape(lexer, state).error;
  if (error != ERROR_SENTINEL) {
    candidate = error;
    if (state->mode == MODE_TEXT && lexer->lookahead == '\n') {
      advance(lexer);
      state->text_line_has_content = false;
    }
  }
  return end_token_as(lexer, valid_symbols, candidate);
}

static inline bool
at_match_reference(const TSLexer *lexer, const ScannerState *state) {
  return state->mode == MODE_SUBSTITUTE_REPLACEMENT && lexer->lookahead == '&';
}

static inline bool scan_operand_token(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  state->text_line_has_content = state->mode == MODE_TEXT;
  if (at_invalid_character(lexer)) {
    return consume_invalid_character(lexer, valid_symbols);
  }
  if (at_match_reference(lexer, state)) {
    return consume_as(lexer, valid_symbols, REPLACEMENT_MATCH_REFERENCE);
  }

  bool consumed = false;
  while (
    at_operand_character(lexer, state) && !at_match_reference(lexer, state)
  ) {
    if (lexer->lookahead == '\\') {
      if (consumed && !state->text_raw) break;
      ((SourceLexer *)lexer)->keep_end = consumed;
      advance(lexer);
      if (!state->text_raw || !at_line_character(lexer)) {
        if (consumed) break;
        return scan_operand_escape(lexer, state, valid_symbols);
      }
    }
    consume(lexer);
    consumed = true;
  }
  return emit_symbol(
    lexer,
    valid_symbols,
    operand_symbols[state->mode].literal
  );
}

static inline bool scan_regex_closer(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const bool at_end_of_source = lexer->eof(lexer);

  if (state->regex_state != REGEX_OUTSIDE_BRACKET) {
    if (
      state->regex_state != REGEX_BRACKET_BODY &&
      emit_symbol(
        lexer,
        valid_symbols,
        at_end_of_source ? INCOMPLETE_BRACKET_LIST_MARKER
                         : MISSING_BRACKET_LIST_MARKER
      )
    ) {
      return true;
    }
    if (state->regex_bracket_term_state != REGEX_BRACKET_TERM_NONE) {
      if (
        emit_symbol(
          lexer,
          valid_symbols,
          at_end_of_source ? REGEX_INCOMPLETE_BRACKET_TERM_PAYLOAD
                           : REGEX_MISSING_BRACKET_TERM_PAYLOAD
        )
      ) {
        return true;
      }
      end_bracket_term(state);
      return emit_symbol(
        lexer,
        valid_symbols,
        at_end_of_source ? REGEX_INCOMPLETE_BRACKET_TERM
                         : REGEX_MISSING_BRACKET_TERM_CLOSE
      );
    }
    end_bracket_expression(state);
    return emit_symbol(
      lexer,
      valid_symbols,
      at_end_of_source ? INCOMPLETE_BRACKET_EXPRESSION_MARKER
                       : UNCLOSED_BRACKET_EXPRESSION_MARKER
    );
  }

  if (in_interval(state)) {
    return emit_symbol(
             lexer,
             valid_symbols,
             at_end_of_source ? REGEX_INCOMPLETE_INTERVAL_MINIMUM
                              : REGEX_MISSING_INTERVAL_MINIMUM
           ) ||
      emit_symbol(
        lexer,
        valid_symbols,
        at_end_of_source ? REGEX_INCOMPLETE_INTERVAL
                         : REGEX_MISSING_INTERVAL_CLOSE
      );
  }

  return state->regex_group_depth > 0 &&
    emit_symbol(
      lexer,
      valid_symbols,
      at_end_of_source ? REGEX_INCOMPLETE_GROUP : REGEX_UNCLOSED_GROUP
    );
}

static inline bool is_label_boundary(int32_t character) {
  return is_blank(character) ||
    character == ';' ||
    character == '#' ||
    character == '}';
}

static inline bool at_label_character(TSLexer *lexer) {
  return at_line_character(lexer) && !is_label_boundary(lexer->lookahead);
}

static inline bool at_blank(TSLexer *lexer) {
  return is_blank(lexer->lookahead);
}

static inline bool scan_unexpected_command_text(
  TSLexer *lexer,
  const bool *valid_symbols,
  bool consumed
) {
  if (!valid_symbols[UNEXPECTED_COMMAND_TEXT]) return false;
  if (consumed) lexer->mark_end(lexer);
  while (
    at_line_character(lexer) &&
    lexer->lookahead != ';' &&
    lexer->lookahead != '}'
  ) {
    if (at_blank(lexer)) {
      advance_past_blanks(lexer);
      if (
        lexer->lookahead == '}' ||
        (lexer->eof(lexer) &&
          valid_symbols[INCOMPLETE_COMMAND_SEPARATOR_MARKER])
      ) {
        break;
      }
    } else {
      advance(lexer);
    }
    lexer->mark_end(lexer);
    consumed = true;
  }
  return consumed && emit_symbol(lexer, valid_symbols, UNEXPECTED_COMMAND_TEXT);
}

static inline bool is_substitution_flag_character(int32_t character) {
  return is_digit(character) ||
    character == 'g' ||
    character == 'i' ||
    character == 'p' ||
    character == 'w';
}

static inline bool can_start_address(const TSLexer *lexer) {
  return is_digit(lexer->lookahead) ||
    lexer->lookahead == '$' ||
    lexer->lookahead == '/' ||
    lexer->lookahead == '\\';
}

static inline bool at_command_boundary(const TSLexer *lexer) {
  return at_line_end(lexer) ||
    lexer->lookahead == ';' ||
    lexer->lookahead == '}';
}

static inline bool at_invalid_substitution_flag(TSLexer *lexer) {
  return !at_command_boundary(lexer) &&
    !at_blank(lexer) &&
    !is_substitution_flag_character(lexer->lookahead) &&
    at_decoded_character(lexer);
}

static inline bool command_blanks_are_valid(const bool *valid_symbols) {
  return valid_symbols[OMITTED_ADDRESS_MARKER] ||
    valid_symbols[BLANKS_AROUND_ADDRESS_SEPARATOR] ||
    valid_symbols[MISSING_SEPARATOR_BEFORE_UNMATCHED_BRACE_MARKER] ||
    valid_symbols[MISSING_COMMAND_SEPARATOR_MARKER] ||
    valid_symbols[BRACE_LEADING_BLANKS] ||
    valid_symbols[SCRIPT_TRAILING_BLANKS];
}

static inline bool
scan_command_blanks(TSLexer *lexer, const bool *valid_symbols) {
  advance_past_blanks(lexer);
  const bool at_end_of_source = lexer->eof(lexer);
  const bool address = can_start_address(lexer);
  const bool after_separator = valid_symbols[OMITTED_ADDRESS_MARKER];
  if (after_separator && !address) {
    return emit_symbol(
      lexer,
      valid_symbols,
      at_end_of_source ? INCOMPLETE_OMITTED_ADDRESS_MARKER
                       : OMITTED_ADDRESS_MARKER
    );
  }
  if (
    (after_separator || lexer->lookahead == ',') &&
    end_token_as(lexer, valid_symbols, BLANKS_AROUND_ADDRESS_SEPARATOR)
  ) {
    return true;
  }
  if (
    address &&
    emit_symbol(lexer, valid_symbols, MISSING_ADDRESS_SEPARATOR_MARKER)
  ) {
    return true;
  }
  if (
    at_end_of_source &&
    emit_symbol(lexer, valid_symbols, INCOMPLETE_COMMAND_SEPARATOR_MARKER)
  ) {
    return true;
  }
  if (
    lexer->lookahead == '}' ||
    (at_end_of_source && valid_symbols[MISSING_CLOSING_BRACE_MARKER])
  ) {
    return end_token_as(lexer, valid_symbols, BRACE_LEADING_BLANKS);
  }
  return (at_end_of_source &&
           end_token_as(lexer, valid_symbols, INCOMPLETE_COMMAND_TEXT)) ||
    scan_unexpected_command_text(lexer, valid_symbols, true) ||
    (at_end_of_source &&
      end_token_as(lexer, valid_symbols, SCRIPT_TRAILING_BLANKS));
}

static inline bool
scan_block_trailing_blanks(TSLexer *lexer, const bool *valid_symbols) {
  while (at_blank(lexer)) {
    lexer->advance(lexer, true);
  }
  if (
    lexer->eof(lexer) && !valid_symbols[INCOMPLETE_COMMAND_SEPARATOR_MARKER]
  ) {
    return end_token_as(lexer, valid_symbols, SCRIPT_TRAILING_BLANKS);
  }
  if (at_command_boundary(lexer)) {
    return end_token_as(lexer, valid_symbols, BLOCK_TRAILING_BLANKS);
  }
  if (at_invalid_character(lexer)) {
    return consume_invalid_character(lexer, valid_symbols);
  }
  return scan_unexpected_command_text(lexer, valid_symbols, false);
}

static inline bool
scan_command_recovery(TSLexer *lexer, const bool *valid_symbols) {
  const bool at_end_of_source = lexer->eof(lexer);
  if (at_blank(lexer) && command_blanks_are_valid(valid_symbols)) {
    return scan_command_blanks(lexer, valid_symbols);
  }
  if (
    lexer->lookahead == ',' &&
    emit_symbol(lexer, valid_symbols, OMITTED_FIRST_ADDRESS_MARKER)
  ) {
    return true;
  }
  if (
    !can_start_address(lexer) &&
    emit_symbol(
      lexer,
      valid_symbols,
      at_end_of_source ? INCOMPLETE_OMITTED_ADDRESS_MARKER
                       : OMITTED_ADDRESS_MARKER
    )
  ) {
    return true;
  }

  if (at_command_boundary(lexer)) {
    static const TSSymbol boundary_markers[][2] = {
      {MISSING_FUNCTION_MARKER, NONCONFORMING_MISSING_FUNCTION_MARKER},
      {MISSING_LABEL_MARKER, NONCONFORMING_MISSING_LABEL_MARKER},
      {MISSING_RFILE_MARKER, NONCONFORMING_MISSING_RFILE_MARKER},
      {MISSING_WFILE_MARKER, NONCONFORMING_MISSING_WFILE_MARKER},
    };
    for (
      unsigned index = 0;
      index < sizeof(boundary_markers) / sizeof(boundary_markers[0]);
      index++
    ) {
      const TSSymbol marker = boundary_markers[index][at_end_of_source ? 0 : 1];
      if (emit_symbol(lexer, valid_symbols, marker)) return true;
    }
  } else if (!at_blank(lexer)) {
    if (
      emit_symbol(lexer, valid_symbols, OMITTED_FILE_SEPARATOR_MARKER) ||
      emit_symbol(
        lexer,
        valid_symbols,
        MISSING_SEPARATOR_AFTER_UNMATCHED_BRACE_MARKER
      ) ||
      (lexer->lookahead == '#' &&
        emit_symbol(lexer, valid_symbols, NONCONFORMING_MISSING_LABEL_MARKER))
    ) {
      return true;
    }
  }

  if (at_end_of_source) {
    if (
      emit_symbol(lexer, valid_symbols, MISSING_CLOSING_BRACE_MARKER) ||
      emit_symbol(lexer, valid_symbols, INCOMPLETE_COMMAND_SEPARATOR_MARKER)
    ) {
      return true;
    }
  } else if (lexer->lookahead == '}') {
    if (
      emit_symbol(
        lexer,
        valid_symbols,
        MISSING_SEPARATOR_BEFORE_UNMATCHED_BRACE_MARKER
      ) ||
      emit_symbol(lexer, valid_symbols, MISSING_COMMAND_SEPARATOR_MARKER)
    ) {
      return true;
    }
  }

  return emit_symbol(
           lexer,
           valid_symbols,
           at_end_of_source ? MISSING_TEXT_INTRODUCER_MARKER
                            : NONCONFORMING_MISSING_TEXT_INTRODUCER_MARKER
         ) ||
    (at_line_end(lexer) &&
      emit_symbol(
        lexer,
        valid_symbols,
        at_end_of_source ? MISSING_OPENING_DELIMITER_MARKER
                         : NONCONFORMING_MISSING_OPENING_DELIMITER_MARKER
      )) ||
    scan_unexpected_command_text(lexer, valid_symbols, false);
}

static inline bool scan_text_introducer(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  advance(lexer);
  if (lexer->eof(lexer)) {
    return end_token_as(lexer, valid_symbols, TEXT_INCOMPLETE_INTRODUCER);
  }
  if (lexer->lookahead != '\n') {
    return emit_symbol(
      lexer,
      valid_symbols,
      NONCONFORMING_MISSING_TEXT_INTRODUCER_MARKER
    );
  }
  consume(lexer);
  enter_mode(state, MODE_TEXT, '\n');
  bool escaped = false;
  while (!lexer->eof(lexer)) {
    const int32_t character = lexer->lookahead;
    if (character == '\n' && !escaped) break;
    escaped = character == '\\' && !escaped;
    advance(lexer);
  }
  state->text_at_eof = lexer->eof(lexer);
  state->text_raw = state->text_at_eof && escaped;
  return emit_symbol(lexer, valid_symbols, TEXT_COMMAND_START);
}

static inline bool scan_opening_delimiter(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  static const struct {
    TSSymbol symbol;
    enum ScannerMode mode;
  } openers[] = {
    {REGEX_ADDRESS_START, MODE_REGEX_ADDRESS},
    {ESCAPED_REGEX_ADDRESS_START, MODE_REGEX_ADDRESS},
    {SUBSTITUTE_START, MODE_SUBSTITUTE_PATTERN},
    {TRANSLATE_START, MODE_TRANSLATE_SOURCE},
  };
  if (!at_line_character(lexer) || lexer->lookahead == '\\') return false;
  for (
    unsigned index = 0; index < sizeof(openers) / sizeof(openers[0]); index++
  ) {
    const TSSymbol candidate = openers[index].symbol;
    if (
      (candidate != REGEX_ADDRESS_START || lexer->lookahead == '/') &&
      valid_symbols[candidate]
    ) {
      const int32_t delimiter = lexer->lookahead;
      consume_as(lexer, valid_symbols, candidate);
      enter_mode(state, openers[index].mode, delimiter);
      return true;
    }
  }
  return false;
}

static inline void advance_past_context_address(TSLexer *lexer) {
  if (lexer->lookahead == '\\') advance(lexer);
  if (!at_decoded_character(lexer)) {
    do {
      advance(lexer);
    } while (!at_decoded_character(lexer));
    return;
  }
  if (at_line_character(lexer) && lexer->lookahead != '\\') {
    ScannerState state;
    enter_mode(&state, MODE_REGEX_ADDRESS, lexer->lookahead);
    advance(lexer);
    while (!at_operand_end(lexer, &state)) {
      track_regex_source(&state, lexer->lookahead);
      advance(lexer);
    }
  }
  if (!at_line_end(lexer)) advance(lexer);
}

static inline TSSymbol address_limit_marker(TSLexer *lexer) {
  ((SourceLexer *)lexer)->keep_end = true;
  while (
    can_start_address(lexer) || lexer->lookahead == ',' || at_blank(lexer)
  ) {
    if (lexer->lookahead == '/' || lexer->lookahead == '\\') {
      advance_past_context_address(lexer);
    } else {
      advance(lexer);
    }
  }
  while (lexer->lookahead == '!' || at_blank(lexer)) advance(lexer);
  switch (lexer->lookahead) {
    case ':':
    case '#':
      return ADDRESS_LIMIT_0_MARKER;
    case '=':
    case 'a':
    case 'i':
    case 'q':
    case 'r':
      return ADDRESS_LIMIT_1_MARKER;
    default:
      return ADDRESS_LIMIT_2_MARKER;
  }
}

static inline bool scan_command_token(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  if (at_blank(lexer) && valid_symbols[BLOCK_TRAILING_BLANKS]) {
    return scan_block_trailing_blanks(lexer, valid_symbols);
  }
  if (
    valid_symbols[ADDRESS_LIMIT_2_MARKER] &&
    (can_start_address(lexer) || lexer->lookahead == ',')
  ) {
    return emit_symbol(lexer, valid_symbols, address_limit_marker(lexer));
  }
  if (
    (lexer->lookahead == ';' || lexer->lookahead == '\n') &&
    emit_symbol(lexer, valid_symbols, EMPTY_COMMAND_MARKER)
  ) {
    return true;
  }
  if (
    lexer->lookahead == 'n' &&
    consume_as(lexer, valid_symbols, DEFAULT_OUTPUT_SUPPRESSION)
  ) {
    return true;
  }

  static const struct {
    TSSymbol symbol;
    bool (*accepts)(TSLexer *lexer);
  } runs[] = {
    {COMMENT_TEXT, at_line_character},
    {FILE_ARGUMENT, at_line_character},
    {LINE_WORD, at_line_character},
    {LABEL_LITERAL, at_label_character},
    {ARGUMENT_SEPARATOR, at_blank},
    {INVALID_SUBSTITUTION_FLAG, at_invalid_substitution_flag},
  };
  for (unsigned index = 0; index < sizeof(runs) / sizeof(runs[0]); index++) {
    if (
      consume_run_as(
        lexer,
        valid_symbols,
        runs[index].accepts,
        runs[index].symbol
      )
    ) {
      return true;
    }
  }

  if (
    valid_symbols[INVALID_SUBSTITUTION_FLAG] &&
    is_substitution_flag_character(lexer->lookahead)
  ) {
    return false;
  }
  if (
    !at_line_end(lexer) &&
    !is_label_boundary(lexer->lookahead) &&
    emit_symbol(lexer, valid_symbols, OMITTED_LABEL_SEPARATOR_MARKER)
  ) {
    return true;
  }
  if (
    at_invalid_character(lexer) &&
    consume_invalid_character(lexer, valid_symbols)
  ) {
    return true;
  }
  if (valid_symbols[LABEL_COMMAND_END]) {
    advance_past_blanks(lexer);
    return lexer->lookahead != ';' &&
      lexer->lookahead != '\n' &&
      emit_symbol(lexer, valid_symbols, LABEL_COMMAND_END);
  }
  if (lexer->lookahead == '\\' && valid_symbols[TEXT_COMMAND_START]) {
    return scan_text_introducer(lexer, state, valid_symbols);
  }
  if (
    can_start_address(lexer) &&
    (emit_symbol(lexer, valid_symbols, MISSING_ADDRESS_SEPARATOR_MARKER) ||
      consume_as(lexer, valid_symbols, RESERVED_UNKNOWN_FUNCTION_TOKEN))
  ) {
    return true;
  }
  const bool supplementary = lexer->lookahead > 0xffff;
  return scan_opening_delimiter(lexer, state, valid_symbols) ||
    scan_command_recovery(lexer, valid_symbols) ||
    (supplementary && consume_as(lexer, valid_symbols, SINGLE_CHARACTER));
}

static inline bool scan_delimited_token(
  TSLexer *lexer,
  ScannerState *state,
  const bool *valid_symbols
) {
  const bool regex_mode = is_regex_mode(state->mode);
  if (at_operand_end(lexer, state)) {
    if (regex_mode && scan_regex_closer(lexer, state, valid_symbols)) {
      return true;
    }
    if (
      lexer->eof(lexer) &&
      !state->text_line_has_content &&
      emit_symbol(lexer, valid_symbols, MISSING_TEXT_MARKER)
    ) {
      state->text_line_has_content = true;
      return true;
    }
    return at_line_end(lexer)
      ? end_unterminated_mode(lexer, state, valid_symbols)
      : scan_closing_delimiter(lexer, state, valid_symbols);
  }

  if (!regex_mode) {
    return scan_operand_token(lexer, state, valid_symbols);
  }
  return state->regex_state != REGEX_OUTSIDE_BRACKET
    ? scan_regex_inside_bracket(lexer, state, valid_symbols)
    : scan_regex_outside_bracket(lexer, state, valid_symbols);
}

static inline void advance_source(TSLexer *lexer, bool skip) {
  SourceLexer *input = (SourceLexer *)lexer;
  input->consumed++;
  if (is_regex_mode(input->state->mode)) {
    track_regex_source(input->state, lexer->lookahead);
  }
  if (input->pending) {
    input->pending = false;
  } else {
    input->source->advance(input->source, skip);
    if (
      is_high_surrogate(lexer->lookahead) &&
      is_low_surrogate(input->source->lookahead)
    ) {
      input->source->advance(input->source, skip);
    }
  }
  lexer->lookahead = input->source->lookahead;
}

static inline void mark_source_end(TSLexer *lexer) {
  SourceLexer *input = (SourceLexer *)lexer;
  const bool joined =
    lexer->lookahead > 0xffff && is_low_surrogate(input->source->lookahead);
  if (input->pending || joined) return;
  if (input->prefix) {
    if (input->keep_end) return;
    const unsigned end =
      input->suffix_start ? input->suffix_start : input->consumed;
    input->state->argument_remaining = (uint8_t)(end - input->prefix);
    input->state->suffix_length = (uint8_t)(input->consumed - end);
  } else {
    input->source->mark_end(input->source);
  }
  input->marked = input->state->regex_source;
}

static inline bool source_eof(const TSLexer *lexer) {
  const SourceLexer *input = (const SourceLexer *)lexer;
  return !input->pending && input->source->eof(input->source);
}

static inline void update_regex_state(ScannerState *state, TSSymbol symbol) {
  if (!is_regex_mode(state->mode)) {
    return;
  }

  switch (plain_regex_symbol(symbol)) {
    case REGEX_NUMERIC_START:
      return;
    case REGEX_ADDRESS_START:
    case ESCAPED_REGEX_ADDRESS_START:
    case SUBSTITUTE_START:
      state->regex_position = REGEX_AT_BRANCH_START;
      return;
    case REGEX_GROUP_OPEN:
      state->regex_group_depth++;
      state->regex_position = REGEX_AT_BRANCH_START;
      return;
    case REGEX_GROUP_CLOSE:
    case REGEX_UNCLOSED_GROUP:
    case REGEX_INCOMPLETE_GROUP:
      state->regex_group_depth--;
      state->regex_position = REGEX_AFTER_ATOM;
      return;
    case REGEX_ALTERNATION_OPERATOR:
      state->regex_position = REGEX_AFTER_ALTERNATION;
      return;
    case REGEX_BEGINNING_ANCHOR:
    case REGEX_END_ANCHOR:
#if SED_REGEX_EXTENDED
    case REGEX_BOUNDARY_ASSERTION:
      state->regex_position = REGEX_AT_BRANCH_START;
#else
    case REGEX_BRE_SUBEXPRESSION_CARET:
    case REGEX_BRE_SUBEXPRESSION_DOLLAR:
      state->regex_position = REGEX_AFTER_ANCHOR;
      return;
    case REGEX_BOUNDARY_ASSERTION:
      state->regex_position = regex_has_operand(state) ||
          state->regex_position == REGEX_AFTER_NONINITIAL_BOUNDARY
        ? REGEX_AFTER_NONINITIAL_BOUNDARY
        : REGEX_AFTER_ANCHOR;
#endif
      return;
    case REGEX_BRACKET_OPEN:
      state->regex_state = REGEX_BRACKET_FIRST;
      state->regex_position = REGEX_AFTER_ATOM;
      return;
    case REGEX_INTERVAL_OPEN:
      state->regex_position = REGEX_IN_INTERVAL;
      return;
    case REGEX_INTERVAL_SEPARATOR:
      state->regex_position = REGEX_AFTER_INTERVAL_SEPARATOR;
      return;
    case REGEX_INTERVAL_CLOSE:
    case REGEX_MISSING_INTERVAL_CLOSE:
    case REGEX_INCOMPLETE_INTERVAL:
#if !SED_REGEX_EXTENDED
    case REGEX_INVALID_INTERVAL_CLOSE:
    case REGEX_INCOMPLETE_INTERVAL_CLOSE:
#endif
      state->regex_position = REGEX_AFTER_DUPLICATION_SYMBOL;
      return;
    case REGEX_ZERO_OR_MORE:
    case REGEX_ONE_OR_MORE:
    case REGEX_ZERO_OR_ONE:
      state->regex_position = REGEX_AFTER_DUPLICATION_SYMBOL;
      return;
    default:
      if (!in_interval(state)) state->regex_position = REGEX_AFTER_ATOM;
      return;
  }
}

static inline bool
scan_argument(TSLexer *lexer, ScannerState *state, const bool *valid_symbols) {
  TSSymbol candidate = ESCAPE_ARGUMENT;
  if (state->argument_remaining == 0) {
    state->argument_remaining = state->suffix_length;
    state->suffix_length = 0;
    if (valid_symbols[REFERENCE_NUMBER]) {
      candidate = state->argument_remaining == 1 ? REFERENCE_NUMBER
        : state->argument_remaining == 2         ? ESCAPED_REFERENCE_NUMBER
                                                 : ENCODED_REFERENCE_NUMBER;
    }
  }
  // Each leaf is a backslash pair or a run without backslashes.
  const bool pair = lexer->lookahead == '\\';
  uint8_t length = 0;
  do {
    advance(lexer);
    length++;
  } while (
    length < state->argument_remaining &&
    (pair ? length < 2 : lexer->lookahead != '\\')
  );
  state->argument_remaining -= length;
  return end_token_as(lexer, valid_symbols, candidate);
}

static inline bool
sed_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
  if (valid_symbols[ERROR_SENTINEL]) return false;
  ScannerState next = *(ScannerState *)payload;
  SourceLexer input = {
    .lexer =
      {.lookahead = lexer->lookahead,
        .advance = advance_source,
        .mark_end = mark_source_end,
        .eof = source_eof},
    .source = lexer,
    .state = &next,
    .marked = next.regex_source,
  };
  lexer->mark_end(lexer);
  if (next.argument_remaining || next.suffix_length) {
    if (!scan_argument(&input.lexer, &next, valid_symbols)) return false;
    next.regex_source = ((ScannerState *)payload)->regex_source;
  } else {
    const bool found = next.mode == MODE_NONE
      ? scan_command_token(&input.lexer, &next, valid_symbols)
      : scan_delimited_token(&input.lexer, &next, valid_symbols);
    if (lexer->lookahead > 0x7f) advance(lexer);
    if (!found) return false;
    if (is_regex_mode(next.mode)) next.regex_source = input.marked;
    update_regex_state(&next, input.lexer.result_symbol);
  }
  *(ScannerState *)payload = next;
  lexer->result_symbol = input.lexer.result_symbol;
  return true;
}

#endif
