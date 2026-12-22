import Foundation
import SwiftTreeSitter
import TreeSitterPosixSed
import XCTest

final class TreeSitterPosixSedTests: XCTestCase {
  func testPosixSedHighlightsKeyword() throws {
    try checkHighlights(
      Language(language: tree_sitter_posix_sed()), source: "/a\\+/p",
      grammar: "posix_sed",
      ranges: [NSRange(location: 5, length: 1)])
  }

  func testPosixSedEreHighlightsKeyword() throws {
    try checkHighlights(
      Language(language: tree_sitter_posix_sed_ere()), source: "/a+/p",
      grammar: "posix_sed_ere",
      ranges: [NSRange(location: 4, length: 1)])
  }

  private func checkHighlights(
    _ language: Language, source: String, grammar: String, ranges: [NSRange]
  ) throws {
    let parser = Parser()
    try parser.setLanguage(language)
    let tree = try XCTUnwrap(parser.parse(source))
    let root = try XCTUnwrap(tree.rootNode)
    XCTAssertEqual(root.nodeType, "script")
    XCTAssertFalse(root.hasError)
    XCTAssertEqual(root.range, NSRange(location: 0, length: source.utf16.count))

    let query = try Query(
      language: language, data: bundledHighlights(for: grammar))
    let highlights = query.execute(in: tree).resolve(
      with: .init(string: source)
    ).highlights()
    let matches = highlights.filter { $0.name == "keyword" }.map(\.range)
    XCTAssertEqual(matches, ranges)
  }

  private func bundledHighlights(for grammar: String) throws -> Data {
    #if os(macOS)
      let runner = Bundle(for: Self.self).bundleURL
    #else
      let runner = URL(fileURLWithPath: CommandLine.arguments[0])
        .resolvingSymlinksInPath()
    #endif
    let products = runner.deletingLastPathComponent()
    let entries = try FileManager.default.contentsOfDirectory(
      at: products, includingPropertiesForKeys: nil)
    let target = "TreeSitterPosixSed"
    let resources = try XCTUnwrap(
      entries.first {
        $0.deletingPathExtension().lastPathComponent.hasSuffix("_\(target)")
      },
      "Missing \(target) resources in \(products.path)")
    let root = Bundle(url: resources)?.resourceURL ?? resources
    return try Data(
      contentsOf: root.appendingPathComponent(
        "queries/\(grammar)/highlights.scm"))
  }
}
