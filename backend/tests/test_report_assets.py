"""Report fonts and logo (specs/017-report-design/contracts.md, "Assets")."""

from __future__ import annotations

import base64
import io
import re

import pytest
from PIL import Image

from app.services import report_assets


def test_font_face_css_has_six_inlined_truetype_faces():
    css = report_assets.font_face_css()

    rules = re.findall(r"@font-face\s*\{(.*?)\}", css, flags=re.S)
    assert len(rules) == 6
    faces = set()
    for rule in rules:
        family = re.search(r'font-family:\s*"([^"]+)"', rule).group(1)
        weight = int(re.search(r"font-weight:\s*(\d+)", rule).group(1))
        payload = re.search(r"url\(data:font/ttf;base64,([A-Za-z0-9+/=]+)\)", rule).group(1)
        assert base64.b64decode(payload)[:4] == b"\x00\x01\x00\x00"  # TrueType outlines
        has_range = (
            "unicode-range: U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF;"
            in rule
        )
        assert has_range == (family == "Report Arabic")
        faces.add((family, weight))
    assert faces == {
        ("Report Sans", 400),
        ("Report Sans", 600),
        ("Report Sans", 700),
        ("Report Arabic", 400),
        ("Report Arabic", 500),
        ("Report Arabic", 700),
    }


def test_inter_instances_are_static_and_keep_tabular_figures():
    from fontTools.ttLib import TTFont

    for name, weight in (("Inter-Regular", 400), ("Inter-SemiBold", 600), ("Inter-Bold", 700)):
        font = TTFont(report_assets.FONTS_DIR / f"{name}.ttf")
        assert font.flavor is None
        assert "fvar" not in font
        assert font["OS/2"].usWeightClass == weight
        assert "tnum" in {
            record.FeatureTag for record in font["GSUB"].table.FeatureList.FeatureRecord
        }


def test_logo_data_uri_is_a_wide_png():
    uri = report_assets.logo_data_uri()
    prefix = "data:image/png;base64,"
    assert uri.startswith(prefix)
    image = Image.open(io.BytesIO(base64.b64decode(uri[len(prefix) :])))
    assert image.format == "PNG"
    # A 128-colour palette PNG with transparency (about 30 KB, spec 017).
    assert image.mode in ("RGBA", "P")
    assert image.mode == "RGBA" or "transparency" in image.info
    assert image.width >= 600


def test_weasyprint_embeds_inter_and_tajawal():
    from app.core.exceptions import ApiError
    from app.services.assessment_report_render import render_pdf

    html = f"""<!DOCTYPE html><html><head><style>
{report_assets.font_face_css()}
body {{ font-family: "Report Sans", "Report Arabic", sans-serif; font-variant-numeric: tabular-nums; }}
.ar {{ font-family: "Report Arabic", "Report Sans"; }}
</style></head><body>
<p>Assessment report 2026: 87%</p>
<p><b>Bold heading</b></p>
<p class="ar" dir="rtl">تقرير التقييم</p>
</body></html>"""
    try:
        pdf = render_pdf(html)
    except ApiError as error:  # WeasyPrint's native libraries are missing on this machine.
        pytest.skip(str(error))

    from fontTools.ttLib import TTFont
    from pypdf import PdfReader

    # WeasyPrint names /BaseFont after the CSS family ("Report-Sans"), so the real font is
    # identified by the name table of the embedded font program (/FontFile2).
    base_fonts, embedded = set(), set()
    for page in PdfReader(io.BytesIO(pdf)).pages:
        fonts = page["/Resources"].get_object().get("/Font", {})
        for font in fonts.get_object().values():
            font = font.get_object()
            base_fonts.add(str(font["/BaseFont"]))
            descendant = (
                font["/DescendantFonts"][0].get_object() if "/DescendantFonts" in font else font
            )
            program = descendant["/FontDescriptor"].get_object()["/FontFile2"].get_object()
            embedded.add(TTFont(io.BytesIO(program.get_data()))["name"].getDebugName(6))
    assert any("Report-Sans" in name for name in base_fonts), base_fonts
    assert any("Report-Arabic" in name for name in base_fonts), base_fonts
    assert any("Inter" in name for name in embedded), embedded
    assert any("Tajawal" in name for name in embedded), embedded
