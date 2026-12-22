use tree_sitter_language::LanguageFn;

unsafe extern "C" {
  fn tree_sitter_posix_sed() -> *const ();
  fn tree_sitter_posix_sed_ere() -> *const ();
}

pub const LANGUAGE_POSIX_SED: LanguageFn =
  unsafe { LanguageFn::from_raw(tree_sitter_posix_sed) };
pub const NODE_TYPES_POSIX_SED: &str =
  include_str!("../../src/node-types.json");
pub const HIGHLIGHTS_QUERY_POSIX_SED: &str =
  include_str!("../../queries/posix_sed/highlights.scm");

pub const LANGUAGE_POSIX_SED_ERE: LanguageFn =
  unsafe { LanguageFn::from_raw(tree_sitter_posix_sed_ere) };
pub const NODE_TYPES_POSIX_SED_ERE: &str =
  include_str!("../../posix_sed_ere/src/node-types.json");
pub const HIGHLIGHTS_QUERY_POSIX_SED_ERE: &str =
  include_str!("../../queries/posix_sed_ere/highlights.scm");
