import unittest
from importlib.resources import files
from types import CapsuleType

import tree_sitter_posix_sed as grammar

from tree_sitter import Language, Parser, Query, QueryCursor


class BindingsTest(unittest.TestCase):
    def test_parse_empty_input_and_run_highlights(self):
        for name, factory, highlights in [
            (
                "posix_sed",
                grammar.language_posix_sed,
                grammar.HIGHLIGHTS_QUERY_POSIX_SED,
            ),
            (
                "posix_sed_ere",
                grammar.language_posix_sed_ere,
                grammar.HIGHLIGHTS_QUERY_POSIX_SED_ERE,
            ),
        ]:
            with self.subTest(name=name):
                capsule = factory()
                self.assertIsInstance(capsule, CapsuleType)
                language = Language(capsule)
                self.assertEqual(language.name, name)
                root = Parser(language).parse(b"").root_node
                self.assertIsNotNone(root)
                query = Query(language, highlights)
                QueryCursor(query).captures(root)

    def test_package_contains_python_type_files(self):
        package = files(grammar)
        for filename in ("binding.pyi", "py.typed"):
            with self.subTest(filename=filename):
                self.assertTrue(package.joinpath(filename).is_file())


if __name__ == "__main__":
    unittest.main()
