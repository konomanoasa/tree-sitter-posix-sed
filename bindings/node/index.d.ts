import type { Language } from "tree-sitter";

type Grammar = Language & {
  HIGHLIGHTS_QUERY: string;
};

export declare const posix_sed: Grammar;
export declare const posix_sed_ere: Grammar;
