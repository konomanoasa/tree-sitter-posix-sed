use konomanoasa_tree_sitter_posix_sed as grammar;
use tree_sitter::{Language, Parser, Query, QueryCursor, StreamingIterator};

fn check_language(
  name: &str,
  language: Language,
  node_types: &str,
  highlights: &str,
) {
  let mut parser = Parser::new();
  parser.set_language(&language).unwrap();
  assert_eq!(language.name(), Some(name));
  let tree = parser.parse("", None).unwrap();
  let root = tree.root_node();
  assert!(!node_types.trim().is_empty());

  let query = Query::new(&language, highlights).unwrap();
  let mut cursor = QueryCursor::new();
  let mut matches = cursor.matches(&query, root, b"".as_slice());
  while matches.next().is_some() {}
}

#[test]
fn posix_sed_parses_empty_input_and_runs_highlights() {
  check_language(
    "posix_sed",
    grammar::LANGUAGE_POSIX_SED.into(),
    grammar::NODE_TYPES_POSIX_SED,
    grammar::HIGHLIGHTS_QUERY_POSIX_SED,
  );
}

#[test]
fn posix_sed_ere_parses_empty_input_and_runs_highlights() {
  check_language(
    "posix_sed_ere",
    grammar::LANGUAGE_POSIX_SED_ERE.into(),
    grammar::NODE_TYPES_POSIX_SED_ERE,
    grammar::HIGHLIGHTS_QUERY_POSIX_SED_ERE,
  );
}
