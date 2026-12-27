"""Neutralize dangerous markdown links in user text without altering anything else.

Text is stored exactly as typed, so code such as `Vec<String>` or `a < b` survives. This is
safe only because clients render it as text: the frontend builds React nodes and links only
http(s) URLs. Never insert stored text into a page as raw HTML without escaping it first.
"""

import html
import re
from urllib.parse import unquote

_MD_LINK_RE = re.compile(r"\[([^\]]*)\]\(([^)]+)\)")
_DANGEROUS_SCHEMES = ("javascript:", "vbscript:", "data:")


def _is_dangerous_url(raw_url: str) -> bool:
    decoded = html.unescape(unquote(raw_url))
    compact = re.sub(r"[\s\x00-\x1f]+", "", decoded).lower()
    return compact.startswith(_DANGEROUS_SCHEMES)


def sanitize_markdown(raw_text: str) -> str:
    """Block markdown links with executable URL schemes and trim surrounding whitespace."""
    if not raw_text:
        return ""

    def _replace_link(match: re.Match) -> str:
        if _is_dangerous_url(match.group(2)):
            return f"[{match.group(1)}](#blocked)"
        return match.group(0)

    return _MD_LINK_RE.sub(_replace_link, raw_text).strip()
