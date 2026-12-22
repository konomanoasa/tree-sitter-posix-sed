#ifndef TREE_SITTER_POSIX_SED_H_
#define TREE_SITTER_POSIX_SED_H_

typedef struct TSLanguage TSLanguage;

#ifdef __cplusplus
extern "C" {
#endif

const TSLanguage *tree_sitter_posix_sed(void);
const TSLanguage *tree_sitter_posix_sed_ere(void);

#ifdef __cplusplus
}
#endif

#endif
