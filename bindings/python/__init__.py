from importlib.resources import files

from .binding import language_posix_sed, language_posix_sed_ere

HIGHLIGHTS_QUERY_POSIX_SED: str = (
    files(__package__)
    .joinpath("queries_posix_sed/highlights.scm")
    .read_text("utf-8")
)
HIGHLIGHTS_QUERY_POSIX_SED_ERE: str = (
    files(__package__)
    .joinpath("queries_posix_sed_ere/highlights.scm")
    .read_text("utf-8")
)

__all__ = [
    "HIGHLIGHTS_QUERY_POSIX_SED",
    "HIGHLIGHTS_QUERY_POSIX_SED_ERE",
    "language_posix_sed",
    "language_posix_sed_ere",
]
