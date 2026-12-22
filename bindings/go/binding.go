package tree_sitter_posix_sed

// #cgo CFLAGS: -std=c17 -I${SRCDIR}/../../src
// #include "../c/tree_sitter/tree-sitter-posix-sed.h"
import "C"

import "unsafe"

func LanguagePosixSed() unsafe.Pointer {
	return unsafe.Pointer(C.tree_sitter_posix_sed())
}

func LanguagePosixSedEre() unsafe.Pointer {
	return unsafe.Pointer(C.tree_sitter_posix_sed_ere())
}
