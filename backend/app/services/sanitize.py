"""Markdown and HTML sanitization helpers to prevent XSS in task descriptions and comments."""

import html
import re
from urllib.parse import unquote

_DANGEROUS_BLOCK_RE = re.compile(
    r"<\s*(script|style|iframe|object|embed|svg|math|form)\b[^>]*>.*?<\s*/\s*\1\s*>",
    re.IGNORECASE | re.DOTALL,
)
_TAG_RE = re.compile(r"<[^>]+>")
_MD_LINK_RE = re.compile(r"\[([^\]]*)\]\(([^)]+)\)")


def _is_safe_url(raw_url: str) -> bool:
    decoded = html.unescape(unquote(raw_url or ""))
    compact = re.sub(r"[\s\x00-\x1f]+", "", decoded).lower()
    if compact.startswith(("https://", "http://")):
        return True
    if compact.startswith("/") and not compact.startswith("//"):
        return True
    return False


def sanitize_markdown(raw_text: str) -> str:
    """Strip executable HTML/tags and dangerous URL schemes while preserving safe markdown."""
    if not raw_text:
        return ""
    cleaned = _DANGEROUS_BLOCK_RE.sub("", raw_text)
    cleaned = _TAG_RE.sub("", cleaned)

    def _replace_link(match: re.Match) -> str:
        label = match.group(1)
        url = match.group(2).strip()
        if _is_safe_url(url):
            return f"[{label}]({url})"
        return f"[{label}](#blocked)"

    cleaned = _MD_LINK_RE.sub(_replace_link, cleaned)
    # Strip bare javascript:/vbscript:/data: mentions outside markdown links
    cleaned = re.sub(r"(?i)\b(javascript|vbscript|data)\s*:", "", cleaned)
    return cleaned.strip()
