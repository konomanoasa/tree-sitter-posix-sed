use std::path::Path;

fn main() {
  let mut build = cc::Build::new();
  build.std("c17");
  if build.get_compiler().is_like_msvc() {
    build.flag("-utf-8");
  }

  let grammars = [
    ("src", "tree-sitter-posix-sed"),
    ("posix_sed_ere/src", "tree-sitter-posix-sed-ere"),
  ];
  let headers = ["common/scanner.h"];
  for path in grammars
    .iter()
    .map(|&(directory, _)| directory)
    .chain(headers)
  {
    println!("cargo::rerun-if-changed={path}");
  }

  for (directory, library) in grammars {
    let directory = Path::new(directory);
    build
      .clone()
      .include(directory)
      .files([directory.join("parser.c"), directory.join("scanner.c")])
      .compile(library);
  }
}
