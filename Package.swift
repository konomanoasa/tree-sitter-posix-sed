// swift-tools-version: 6.0

import Foundation
import PackageDescription

let testFiles = try FileManager.default.contentsOfDirectory(
  atPath: "\(Context.packageDirectory)/test/swift")

let parsers = [
  (name: "TreeSitterPosixSedParser", path: "."),
  (name: "TreeSitterPosixSedEreParser", path: "posix_sed_ere"),
]

let parserTargets = parsers.map {
  Target.target(
    name: $0.name,
    path: $0.path,
    sources: ["src/parser.c"],
    resources: [.copy("queries")],
    publicHeadersPath: "src/tree_sitter"
  )
}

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
      dependencies: parsers.map { .target(name: $0.name) },
      path: ".",
      sources: parsers.map { "\($0.path)/src/scanner.c" },
      publicHeadersPath: "bindings/swift",
      cSettings: [.headerSearchPath("src")]
    )
  ] + parserTargets + [
    .testTarget(
      name: "TreeSitterPosixSedTests",
      dependencies: [
        "TreeSitterPosixSed",
        .product(name: "SwiftTreeSitter", package: "swift-tree-sitter"),
      ],
      path: "test/swift",
      exclude: testFiles.filter { $0.hasSuffix(".js") }
    )
  ],
  cLanguageStandard: .c17
)
