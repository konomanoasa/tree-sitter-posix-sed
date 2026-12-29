package tree_sitter_posix_sed_test

import (
	"testing"

	grammar "github.com/konomanoasa/tree-sitter-posix-sed/bindings/go"
	sitter "github.com/tree-sitter/go-tree-sitter"
)

func TestParseEmptyInput(t *testing.T) {
	for _, tc := range []struct {
		name     string
		language *sitter.Language
	}{
		{"posix_sed", sitter.NewLanguage(grammar.LanguagePosixSed())},
		{"posix_sed_ere", sitter.NewLanguage(grammar.LanguagePosixSedEre())},
	} {
		t.Run(tc.name, func(t *testing.T) {
			parser := sitter.NewParser()
			defer parser.Close()
			if err := parser.SetLanguage(tc.language); err != nil {
				t.Fatal(err)
			}
			tree := parser.Parse([]byte{}, nil)
			if tree == nil {
				t.Fatal("parser returned no tree")
			}
			defer tree.Close()
			if tree.RootNode() == nil {
				t.Fatal("tree has no root node")
			}
		})
	}
}
