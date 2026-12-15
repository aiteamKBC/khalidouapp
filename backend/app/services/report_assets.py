"""Fonts and logo of the printed report as data URIs (specs/017-report-design/contracts.md, "Assets").

Pure file reads from ``app/templates/reports/assets``, cached for the life of the process.
"""

from __future__ import annotations

import base64
from functools import lru_cache
from pathlib import Path

ASSETS_DIR = Path(__file__).resolve().parent.parent / "templates" / "reports" / "assets"
FONTS_DIR = ASSETS_DIR / "fonts"

ARABIC_UNICODE_RANGE = "U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF"

# (family, weight, file name, unicode-range or None)
_FONT_FACES: tuple[tuple[str, int, str, str | None], ...] = (
    ("Report Sans", 400, "Inter-Regular.ttf", None),
    ("Report Sans", 600, "Inter-SemiBold.ttf", None),
    ("Report Sans", 700, "Inter-Bold.ttf", None),
    ("Report Arabic", 400, "Tajawal-Regular.ttf", ARABIC_UNICODE_RANGE),
    ("Report Arabic", 500, "Tajawal-Medium.ttf", ARABIC_UNICODE_RANGE),
    ("Report Arabic", 700, "Tajawal-Bold.ttf", ARABIC_UNICODE_RANGE),
)


def _base64(path: Path) -> str:
    return base64.b64encode(path.read_bytes()).decode("ascii")


@lru_cache(maxsize=1)
def font_face_css() -> str:
    """The report's ``@font-face`` rules, each font inlined as ``data:font/ttf;base64``."""
    rules = []
    for family, weight, file_name, unicode_range in _FONT_FACES:
        lines = [
            "@font-face {",
            f'  font-family: "{family}";',
            "  font-style: normal;",
            f"  font-weight: {weight};",
            f'  src: url(data:font/ttf;base64,{_base64(FONTS_DIR / file_name)}) format("truetype");',
        ]
        if unicode_range:
            lines.append(f"  unicode-range: {unicode_range};")
        lines.append("}")
        rules.append("\n".join(lines))
    return "\n".join(rules) + "\n"


@lru_cache(maxsize=1)
def logo_data_uri() -> str:
    """The Khaliduo logo (cropped PNG) as ``data:image/png;base64,...``."""
    return f"data:image/png;base64,{_base64(ASSETS_DIR / 'logo.png')}"
