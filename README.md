# tree-sitter-posix-sed

[![CI](https://github.com/konomanoasa/tree-sitter-posix-sed/actions/workflows/ci.yaml/badge.svg)](https://github.com/konomanoasa/tree-sitter-posix-sed/actions/workflows/ci.yaml)
[![crates.io](https://img.shields.io/crates/v/konomanoasa-tree-sitter-posix-sed)](https://crates.io/crates/konomanoasa-tree-sitter-posix-sed)
[![npm](https://img.shields.io/npm/v/@konomanoasa/tree-sitter-posix-sed)](https://www.npmjs.com/package/@konomanoasa/tree-sitter-posix-sed)
[![PyPI](https://img.shields.io/pypi/v/konomanoasa-tree-sitter-posix-sed)](https://pypi.org/project/konomanoasa-tree-sitter-posix-sed/)

[Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammars for
POSIX.1-2024 sed.

## Installation

```sh
npm install @konomanoasa/tree-sitter-posix-sed
```

## Grammars

| Grammar ID      | Dialect                                  |
| --------------- | ---------------------------------------- |
| `posix_sed`     | POSIX basic regular expressions (BRE)    |
| `posix_sed_ere` | POSIX extended regular expressions (ERE) |

## Parsing Policy

[Parsing Policy](PARSING_POLICY.md)

## Development

```sh
npm ci
npm test
```

## Specifications

- [POSIX.1-2024 sed](https://pubs.opengroup.org/onlinepubs/9799919799.2024edition/utilities/sed.html)
- [POSIX.1-2024 regular expressions](https://pubs.opengroup.org/onlinepubs/9799919799.2024edition/basedefs/V1_chap09.html)

## License

[MIT](LICENSE)
