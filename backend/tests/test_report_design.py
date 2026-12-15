"""Spec 017: report design rules, checked on the seeded sample (no database).

The sample (tests/report_sample.py) has a long code answer, a picture
question with a table, an Arabic test, a test with no answer key and, in
``nvr20_report``, the real NVR-ADV shape: 20 picture questions without
feedback text. PDF tests need WeasyPrint with Pango and are skipped without it.
"""

import io
import re

import pytest

import report_sample as sample
from app.core.exceptions import ApiError
from app.services import assessment_report as service
from app.services import assessment_report_render as render
from test_assessment_report_render import (
    _data_text,
    _pdf_pages,
    anchor_pages,
    assert_anchor_rules,
    assert_clean_text,
)


@pytest.fixture(scope="module")
def weasy():
    try:
        return render._weasyprint()
    except ApiError:
        pytest.skip("WeasyPrint with Pango is not installed here")


@pytest.fixture(scope="module")
def images():
    return sample.images()


def _arabic_only() -> dict:
    data = sample.report("ar")
    data["sheets"] = [s for s in data["sheets"] if s["language"] == "ar"]
    data["tiles"] = [t for t in data["tiles"] if t["code"] == "AR-1"]
    data["review_notes"] = service._review_notes([], data["sheets"], "ar")
    return data


def _english_fixed_strings() -> list[str]:
    """Fixed English texts the renderer and the report service can print."""
    texts = []
    for table in (render.LABELS["en"], render.SHEET_LABELS["en"], service._NOTES["en"]):
        for key, value in table.items():
            arabic = {
                **render.LABELS["ar"],
                **render.SHEET_LABELS["ar"],
                **service._NOTES["ar"],
            }.get(key)
            if value == arabic:
                continue  # the same in both languages (the college name)
            # The fixed words around placeholders; short words are not distinctive.
            texts += [part.strip(" .,:;()") for part in re.split(r"\{[a-z_]+\}", value)]
    texts += list(service.FOOTER["en"].values())
    return sorted({t for t in texts if len(t) >= 8})


# ---- HTML ------------------------------------------------------------------------------


def test_html_has_no_external_url_and_embeds_fonts_and_logo(images):
    for html in (
        render.render_person_html(sample.report("en"), images),
        render.render_survey_html({"period": "2026-12", "dimension_labels": []}, None),
    ):
        assert not re.search(r"""(?:src|href)\s*=\s*["']?\s*(?:https?:|//)""", html, re.I)
        assert not re.search(r"url\(\s*['\"]?(?!data:)", html)
        assert html.count("@font-face") == 6
        assert 'src="data:image/png;base64,' in html  # the logo
        assert "⟦" not in html and "⟧" not in html


def test_keys_line_is_only_true(images):
    sheets = {s["code"]: s for s in render.person_context(sample.report("en"), images)["sheets"]}
    labels = render.SHEET_LABELS["en"]
    assert sheets["NVR-ADV"]["keys_line"] == labels["no_key"]
    assert sheets["NVR-ADV"]["keys_line"].startswith("This test has no answer key")
    assert sheets["QA-L2"]["keys_line"] == labels["some_keys"]
    assert sheets["VER-ADV"]["keys_line"] == labels["keys_shown"]


def test_mark_without_feedback_is_a_header_chip_not_a_box(images):
    html = render.render_person_html(sample.nvr20_report("en"), images)
    assert html.count('class="mfb"') == 0
    assert html.count('class="chip plain st-mark"') == 20
    assert '<bdi dir="ltr">1 / 1</bdi>' in html and '<bdi dir="ltr">0 / 1</bdi>' in html
    # With feedback text the box stays, with the mark in it.
    full = render.render_person_html(sample.report("en"), images)
    assert '<b dir="ltr">5 / 10</b>' in full and "Marker feedback" in full


def test_code_answers_are_monospace_and_prose_is_not(images):
    questions = render.person_context(sample.report("en"), images)["sheets"][0]["questions"]
    by_number = {q["n"]: q for q in questions}
    assert by_number[5]["code"] is True
    assert by_number[6]["code"] is False


def test_pictures_are_capped_at_35_percent_and_never_enlarged():
    cap = 0.35 * 259
    assert render.IMAGE_MAX_MM <= cap
    tall = render.image_entry(sample.png(700, 1400))
    small = render.image_entry(sample.png(120, 80))
    wide = render.image_entry(sample.png(2400, 600))
    width, height = render._image_box(tall, render.QUESTION_WIDTH_MM)
    assert height == pytest.approx(render.IMAGE_MAX_MM, abs=0.2)
    assert width / height == pytest.approx(0.5, abs=0.01)
    assert render._image_box(small, render.QUESTION_WIDTH_MM) == pytest.approx(
        (120 * 25.4 / 96, 80 * 25.4 / 96), abs=0.2
    )
    width, height = render._image_box(wide, render.QUESTION_WIDTH_MM)
    assert width == pytest.approx(render.QUESTION_WIDTH_MM, abs=0.2) and height < cap


def test_review_notes_are_one_line_per_test_and_reason(images):
    sheet = sample.nvr20_report("en")["sheets"][0]
    notes = service._review_notes([], [sheet], "en")
    assert len(notes) == 20
    lines = render.group_notes(notes, [sheet], "en")
    assert lines == [
        {
            "ref": "NVR-ADV",
            "kind": "no_key",
            "text": "all 20 questions have no answer key and were marked by a person",
        }
    ]
    some = [n for n in notes if n["item_number"] in (3, 5)]
    assert render.group_notes(some, [sheet], "en")[0]["text"] == (
        "questions 3 and 5 have no answer key and were marked by a person"
    )
    one = [n for n in notes if n["item_number"] == 7]
    assert render.group_notes(one, [sheet], "en")[0]["text"] == (
        "question 7 has no answer key and was marked by a person"
    )
    assert render.number_list([1, 2, 3, 4, 7, 9], "en") == "1–4, 7 and 9"
    assert render.number_list([1, 2, 3, 4, 7, 9], "ar") == "1–4، 7 و9"
    assert render.number_list([], "en") == ""


def test_more_than_six_note_lines_continue_on_the_overview_page(images):
    data = sample.report("en")
    data["review_notes"] = [
        {
            "kind": "awaiting",
            "attempt_id": f"a-{n}",
            "code": f"T{n}",
            "item_number": None,
            "text": "",
        }
        for n in range(9)
    ]
    context = render.person_context(data, images)
    assert len(context["notes"]) == 6 and len(context["notes_more"]) == 3
    html = render.render_person_html(data, images)
    assert "Review notes, continued" in html


# ---- PDF -------------------------------------------------------------------------------


def test_seeded_report_layout_rules(weasy, images):
    for language in ("en", "ar"):
        data = sample.report(language)
        pdf = render.render_person_pdf(data, images)
        anchors = anchor_pages(pdf)
        assert_anchor_rules(anchors)
        assert_clean_text(pdf, data)
        # The AI panel is whole on page 1; each overview row is whole on page 2.
        assert anchors["start-ai"] == anchors["end-ai"] == 1
        for attempt in sample.ATTEMPTS.values():
            assert anchors[f"start-row-{attempt[:8]}"] == anchors[f"end-row-{attempt[:8]}"] == 2
        # Each answer sheet starts on a new page after the overview.
        sheet_pages = [anchors[f"sheet-{a[:8]}"] for a in sample.ATTEMPTS.values()]
        assert len(set(sheet_pages)) == 4 and min(sheet_pages) >= 3


def test_pdf_embeds_the_fonts_and_the_logo(weasy, images):
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(render.render_person_pdf(sample.report("en"), images)))
    fonts, widths = set(), set()
    for page in reader.pages[:2]:
        resources = page["/Resources"]
        for font in (resources.get("/Font") or {}).values():
            font = font.get_object()
            descendant = font.get("/DescendantFonts")
            descriptor = (
                descendant[0].get_object()["/FontDescriptor"]
                if descendant
                else font.get("/FontDescriptor")
            )
            if descriptor and descriptor.get_object().get("/FontFile2"):
                fonts.add(str(font["/BaseFont"]))
        for image in (resources.get("/XObject") or {}).values():
            widths.add(int(image.get_object().get("/Width", 0)))
    assert any("Report-Sans" in name for name in fonts)
    assert 600 in widths  # the bundled logo, embedded, not fetched


def test_arabic_report_has_no_english_fixed_strings(weasy, images):
    data = _arabic_only()
    text = " ".join(" ".join(_pdf_pages(render.render_person_pdf(data, images))).split())
    given = _data_text(data)
    leaked = [t for t in _english_fixed_strings() if t in text and t not in given]
    assert leaked == []
    # (PDF text extraction returns Arabic in visual order, so check the HTML.)
    html = render.render_person_html(data, images)
    assert service.FOOTER["ar"]["confidentiality"] in html
    assert service.FOOTER["ar"]["disclaimer"] in html


def test_two_nvr_picture_questions_share_a_page(weasy, images):
    data = sample.nvr20_report("en")
    pdf = render.render_person_pdf(data, images)
    anchors = anchor_pages(pdf)
    assert_anchor_rules(anchors)
    pages = [anchors[f"start-q-{sample.ATTEMPTS['nvr'][:8]}-{n}"] for n in range(1, 21)]
    # After question 1 (under the title band) every page holds two picture questions.
    assert max(pages.count(page) for page in set(pages)) == 2
    assert len(_pdf_pages(pdf)) <= 14
