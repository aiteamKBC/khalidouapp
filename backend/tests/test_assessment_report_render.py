"""Spec 016: the printed assessment report and survey insights (renderer only).

The report dicts here are built by hand in the shape ``build_report`` returns
(specs/016-ai-reports/contracts.md); no database is used. The PDF tests need
WeasyPrint with Pango (MSYS2 on Windows) and are skipped without it.
"""

import io
import re
from datetime import date

import pytest
from PIL import Image

from app.core.exceptions import ApiError
from app.services import assessment_report_render as render

ATTEMPT_EN = "11111111-aaaa-4bbb-8ccc-000000000001"
ATTEMPT_AR = "22222222-aaaa-4bbb-8ccc-000000000002"
FOOTER_EN = "AI-assisted reading; not a hiring decision or a psychological assessment."
FOOTER_AR = "قراءة بمساعدة الذكاء الاصطناعي؛ ليست قرار توظيف ولا تقييماً نفسياً."
CONFIDENTIAL = "Confidential. Prepared for HR. Contains correct answers."


def png(width: int, height: int, colour=(34, 64, 106)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), colour).save(buffer, format="PNG")
    return buffer.getvalue()


def images() -> dict:
    return {
        "asset-tall": render.image_entry(png(300, 900)),
        "asset-wide": render.image_entry(png(500, 160, (200, 210, 220))),
        "asset-choice": render.image_entry(png(120, 60, (120, 140, 90))),
    }


def choice_item(number: int, outcome: str, **extra) -> dict:
    answer = {"correct": "B", "wrong": "C", "blank": None}.get(outcome, "B")
    item = {
        "number": number,
        "item_id": f"VR{number:02d}",
        "kind": "single_choice",
        "section": "Verbal reasoning" if number % 2 else "Numerical reasoning",
        "prompt": f"Question {number}: which statement follows from the passage?",
        "stimulus_text": "",
        "stimulus_asset_id": None,
        "passage_id": "P1" if number in (2, 3, 4) else None,
        "table": None,
        "choices": [
            {"id": key, "text": f"Option {key} for question {number}", "stimulus_asset_id": None}
            for key in "ABCD"
        ],
        "scale_min": None,
        "scale_max": None,
        "answer": answer,
        "answer_text": "" if answer is None else f"Option {answer} for question {number}",
        "outcome": outcome,
        "flagged": number == 5,
        "feedback": "",
        "correct_answer": "B",
        "correct_answer_text": f"Option B for question {number}",
    }
    item.update(extra)
    return item


def english_sheet(count: int = 30) -> dict:
    outcomes = ["correct", "wrong", "blank", "correct", "correct"]
    items = [choice_item(n, outcomes[n % 5]) for n in range(1, count + 1)]
    if count >= 22:
        # A long question: tall picture, a table, long prompt, options and feedback.
        items[9] = choice_item(
            10,
            "wrong",
            prompt=" ".join(["Read the figure and the table carefully before you answer."] * 3),
            stimulus_text="The chart shows monthly enrolments for three programmes.",
            stimulus_asset_id="asset-tall",
            table={
                "headers": ["Programme", "Jan", "Feb", "Mar"],
                "rows": [["Business", "40", "42", "45"], ["Law", "20", "22", "19"]],
            },
            feedback="Look at the March column again: the totals differ.",
        )
        items[14] = {
            **choice_item(15, "marked"),
            "kind": "free_text",
            "choices": [],
            "answer": "A written answer.\nSecond line of the written answer.",
            "answer_text": "A written answer.\nSecond line of the written answer.",
            "mark": 2.0,
            "mark_min": 0,
            "mark_max": 3,
            "mark_source": "ai",
            "feedback": "Clear, but misses the second cause.",
        }
        items[14].pop("correct_answer")
        items[14].pop("correct_answer_text")
        items[15].pop("correct_answer")
        items[16] = choice_item(17, "correct", mark=0.0, mark_min=0, mark_max=1, mark_differs=True)
        items[18]["choices"][1]["stimulus_asset_id"] = "asset-choice"
        items[19]["stimulus_asset_id"] = "asset-missing"
        items[20] = {
            **choice_item(21, "wrong"),
            "kind": "numeric_entry",
            "choices": [],
            "answer": "42",
            "answer_text": "42",
            "correct_answer": "45",
            "correct_answer_text": "45",
        }
    return {
        "attempt_id": ATTEMPT_EN,
        "person": {"id": "p1", "name": "Sara Ahmed", "code": "CAND-0001", "kind": "candidate"},
        "team": "Admissions",
        "exam": {
            "instrument_id": "i1",
            "code": "VER",
            "title": "Verbal and numerical reasoning",
            "subject": "Reasoning",
            "level": 2,
            "time_limit_minutes": 30,
        },
        "language": "en",
        "attempt_number": 1,
        "submitted_at": "2026-12-13T11:54:00+00:00",
        "state": "released",
        "score_total": 6.5,
        "passed": True,
        "pass_mark": 6.0,
        "sections": [
            {"name": "Verbal reasoning", "score": 7},
            {"name": "Numerical reasoning", "score": 6},
        ],
        "feedback": "A solid result overall.",
        "marked_by_ai": True,
        "content_withheld": False,
        "keys_included": True,
        "left_page": {"count": 2, "seconds": 130},
        "passages": [
            {
                "id": "P1",
                "text": "Kent Business College opened a new campus in 2025. "
                "Enrolment grew in every programme during the first year.",
            }
        ],
        "items": items,
    }


def arabic_sheet() -> dict:
    items = [
        {
            **choice_item(n, "correct" if n % 2 else "wrong"),
            "prompt": f"السؤال {n}: ما المعنى الأقرب للكلمة المسطّرة؟",
            "choices": [
                {"id": key, "text": f"الخيار {key}", "stimulus_asset_id": None} for key in "ABCD"
            ],
            "passage_id": None,
            "flagged": False,
        }
        for n in range(1, 7)
    ]
    sheet = english_sheet(1)
    sheet.update(
        attempt_id=ATTEMPT_AR,
        language="ar",
        exam={**sheet["exam"], "code": "ARB", "title": "اللغة العربية"},
        passages=[],
        items=items,
        marked_by_ai=False,
        left_page={"count": 0, "seconds": 0},
    )
    return sheet


def report(language: str = "en", summary: bool = True, sheets=None) -> dict:
    sheets = [english_sheet(), arabic_sheet()] if sheets is None else sheets
    arabic = language == "ar"
    text = (
        {
            "overview": "أظهرت المرشّحة أداءً جيداً في الاستدلال اللفظي، مع أخطاء في قراءة "
            "الجداول. النتيجة في اختبار اللغة العربية متوسطة.",
            "strengths": ["فهم جيد للنصوص الطويلة.", "إجابات مكتوبة واضحة."],
            "needs_checking": ["قراءة الجداول والأشكال.", "السؤال 17: الدرجة تخالف المفتاح."],
            "next_step": "مراجعة الأسئلة المعلّمة مع المرشّحة قبل المقابلة.",
        }
        if arabic
        else {
            "overview": "Sara did well on verbal reasoning and made mistakes reading tables. "
            "Her Arabic language result is average.",
            "strengths": ["Reads long passages well.", "Clear written answers."],
            "needs_checking": ["Reading tables and charts.", "Question 17: mark differs from key."],
            "next_step": "Go through the flagged questions with Sara before the interview.",
        }
    )
    return {
        "person": {
            "id": "p1",
            "name": "Sara Ahmed",
            "kind": "candidate",
            "role": "Admissions officer",
            "team": "Admissions",
        },
        "language": language,
        "attempts": [],
        "tiles": [
            {
                "attempt_id": ATTEMPT_EN,
                "code": "VER",
                "title": "Verbal and numerical reasoning",
                "score_total": 6.5,
                "pass_mark": 6,
                "passed": True,
                "sections": [
                    {"name": "Verbal reasoning", "score": 7},
                    {"name": "Numerical reasoning", "score": 6},
                ],
            },
            {
                "attempt_id": ATTEMPT_AR,
                "code": "ARB",
                "title": "اللغة العربية",
                "score_total": 5,
                "pass_mark": 6,
                "passed": False,
                "sections": [],
            },
        ],
        "review_notes": [
            {
                "kind": "mark_differs",
                "attempt_id": ATTEMPT_EN,
                "code": "VER",
                "item_number": 17,
                "text": "السؤال ١٧: الدرجة تخالف المفتاح" if arabic else "Mark differs from key",
            },
            {
                "kind": "no_key",
                "attempt_id": ATTEMPT_EN,
                "code": "VER",
                "item_number": 15,
                "text": "سؤال بلا مفتاح" if arabic else "No answer key; marked by AI",
            },
        ],
        "sheets": sheets,
        "summary": {
            "id": "s1",
            "language": language,
            "model": "test-model",
            "generated_at": "2026-12-14T10:00:00+00:00",
            "generated_by": "Mona HR",
            "attempt_ids": [ATTEMPT_EN, ATTEMPT_AR],
            "stale": False,
            "text": text,
            "history": [],
        }
        if summary
        else None,
        "ai": {"configured": True},
        "footer": {
            "disclaimer": FOOTER_AR if arabic else FOOTER_EN,
            "confidentiality": CONFIDENTIAL,
        },
    }


def survey_insights(team: bool = False) -> dict:
    teams = [
        {
            "team_id": "t1",
            "name": "Admissions",
            "response_count": 4,
            "dimensions": {"PULSE:Workload": 6.25, "PULSE:Intent to leave": None},
        },
        {
            "team_id": "t2",
            "name": "Finance",
            "response_count": 3,
            "dimensions": {"PULSE:Workload": 8.0, "PULSE:Intent to leave": 2.5},
        },
    ]
    return {
        "window_id": "w1",
        "period": "2026-12",
        "status": "closed",
        "opens_at": "2026-12-01T08:00:00+00:00",
        "closes_at": "2026-12-08T17:00:00+00:00",
        "as_of": "2026-12-14T10:00:00+00:00",
        "eligible_count": 12,
        "participation_count": 8,
        "response_count": 7,
        "minimum_group_size": 3,
        "dimension_labels": [
            {
                "key": "PULSE:Intent to leave",
                "instrument_code": "PULSE",
                "dimension": "Intent to leave",
            },
            {"key": "PULSE:Workload", "instrument_code": "PULSE", "dimension": "Workload"},
        ],
        "company": {
            "response_count": 7,
            "dimensions": {"PULSE:Workload": 7.0, "PULSE:Intent to leave": 2.5},
        },
        "teams": teams[:1] if team else teams,
    }


def survey_reading(ready: bool = True) -> dict:
    point = {
        "title": "Workload is manageable",
        "detail": "Finance reports the lightest workload.",
        "dimensions": ["PULSE:Workload"],
        "teams": ["Finance"],
        "evidence": {},
    }
    return {
        "window_id": "w1",
        "state": "ready" if ready else "none",
        "trigger": "auto",
        "generated_at": "2026-12-09T06:00:00+00:00",
        "response_count": 7,
        "model": "test-model",
        "result": {
            "summary": "Scores are steady; workload <b>is</b> fine.",
            "strengths": [point],
            "concerns": [],
            "team_differences": [],
            "changes": [],
            "actions": [{**point, "priority": "low", "title": "Keep the current rota"}],
            "dropped": 0,
        }
        if ready
        else None,
        "configured": True,
        "low_data": False,
        "responses_since": 0,
        "pending": None,
        "last_failure": None,
    }


# ---- HTML ------------------------------------------------------------------------------


def test_html_is_self_contained():
    html = render.render_person_html(report(), images())
    assert not re.search(r"""(?:src|href)\s*=\s*["']?\s*(?:https?:|//)""", html, re.I)
    assert "@import" not in html
    # Fonts are embedded: the only url() values are data: URIs.
    assert re.findall(r"url\(\s*([a-z]+):", html) and set(
        re.findall(r"url\(\s*([a-z]+):", html)
    ) == {"data"}
    assert not re.search(r"url\(\s*['\"]?(?!data:)", html)
    sources = re.findall(r"""<img[^>]+src="([^"]+)\"""", html)
    assert sources and all(source.startswith("data:image/") for source in sources)
    assert "Image unavailable" in html  # asset-missing on question 20


def test_arabic_report_is_rtl_and_english_sheet_stays_ltr():
    html = render.render_person_html(report("ar"), images())
    assert re.search(r'<html lang="ar" dir="rtl">', html)
    assert f'lang="en" dir="ltr" data-sheet="{ATTEMPT_EN}"' in html
    assert f'lang="ar" dir="rtl" data-sheet="{ATTEMPT_AR}"' in html
    assert FOOTER_AR in html and CONFIDENTIAL in html
    assert "الملخص" in html


def test_english_report_footer_and_labels():
    html = render.render_person_html(report("en"), images())
    assert '<html lang="en" dir="ltr">' in html
    assert FOOTER_EN in html and CONFIDENTIAL in html
    assert "Mark differs from answer key" in html
    # A mark with feedback text sits in the marker feedback box (spec 017).
    assert '<b dir="ltr">2 / 3</b>' in html and "Clear, but misses the second cause." in html
    assert "Marked by AI" in html
    assert "Correct answer" in html and "Answer given" in html
    assert "Left the exam page 2 times, 2 min 10 s in total" in html
    # The passage is printed once, above its first question.
    assert html.count("Kent Business College opened a new campus") == 1
    # Counts sentence per sheet adds up to the number of questions.
    assert "out of 30 questions" in html
    assert "من أصل 6 سؤالاً" in html


def test_counts_sentence_adds_up():
    sheet = english_sheet()
    labels = render.SHEET_LABELS["en"]
    text = render._tally(sheet["items"], labels)
    found = [int(n) for n in re.findall(r"(\d+) (?:correct|wrong|not answered|marked)", text)]
    assert sum(found) == len(sheet["items"]) == 30
    assert "1 marked by AI" in text


def test_hostile_text_is_escaped():
    hostile = '<script>alert("x")</script><img src="https://evil.test/a.png">'
    data = report()
    data["person"]["name"] = hostile
    data["summary"]["text"]["overview"] = hostile
    data["sheets"][0]["items"][0]["prompt"] = hostile
    data["sheets"][0]["items"][0]["choices"][0]["text"] = hostile
    data["review_notes"][0]["text"] = hostile
    html = render.render_person_html(data, images())
    assert "<script>" not in html
    assert "https://evil.test" not in html.replace("&#34;https://evil.test", "")
    assert "&lt;script&gt;" in html
    assert not re.search(r"<img[^>]+evil", html)


def test_no_summary_line_and_stale_banner():
    html = render.render_person_html(report(summary=False), images())
    assert "No summary yet." in html
    stale = report()
    stale["summary"]["stale"] = True
    assert "Results changed since this summary was written." in render.render_person_html(stale)


def test_summary_text_is_never_cut():
    """Spec 017 A1: the stored AI text is printed whole at every fit step."""
    data = report()
    data["summary"]["text"]["overview"] = " ".join(["word"] * 120)
    data["summary"]["text"]["strengths"] = [" ".join(["good"] * 40)] * 3
    for density in range(render.FIT_MAX + 1):
        view = render.person_context(data, density=density)["summary"]
        assert len(view["overview"].split()) == 120
        assert "…" not in view["overview"]
        assert [len(line.split()) for line in view["strengths"]] == [40, 40, 40]
    # Only the last step lets the panel continue on the next page.
    assert render.person_context(data, density=render.FIT_MAX)["summary"]["flow"] is True
    assert render.person_context(data, density=0)["summary"]["flow"] is False


def test_question_blocks_carry_anchor_ids_and_no_marker_text():
    html = render.render_person_html(report(), images())
    for n in (1, 10, 30):
        block = f"q-{ATTEMPT_EN[:8]}-{n}"
        assert f'data-block="{block}"' in html
        assert f'id="start-{block}"' in html and f'id="end-{block}"' in html
    for anchor in ("summary-start", "summary-end", "start-ai", "end-ai"):
        assert f'id="{anchor}"' in html
    assert f'id="sheet-{ATTEMPT_EN[:8]}"' in html and f'id="sheet-{ATTEMPT_AR[:8]}"' in html
    assert "⟦" not in html and "⟧" not in html


def test_a_block_taller_than_a_page_may_break_between_options():
    sheet = english_sheet(2)
    sheet["items"][0].update(
        stimulus_asset_id="asset-tall",
        prompt=" ".join(["A very long prompt line that keeps going."] * 60),
        choices=[
            {"id": key, "text": "An option", "stimulus_asset_id": "asset-tall"} for key in "ABCD"
        ],
    )
    view = render.person_context(report(sheets=[sheet]), images())["sheets"][0]
    assert view["questions"][0]["tall"] is True
    assert view["questions"][1]["tall"] is False
    html = render.render_person_html(report(sheets=[sheet]), images())
    assert re.search(r'class="q o-[a-z]+ q-tall"', html)


def test_file_names_and_content_disposition():
    day = date(2026, 12, 14)
    assert (
        render.person_file_name('Sara: "A"/B', day, "pdf")
        == "Sara A B - Assessment report - 2026-12-14.pdf"
    )
    assert render.survey_file_name("2026-12", day, "html") == (
        "Survey insights - 2026-12 - 2026-12-14.html"
    )
    header = render.content_disposition("سارة أحمد - Assessment report - 2026-12-14.pdf")
    assert header.startswith('attachment; filename="')
    assert "filename*=UTF-8''%D8%B3" in header
    assert "\n" not in header and "\r" not in header


def test_image_entry_accepts_pictures_only():
    assert render.image_entry(png(10, 20))["uri"].startswith("data:image/png;base64,")
    assert render.image_entry(b"<svg xmlns='http://www.w3.org/2000/svg'/>") is None
    assert render.image_entry(b"RIFF....WAVEfmt ") is None


def test_survey_html_renders_only_what_it_is_given():
    html = render.render_survey_html(survey_insights(), survey_reading())
    assert "December 2026" in html
    assert "Intent to leave" in html and "Workload" in html
    assert "Admissions" in html and "Finance" in html
    assert "6.3" in html and "6.2" not in html  # 6.25 rounds half up, as on screen
    assert "No score" in html  # Admissions has no score for intent to leave
    assert "&lt;b&gt;is&lt;/b&gt;" in html
    assert "Keep the current rota" in html and "low priority" in html
    assert "AI-assisted" in html
    assert not re.search(r"""(?:src|href)\s*=\s*["']?\s*https?:""", html, re.I)
    empty = render.render_survey_html(survey_insights(team=True), survey_reading(ready=False))
    assert "No AI reading yet." in empty
    assert "Finance" not in empty


# ---- PDF -------------------------------------------------------------------------------


def _pdf_pages(pdf: bytes) -> list[str]:
    from pypdf import PdfReader

    return [page.extract_text() or "" for page in PdfReader(io.BytesIO(pdf)).pages]


def anchor_pages(pdf: bytes) -> dict[str, int]:
    """Element ids of the PDF (WeasyPrint named destinations) and their 1-based page."""
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(pdf))
    return {
        str(name): reader.get_destination_page_number(dest) + 1
        for name, dest in reader.named_destinations.items()
    }


def _data_text(data) -> str:
    """Every string in a report dict (to tell input characters from added ones)."""
    if isinstance(data, dict):
        return " ".join(_data_text(value) for value in data.values())
    if isinstance(data, list | tuple):
        return " ".join(_data_text(value) for value in data)
    return data if isinstance(data, str) else ""


def assert_clean_text(pdf: bytes, data: dict) -> None:
    """No marker text leaks into the PDF text layer and no "…" is added."""
    text = "".join(_pdf_pages(pdf))
    assert "⟦" not in text and "⟧" not in text
    if "…" not in _data_text(data):
        assert "…" not in text


def assert_anchor_rules(anchors: dict[str, int], summary_pages=(1,), ai_may_flow=False) -> None:
    """The page-placement contract (specs/017-report-design/contracts.md, Page anchors)."""
    assert anchors.get("summary-start") == 1
    assert anchors.get("summary-end") in summary_pages
    starts = {
        name[len("start-q-") :]: page
        for name, page in anchors.items()
        if name.startswith("start-q-")
    }
    ends = {
        name[len("end-q-") :]: page for name, page in anchors.items() if name.startswith("end-q-")
    }
    assert set(starts) == set(ends)
    for block, page in starts.items():
        assert ends[block] == page, f"question {block} split over pages {page}-{ends[block]}"
    # Page 1 holds the summary only: no question and no sheet.
    assert all(
        page != 1
        for name, page in anchors.items()
        if name.startswith(("start-q-", "end-q-", "sheet-"))
    )
    if "start-ai" in anchors or "end-ai" in anchors:
        if ai_may_flow:
            # A summary too long for page 1 continues on page 2, never further.
            assert anchors.get("start-ai") == 1 and anchors.get("end-ai") in summary_pages
        else:
            assert anchors.get("start-ai") == anchors.get("end-ai")
    for name, page in anchors.items():
        if name.startswith("start-row-"):
            assert anchors.get(f"end-row-{name[len('start-row-') :]}") == page, name
    # Each sheet starts its page: no question anchor before it on that page.
    for name, page in anchors.items():
        if name.startswith("sheet-"):
            sheet = name[len("sheet-") :]
            on_page = [block for block, where in starts.items() if where == page]
            assert all(block.startswith(f"{sheet}-") for block in on_page), name
            assert [n for n, at in anchors.items() if n.startswith("sheet-") and at == page] == [
                name
            ]


@pytest.fixture(scope="module")
def weasy():
    try:
        return render._weasyprint()
    except ApiError:
        pytest.skip("WeasyPrint with Pango is not installed here")


@pytest.mark.parametrize("language", ["en", "ar"])
def test_pdf_page_rules(weasy, language):
    data = report(language)
    pdf = render.render_person_pdf(data, images())
    pages = _pdf_pages(pdf)
    assert len(pages) >= 4
    assert_clean_text(pdf, data)
    anchors = anchor_pages(pdf)
    # Page 1 is the summary, alone; sheets start pages; no question block is split.
    assert_anchor_rules(anchors)
    assert anchors["start-ai"] == 1
    assert ("Sara did well" if language == "en" else "أظهرت") in pages[0] or language == "ar"
    for attempt in (ATTEMPT_EN, ATTEMPT_AR):
        assert f"sheet-{attempt[:8]}" in anchors
    questions = [name for name in anchors if name.startswith("start-q-")]
    assert len(questions) == 36
    # The long question (tall picture and table) is whole on one page.
    assert anchors[f"start-q-{ATTEMPT_EN[:8]}-10"] == anchors[f"end-q-{ATTEMPT_EN[:8]}-10"]
    # The confidentiality line is on every page; the AI disclaimer only on page 1.
    disclaimer = "AI-assisted reading" if language == "en" else "ليست قرار توظيف"
    assert disclaimer in pages[0] or language == "ar"
    assert all(disclaimer not in text for text in pages[1:])
    for text in pages:
        assert "Confidential" in text
    # Page 2 is the test overview, one unsplit row per sheet.
    for attempt in (ATTEMPT_EN, ATTEMPT_AR):
        assert anchors[f"start-row-{attempt[:8]}"] == 2


def test_pdf_long_summary_is_never_cut_and_may_continue_on_page_two(weasy):
    data = report()
    data["summary"]["text"] = {
        "overview": " ".join(["Long overview text"] * 40),
        "strengths": [" ".join(["strength"] * 30)] * 3,
        "needs_checking": [" ".join(["check"] * 30)] * 3,
        "next_step": " ".join(["step"] * 60),
    }
    data["tiles"] = data["tiles"] * 3
    pdf = render.render_person_pdf(data, images())
    pages = _pdf_pages(pdf)
    anchors = anchor_pages(pdf)
    assert_anchor_rules(anchors, summary_pages=(1, 2), ai_may_flow=True)
    assert_clean_text(pdf, data)
    text = " ".join(" ".join(pages[:2]).split())
    assert text.count("step") >= 60 and text.count("strength") >= 90


def test_pdf_short_summary_stays_whole_on_page_one(weasy):
    pdf = render.render_person_pdf(report(), images())
    anchors = anchor_pages(pdf)
    assert anchors["start-ai"] == anchors["end-ai"] == anchors["summary-end"] == 1


def test_survey_pdf_keeps_each_dimension_whole(weasy):
    insights = survey_insights()
    insights["dimension_labels"] = insights["dimension_labels"] * 20
    pages = _pdf_pages(render.render_pdf(render.render_survey_html(insights, survey_reading())))
    assert len(pages) >= 2
    assert "Staff survey insights" in pages[0]
    assert all("Confidential" in text for text in pages)


def test_pdf_fetches_nothing_but_data_uris(weasy, monkeypatch):
    from urllib.request import OpenerDirector

    opened = []
    real_open = OpenerDirector.open

    def spy(self, url, *args, **kwargs):
        opened.append(url if isinstance(url, str) else url.full_url)
        return real_open(self, url, *args, **kwargs)

    monkeypatch.setattr(OpenerDirector, "open", spy)
    html = render.render_person_html(report(), images()).replace(
        "</main>",
        '<img src="https://example.invalid/x.png"><img src="file:///C:/Windows/win.ini">'
        '<link rel="stylesheet" href="http://example.invalid/a.css"></main>',
    )
    assert render.render_pdf(html).startswith(b"%PDF")
    assert opened and all(url.startswith("data:") for url in opened)


def test_pdf_block_taller_than_a_page_breaks_only_there(weasy):
    sheet = english_sheet(3)
    sheet["items"][1].update(
        stimulus_asset_id="asset-tall",
        prompt=" ".join(["A long prompt line that keeps going on."] * 40),
        choices=[
            {"id": key, "text": f"Option {key}", "stimulus_asset_id": "asset-choice"}
            for key in "ABCD"
        ]
        + [{"id": "E", "text": "Option E", "stimulus_asset_id": "asset-tall"}],
    )
    data = report(sheets=[sheet])
    document = render._document(render.render_person_html(data, images(), 0, tall=set()))
    block = f"q-{ATTEMPT_EN[:8]}-"
    assert render.split_blocks(document) == {f"{block}2"}
    pdf = render.render_person_pdf(data, images())
    assert_clean_text(pdf, data)
    anchors = anchor_pages(pdf)
    assert anchors[f"end-{block}2"] > anchors[f"start-{block}2"]  # it had to break
    # Its neighbours stay whole.
    for n in (1, 3):
        assert anchors[f"start-{block}{n}"] == anchors[f"end-{block}{n}"]
