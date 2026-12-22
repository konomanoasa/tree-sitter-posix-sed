#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <tree_sitter/api.h>
#include <tree_sitter/tree-sitter-posix-sed.h>

static TSQuery *load_highlights(const TSLanguage *language, const char *path) {
  FILE *file = fopen(path, "rb");
  assert(file);
  assert(fseek(file, 0, SEEK_END) == 0);
  long size = ftell(file);
  assert(size > 0 && (unsigned long)size <= UINT32_MAX);
  rewind(file);
  char *source = malloc((size_t)size);
  assert(source);
  assert(fread(source, 1, (size_t)size, file) == (size_t)size);
  fclose(file);

  uint32_t offset;
  TSQueryError error;
  TSQuery *query =
    ts_query_new(language, source, (uint32_t)size, &offset, &error);
  free(source);
  assert(query);
  return query;
}

static void check_language(
  const TSLanguage *language,
  const char *name,
  const char *source,
  const char *path
) {
  assert(strcmp(ts_language_name(language), name) == 0);
  TSParser *parser = ts_parser_new();
  assert(ts_parser_set_language(parser, language));
  const uint32_t size = (uint32_t)strlen(source);
  TSTree *tree = ts_parser_parse_string(parser, NULL, source, size);
  assert(tree);
  TSNode root = ts_tree_root_node(tree);
  assert(strcmp(ts_node_type(root), "script") == 0);
  assert(!ts_node_has_error(root));
  assert(ts_node_start_byte(root) == 0);
  assert(ts_node_end_byte(root) == size);

  TSQuery *query = load_highlights(language, path);
  TSQueryCursor *cursor = ts_query_cursor_new();
  ts_query_cursor_exec(cursor, query, root);
  TSQueryMatch match;
  uint32_t index;
  while (ts_query_cursor_next_capture(cursor, &match, &index)) {
    TSQueryCapture capture = match.captures[index];
    uint32_t length;
    const char *capture_name =
      ts_query_capture_name_for_id(query, capture.index, &length);
    if (length != 7 || memcmp(capture_name, "keyword", length) != 0) continue;
    const uint32_t start = ts_node_start_byte(capture.node);
    const uint32_t end = ts_node_end_byte(capture.node);
    printf("%s: captured %.*s\n", name, (int)(end - start), source + start);
  }
  ts_query_cursor_delete(cursor);
  ts_query_delete(query);
  ts_tree_delete(tree);
  ts_parser_delete(parser);
}

int main(int argc, char **argv) {
  assert(argc == 3);
  check_language(tree_sitter_posix_sed(), "posix_sed", "/a\\+/p", argv[1]);
  check_language(
    tree_sitter_posix_sed_ere(),
    "posix_sed_ere",
    "/a+/p",
    argv[2]
  );
  return 0;
}
