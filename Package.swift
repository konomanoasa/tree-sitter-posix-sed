// swift-tools-version: 6.0

import PackageDescription

let package = Package(
  name: "TreeSitterPosixSed",
  products: [
    .library(name: "TreeSitterPosixSed", targets: ["TreeSitterPosixSed"])
  ],
  dependencies: [
    .package(
      url: "https://github.com/tree-sitter/swift-tree-sitter", exact: "0.10.0")
  ],
  targets: [
    .target(
      name: "TreeSitterPosixSed",
      path: ".",
      sources: [
        "src/parser.c", "src/scanner.c",
        "posix_sed_ere/src/parser.c", "posix_sed_ere/src/scanner.c",
      ],
      resources: [.copy("bindings/swift/queries")],
      publicHeadersPath: "bindings/swift",
      cSettings: [.headerSearchPath("src")]
    ),
    .testTarget(
      name: "TreeSitterPosixSedTests",
      dependencies: [
        "TreeSitterPosixSed",
        .product(name: "SwiftTreeSitter", package: "swift-tree-sitter"),
      ],
      path: "test/swift",
      exclude: ["build.test.js"]
    ),
  ],
  cLanguageStandard: .c17
)
