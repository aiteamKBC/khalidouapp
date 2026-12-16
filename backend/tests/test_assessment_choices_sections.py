"""Spec 020 agent A: choices A to H, letter-only options, and per-test section names.

Synthetic questions only. Expected values are taken from
specs/020-choices-and-remark/contracts.md sections 1 and 2, not from the code.
"""

import csv
import io
import re
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.core.hci_private import unseal
from app.domain.assessments import bank_rules
from app.domain.hci import projection
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_import as importer
from app.services import assessment_report_render as render
from test_assessment_bank import bank_api, choice_item, create, save_draft  # noqa: F401
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_import import docx, upload
from test_assessment_report_render import (
    ATTEMPT_EN,
    anchor_pages,
    english_sheet,
    images,
    report,
    weasy,  # noqa: F401
)
from test_assessment_station import (
    answer_sheet,
    approved_code,
    open_from_code,
    sign_in,
    start,
    station,
)
from test_hci_delivery import assigned, source
from test_hci_foundation import data, hci_api  # noqa: F401

LETTERS = "ABCDEFGH"
KEY_MESSAGE = "The key must be one of the question's option letters (A to H)."
PICTURE_MESSAGE = "Question {n}: options without text need a picture that shows them."
ASSET = "11111111-2222-4333-8444-555555555555"


# ---- publish rules -------------------------------------------------------------------


def question(count, *, ids=None, texts=None, picture=None, identity="Q1"):
    ids = ids or LETTERS[:count]
    texts = texts if texts is not None else [f"Option {letter}" for letter in ids]
    return {
        "original_id": identity,
        "prompt": "Synthetic question",
        "kind": "single_choice",
        "stimulus_asset_id": picture,
        "choices": [{"id": letter, "text": text} for letter, text in zip(ids, texts)],
    }


def problems_of(*items, keys=None):
    keys = keys if keys is not None else {item["original_id"]: "A" for item in items}
    return [
        problem["message"]
        for problem in bank_rules.publish_problems(
            items=list(items),
            passages=[],
            keys=keys,
            languages=["en"],
            track="exam",
            time_limit_minutes=20,
            marker_mode="auto",
            available_assets={ASSET},
        )
    ]


@pytest.mark.parametrize("count", [2, 5, 8])
def test_two_to_eight_options_lettered_in_order_publish(count):
    assert problems_of(question(count), keys={"Q1": LETTERS[count - 1]}) == []


@pytest.mark.parametrize("count", [1, 9])
def test_fewer_than_two_or_more_than_eight_options_block(count):
    ids = "ABCDEFGHI"[:count]
    messages = problems_of(question(count, ids=ids))
    assert "Question 1: a question has 2 to 8 options (A to H)." in messages


@pytest.mark.parametrize("ids", ["BA", "ABD", "abc", "ACDE"])
def test_ids_not_lettered_in_order_block(ids):
    messages = problems_of(question(len(ids), ids=ids), keys={"Q1": ids[0]})
    assert "Question 1: options must be lettered A, B, C ... in order." in messages


def test_empty_option_text_needs_the_question_picture():
    blank = ["", "", "", "", ""]
    second = question(5, texts=blank, identity="Q2")
    messages = problems_of(question(2), second)
    assert PICTURE_MESSAGE.format(n=2) in messages
    # One empty option out of several is enough to need the picture.
    some = question(3, texts=["One", "", "Three"])
    assert PICTURE_MESSAGE.format(n=1) in problems_of(some)
    # With the picture attached, letter-only options are fine (also in Arabic).
    pictured = question(5, texts=blank, picture=ASSET, identity="Q2")
    assert problems_of(question(2), pictured) == []
    arabic = bank_rules.publish_problems(
        items=[{**pictured, "prompt_ar": "سؤال"}],
        passages=[],
        keys={"Q2": "E"},
        languages=["en", "ar"],
        track="exam",
        time_limit_minutes=20,
        marker_mode="auto",
        available_assets={ASSET},
    )
    assert arabic == []


def test_options_with_their_own_pictures_publish_without_a_question_picture():
    pictured = question(3, texts=["", "", ""])
    pictured["choices"] = [{**choice, "stimulus_asset_id": ASSET} for choice in pictured["choices"]]
    assert pictured["stimulus_asset_id"] is None
    assert PICTURE_MESSAGE.format(n=1) not in problems_of(pictured)
    assert bank_rules.choice_problems(pictured, 1) == []
    # One option with neither text nor any picture still blocks.
    pictured["choices"][1] = {"id": "B", "text": ""}
    assert bank_rules.choice_problems(pictured, 1) == [PICTURE_MESSAGE.format(n=1)]


def test_key_outside_the_options_says_a_to_h_and_old_a_to_d_items_stay_valid():
    assert KEY_MESSAGE in problems_of(question(4), keys={"Q1": "E"})
    assert bank_rules.key_problem(question(8), "H") is None
    old = {
        "original_id": "Q1",
        "prompt": "p",
        "kind": "single_choice",
        "choices": [{"id": c, "text": c, "text_ar": c} for c in "ABCD"],
    }
    assert problems_of(old, keys={"Q1": "D"}) == []


# ---- spreadsheet and Word import -----------------------------------------------------


def eight_option_row(**extra):
    row = {
        "section": "Figures",
        "item_id": "F1",
        "kind": "single_choice",
        "prompt": "Which figure comes next?",
        "prompt_ar": "ما الشكل التالي؟",
        "answer": "h",
    }
    for letter in "abcdefgh":
        row[f"choice_{letter}"] = f"Figure {letter.upper()}"
        row[f"choice_{letter}_ar"] = f"شكل {letter.upper()}"
    row.update(extra)
    return row


def csv_of(rows, columns=None) -> bytes:
    columns = columns or importer.COLUMNS
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for row in rows:
        writer.writerow([row.get(name, "") for name in columns])
    return buffer.getvalue().encode("utf-8")


def test_csv_reads_eight_options_with_arabic_and_letter_only_gaps():
    blank = ("choice_c", "choice_c_ar", "choice_f_ar", "choice_g", "choice_g_ar")
    gap = eight_option_row(item_id="F2", answer="F", choice_h="", choice_h_ar="")
    gap.update(dict.fromkeys(blank, ""))
    parsed = importer.read_spreadsheet("x.csv", csv_of([eight_option_row(), gap]))
    assert parsed.problems == []
    first, second = parsed.items
    assert [c["id"] for c in first["choices"]] == list(LETTERS)
    assert first["choices"][7] == {
        "id": "H",
        "text": "Figure H",
        "text_ar": "شكل H",
        "stimulus_asset_id": None,
    }
    # Options run to the last filled column (F); C is a letter-only option.
    assert [c["id"] for c in second["choices"]] == list("ABCDEF")
    assert second["choices"][2]["text"] == "" and second["choices"][2]["text_ar"] == ""
    assert {k: v["answer"] for k, v in parsed.keys.items()} == {"F1": "H", "F2": "F"}


def test_old_a_to_d_file_imports_as_before():
    columns = ["section", "item_id", "kind", "prompt", "prompt_ar"]
    columns += [f"choice_{c}" for c in "abcd"] + [f"choice_{c}_ar" for c in "abcd"]
    columns += ["answer", "rationale"]
    row = {
        "section": "Logic",
        "item_id": "L1",
        "kind": "single_choice",
        "prompt": "Pick B",
        "answer": "b",
        **{f"choice_{c}": c for c in "abcd"},
        **{f"choice_{c}_ar": f"ع{c}" for c in "abcd"},
    }
    parsed = importer.read_spreadsheet("old.csv", csv_of([row], columns))
    assert parsed.problems == []
    assert [(c["id"], c["text"], c["text_ar"]) for c in parsed.items[0]["choices"]] == [
        ("A", "a", "عa"),
        ("B", "b", "عb"),
        ("C", "c", "عc"),
        ("D", "d", "عd"),
    ]
    assert parsed.keys["L1"]["answer"] == "B"


def test_xlsx_reads_eight_options_with_arabic():
    from test_assessment_import import xlsx_with_shared_strings

    columns = ["item_id", "kind", "prompt"]
    columns += [f"choice_{c}" for c in "abcdefgh"] + [f"choice_{c}_ar" for c in "abcdefgh"]
    columns += ["answer"]
    row = eight_option_row()
    parsed = importer.read_spreadsheet(
        "book.xlsx", xlsx_with_shared_strings([columns, [row.get(c, "") for c in columns]])
    )
    assert parsed.problems == []
    choices = parsed.items[0]["choices"]
    assert [c["id"] for c in choices] == list(LETTERS)
    assert [c["text_ar"] for c in choices][-1] == "شكل H"
    assert parsed.keys["F1"]["answer"] == "H"


def test_import_reports_an_answer_letter_with_no_option(bank_api):  # noqa: F811
    b = bank_api
    short = {
        "item_id": "S1",
        "kind": "single_choice",
        "prompt": "Four options only",
        **{f"choice_{c}": c for c in "abcd"},
        "answer": "F",
    }
    response = upload(
        b,
        "/imports/spreadsheet",
        "lead",
        {"file": ("eight.csv", csv_of([eight_option_row(), short]), "text/csv")},
        {"code": "IMP-08", "title": "Eight options", "track": "exam", "kind": "exam"},
    )
    result = data(response, 201)
    assert result["item_count"] == 2 and result["key_count"] == 1
    assert {"row": 3, "item_id": "S1", "message": KEY_MESSAGE} in result["problems"]
    test = data(b.call("GET", f"/bank/{result['instrument_id']}", "lead"))
    items = {item["original_id"]: item for item in test["current_version"]["items"]}
    assert [c["id"] for c in items["F1"]["choices"]] == list(LETTERS)
    assert [c["id"] for c in items["S1"]["choices"]] == list("ABCD")


def test_templates_and_guide_say_a_to_h(bank_api):  # noqa: F811
    for letter in "abcdefgh":
        assert f"choice_{letter}" in importer.COLUMNS
        assert f"choice_{letter}_ar" in importer.COLUMNS
    # Spec 021 adds label_1..label_10 and their Arabic columns (56 in all).
    assert len(importer.COLUMNS) == 56
    header = importer.template_csv().decode("utf-8-sig").strip()
    assert header == ",".join(importer.COLUMNS)
    assert importer._xlsx_rows(importer.template_xlsx()) == [importer.COLUMNS]
    guide = dict(importer.GUIDE)
    assert "A-H" in guide["choice_a..choice_h"] and "picture" in guide["choice_a..choice_h"]
    assert "A-H" in guide["answer"]
    response = bank_api.call("GET", "/imports/template.csv", "hr")
    assert "choice_h_ar" in response.content.decode("utf-8-sig")


def eight_option_paper():
    english = "; ".join(f"{letter}. option {letter.lower()}" for letter in LETTERS)
    arabic = "؛ ".join(f"{letter}. خيار {letter}" for letter in LETTERS)
    return [
        "Synthetic figures paper",
        "FIG01 Which figure comes next?",
        "أي شكل يأتي بعد ذلك؟",
        english,
        arabic,
        "FIG02 Two options",
        "A. yes; B. no",
        "FIG03 Out of order",
        "A. one; B. two; D. four",
        "FIG04 Nine options",
        "; ".join(f"{letter}. x" for letter in "ABCDEFGHI"),
        "Administrator guide",
    ]


def test_word_reads_two_to_eight_options_in_order():
    keys = docx(["Assessor"], [[["ID", "Key", "Why"], ["FIG01", "H", "r"], ["FIG02", "B", "r"]]])
    parsed = importer.parse_word("FIG - Synthetic figures.docx", docx(eight_option_paper()), keys)
    by_id = {item["original_id"]: item for item in parsed.items}
    assert set(by_id) == {"FIG01", "FIG02"}
    assert [c["id"] for c in by_id["FIG01"]["choices"]] == list(LETTERS)
    assert by_id["FIG01"]["choices"][7]["text"] == "option h"
    assert by_id["FIG01"]["choices"][7]["text_ar"] == "خيار H"
    assert [c["id"] for c in by_id["FIG02"]["choices"]] == ["A", "B"]
    refused = {p["item_id"]: p["message"] for p in parsed.problems if p.get("item_id")}
    message = "This question needs 2 to 8 options lettered A to H in order."
    assert refused == {"FIG03": message, "FIG04": message}
    assert {k: v["answer"] for k, v in parsed.keys.items()} == {"FIG01": "H", "FIG02": "B"}
    # Generated instructions name the real last letter.
    assert "A to H" in parsed.instructions and "A إلى H" in parsed.instructions_ar


# ---- report (spec 017 renderer) ------------------------------------------------------


def eight_choice_sheet(letter_only=False):
    sheet = english_sheet(3)
    item = sheet["items"][1]
    item.update(
        choices=[
            {
                "id": letter,
                "text": "" if letter_only else f"Option {letter}",
                "stimulus_asset_id": None,
            }
            for letter in LETTERS
        ],
        answer="G",
        correct_answer="H",
        outcome="wrong",
    )
    return sheet


def test_report_shows_eight_options_and_letter_only_rows():
    four = render.person_context(report(sheets=[english_sheet(3)]), images())
    eight = render.person_context(report(sheets=[eight_choice_sheet()]), images())
    plain = render.person_context(report(sheets=[eight_choice_sheet(True)]), images())
    q4, q8, q0 = (view["sheets"][0]["questions"][1] for view in (four, eight, plain))
    assert [c["id"] for c in q8["choices"]] == list(LETTERS)
    # The height estimate counts every option row (7 mm each).
    assert q8["estimate_mm"] - q4["estimate_mm"] == 4 * 7
    assert q8["tall"] is False
    picked = {c["id"]: c["cls"] for c in q0["choices"]}
    assert picked["G"] == "is-wrong" and picked["H"] == "is-key"
    html = render.render_person_html(report(sheets=[eight_choice_sheet(True)]), images())
    block = html.split(f'data-block="q-{ATTEMPT_EN[:8]}-2"')[1].split("</section>")[0]
    assert len(re.findall(r'<span class="id">[A-H]</span>', block)) == 8
    assert 'data-picked="true" data-key="false"' in block
    assert 'data-picked="false" data-key="true"' in block


def test_report_pdf_keeps_an_eight_option_question_on_one_page(weasy):  # noqa: F811
    sheet = english_sheet(12)
    for item in sheet["items"]:
        item["choices"] = [
            {"id": letter, "text": f"Option {letter}", "stimulus_asset_id": None}
            for letter in LETTERS
        ]
    pdf = render.render_person_pdf(report(sheets=[sheet]), images())
    anchors = anchor_pages(pdf)
    block = f"q-{ATTEMPT_EN[:8]}-"
    for n in range(1, 13):
        assert anchors[f"start-{block}{n}"] == anchors[f"end-{block}{n}"], n


# ---- section names per test ----------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "track", "shown"),
    [
        ("exam", "exam", True),
        ("reasoning", "exam", True),
        ("conduct", "open", True),
        ("questionnaire", "open", False),
        ("staff_survey", "open", False),
        ("checkin", "open", False),
        ("wellbeing", "open", False),
    ],
)
def test_new_tests_default_show_sections_by_kind(bank_api, kind, track, shown):  # noqa: F811
    b = bank_api
    test = create(b, "hr", code=f"SEC-{kind[:4].upper()}", track=track, assessment_kind=kind)
    assert test["show_sections"] is shown
    listed = data(b.call("GET", f"/bank?search=SEC-{kind[:4].upper()}", "hr"))
    assert [row["show_sections"] for row in listed] == [shown]


def test_patch_sets_show_sections_and_kind_change_keeps_it(bank_api):  # noqa: F811
    b = bank_api
    test = create(b, "lead", code="SEC-PATCH")
    assert test["show_sections"] is True
    test = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": test["revision"], "show_sections": False},
        )
    )
    assert test["show_sections"] is False
    test = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": test["revision"], "assessment_kind": "reasoning"},
        )
    )
    assert test["show_sections"] is False
    stale = b.call(
        "PATCH",
        f"/bank/{test['instrument_id']}",
        "lead",
        json={"expected_revision": 1, "show_sections": True},
    )
    assert stale.status_code == 409


def test_preview_hides_section_names_when_off(bank_api):  # noqa: F811
    b = bank_api
    test = create(b, "lead", code="SEC-PREV")
    test = data(save_draft(b, test, "lead", [choice_item("Q1"), choice_item("Q2", "Maths")]))
    test = data(b.call("GET", f"/bank/{test['instrument_id']}", "lead"))
    shown = data(b.call("GET", f"/bank/{test['instrument_id']}/preview", "lead"))
    assert [item["section"] for item in shown["items"]] == ["Logic", "Maths"]
    data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": test["revision"], "show_sections": False},
        )
    )
    hidden = data(b.call("GET", f"/bank/{test['instrument_id']}/preview", "lead"))
    for item in hidden["items"]:
        assert (item["section"], item["section_ar"], item["section_en"]) == ("", "", "")
    assert [item["original_id"] for item in hidden["items"]] == ["Q1", "Q2"]


def test_projection_blanks_all_three_section_fields():
    item = {
        "original_id": "Q1",
        "prompt": "p",
        "prompt_ar": "س",
        "kind": "scale",
        "scale_min": 1,
        "scale_max": 10,
        "section": "Logic",
        "section_ar": "منطق",
    }
    shown = projection.employee_item(item, "ar")
    assert (shown["section"], shown["section_en"]) == ("منطق", "Logic")
    hidden = projection.employee_item(item, "ar", show_sections=False)
    assert (hidden["section"], hidden["section_ar"], hidden["section_en"]) == ("", "", "")
    # The input item (what scoring reads) is never changed.
    assert item["section"] == "Logic" and item["section_ar"] == "منطق"
    # A letter-only option needs no Arabic for Arabic to be offered.
    letters = {
        "original_id": "Q2",
        "prompt": "p",
        "prompt_ar": "س",
        "kind": "single_choice",
        "choices": [{"id": "A", "text": ""}, {"id": "B", "text": "", "text_ar": ""}],
    }
    assert projection.available_languages("FIG", [letters]) == ["en", "ar"]


def _with_sections(h, english, arabic):
    """New source versions get these sections (so scoring is reviewed for them)."""
    plain = h.request

    def request(method, path, actor="owner", **kwargs):
        body = kwargs.get("json")
        if method == "POST" and path.endswith("/versions") and body and body.get("items"):
            body["items"] = [
                {**item, "section": english, "section_ar": arabic} for item in body["items"]
            ]
        return plain(method, path, actor, **kwargs)

    h.request = request
    return plain


def _set_show(h, instrument_id, value):
    with h.factory() as db:
        db.get(HciInstrument, UUID(str(instrument_id))).show_sections = value
        db.commit()


@pytest.mark.parametrize("shown", [False, True])
def test_exam_station_packet_follows_show_sections_and_scoring_keeps_them(exam, shown):  # noqa: F811
    h = exam
    plain = _with_sections(h, "Logic", "منطق")
    one = paper(h, f"PY-S{int(shown)}", level=1, bilingual=True)
    h.request = plain
    _set_show(h, one, shown)
    _, code = approved_code(h, "visible", one)
    token = sign_in(h)
    intro = open_from_code(h, token, code)
    started = start(h, token, intro, "ar")
    for item in started["items"]:
        if shown:
            assert (item["section"], item["section_en"]) == ("منطق", "Logic")
        else:
            assert (item["section"], item["section_ar"], item["section_en"]) == ("", "", "")
    assert [item["original_id"] for item in started["items"]] == ["Q1", "Q2", "Q3", "Q4", "Q5"]
    with h.factory() as db:
        attempt = db.scalar(
            select(HciAssignment)
            .options(undefer(HciAssignment.encrypted_form))
            .where(HciAssignment.id == UUID(intro["attempt_id"]))
        )
        packet = unseal(attempt.encrypted_form, attempt.company_id, attempt.id, "form")
    # The sealed form used for scoring keeps the real sections either way.
    assert packet["show_sections"] is shown
    assert {item["section"] for item in packet["items"]} == {"Logic"}
    answers = {"Q1": "A", "Q2": "B", "Q3": "A", "Q4": "D", "Q5": "0.75"}
    done = station(
        h,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": answers, "flags": [], "expected_revision": started["revision"]},
    )
    assert done.status_code == 200, done.text
    rows = answer_sheet(h, intro["attempt_id"])["items"]
    assert {row["section"] for row in rows} == {"Logic"}
    # Same marks whatever the setting: keys are A, B, C, D, 0.75, so only Q3 is wrong.
    assert [row["outcome"] for row in rows] == ["correct", "correct", "wrong", "correct", "correct"]


def _open_track_form(h, assignment_id):
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment)
            .options(undefer(HciAssignment.encrypted_form))
            .where(HciAssignment.id == UUID(assignment_id))
        )
        return row, unseal(row.encrypted_form, row.company_id, row.id, "form")


@pytest.mark.parametrize("shown", [False, True])
def test_open_track_packet_freezes_show_sections_at_start(hci_api, monkeypatch, shown):  # noqa: F811
    from app.core.config import settings
    from test_hci_delivery import assert_public_part_has_no_scoring_material

    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    h = hci_api
    plain = _with_sections(h, "Orientation", "توجه")
    version = source(h, code="PCO", bilingual=True)
    h.request = plain
    _c, a, me = assigned(h, version=version)
    _set_show(h, version["instrument_id"], shown)
    started = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    assert started["status"] == "in_progress"
    row, packet = _open_track_form(h, a["id"])
    assert packet["show_sections"] is shown
    # The public fingerprint still covers the frozen form (rules excluded).
    assert_public_part_has_no_scoring_material(packet, row.form_sha256)

    def sections(view):
        return {
            (item["section"], item.get("section_ar", ""), item.get("section_en", ""))
            for item in view["items"]
        }

    expected = {("Orientation", "", "")} if shown else {("", "", "")}
    before = data(me("GET", "/" + a["id"]))
    assert sections(before) == expected
    # HR flips the setting mid-attempt: the person's packet does not change.
    _set_show(h, version["instrument_id"], not shown)
    after = data(me("GET", "/" + a["id"]))
    assert sections(after) == expected
    assert after["items"] == before["items"]
    assert _open_track_form(h, a["id"])[1]["show_sections"] is shown
    # Scoring still groups by the real dimension: (6 + 7 + 8 + 8) / 4 = 7.25 -> 7.3.
    answers = {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3}
    saved = data(
        me(
            "PUT",
            f"/{a['id']}/answers",
            json={"expected_revision": after["revision"], "answers": answers},
        )
    )
    submitted = data(
        me(
            "POST",
            f"/{a['id']}/submit",
            json={"expected_revision": saved["revision"], "answers": answers},
        )
    )
    assert submitted["status"] == "submitted"
    result = data(me("GET", "/" + a["id"]))
    assert result["result"]["dimensions"]["Orientation"]["score"] == 7.3


def test_survey_form_blanks_sections_when_off(hci_api, monkeypatch):  # noqa: F811
    from app.core.config import settings
    from test_assessment_survey import answer, open_survey
    from test_assessment_survey import me as portal

    monkeypatch.setattr(settings, "assessments_enabled", True)
    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    h = hci_api
    _with_sections(h, "Orientation", "توجه")
    open_survey(h, monkeypatch)
    with h.factory() as db:
        by_code = dict(
            db.execute(
                select(HciInstrument.code, HciInstrument.id).where(
                    HciInstrument.company_id == h.company_id,
                    HciInstrument.code.in_(["JS", "PU"]),
                )
            ).all()
        )
    _set_show(h, by_code["JS"], False)
    _set_show(h, by_code["PU"], True)
    form = data(portal(h, "GET", "/survey/current"))
    sections = {section["instrument_code"]: section["items"] for section in form["sections"]}
    assert all(
        (item["section"], item["section_ar"], item["section_en"]) == ("", "", "")
        for item in sections["JS"]
    )
    assert {item["section"] for item in sections["PU"]} == {"Orientation"}
    assert [item["original_id"] for item in sections["JS"]] == ["Q1", "Q2", "Q3", "Q4"]
    answer(h, {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3})


def test_hidden_sections_also_blank_the_legacy_dimension_label():
    from app.domain.hci.projection import employee_item

    item = {
        "id": "Q1",
        "prompt": "Synthetic",
        "kind": "likert",
        "section": "Focus",
        "section_ar": "التركيز",
        "dimension": "Focus",
    }
    hidden = employee_item(item, "en", show_sections=False)
    assert hidden["section"] == hidden["section_ar"] == hidden.get("section_en", "") == ""
    assert hidden.get("dimension", "") == ""
    shown = employee_item(item, "en", show_sections=True)
    assert shown["section"] == "Focus"
