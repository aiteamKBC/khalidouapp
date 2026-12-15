"""Spec 017: a seeded person report for rendering checks (no database).

Four released tests in the shape ``assessment_report.build_report`` returns:
- QA-L2, English: single choice with keys, one long written answer (code), a
  question with a picture and a table, marker feedback, a flagged question;
- NVR-ADV, English: no answer key at all, every question marked by a person,
  two picture questions;
- AR-1, Arabic: single choice with keys, written in Arabic;
- VER-ADV, English: single choice with keys.
All names and text are invented for tests.
"""

from __future__ import annotations

import io

ATTEMPTS = {
    "qa": "11111111-aaaa-4000-8000-000000000001",
    "nvr": "22222222-bbbb-4000-8000-000000000002",
    "ar": "33333333-cccc-4000-8000-000000000003",
    "ver": "44444444-dddd-4000-8000-000000000004",
}

LONG_CODE_ANSWER = """def test_login_rejects_wrong_password(client):
    response = client.post("/login", json={"email": "a@b.test", "password": "nope"})
    assert response.status_code == 401
    assert "token" not in response.json()

def test_login_locks_after_five_attempts(client):
    for _ in range(5):
        client.post("/login", json={"email": "a@b.test", "password": "nope"})
    assert client.post("/login", json={"email": "a@b.test", "password": "right"}).status_code == 423"""

LONG_TEXT_ANSWER = (
    "I would start by reading the acceptance criteria with the product owner and listing the "
    "risky paths first: payments, sign-in and anything that writes data.\n\n"
    "Then I would write the smoke checks that run on every build, and keep the slower "
    "end-to-end journeys for the nightly run. Each bug gets a short reproduction, the "
    "expected and actual result, and a screenshot or log line."
)


def png(width: int, height: int, colour=(46, 35, 85)) -> bytes:
    from PIL import Image, ImageDraw

    picture = Image.new("RGB", (width, height), (246, 244, 250))
    draw = ImageDraw.Draw(picture)
    step = max(20, width // 8)
    for x in range(0, width, step):
        draw.rectangle([x + 6, height // 4, x + step - 6, height - 10], outline=colour, width=4)
    draw.ellipse([width // 3, 10, 2 * width // 3, height // 4 + 20], outline=(157, 20, 94), width=6)
    out = io.BytesIO()
    picture.save(out, "PNG")
    return out.getvalue()


def images() -> dict[str, dict]:
    from app.services.assessment_report_render import image_entry

    return {
        "asset-wide": image_entry(png(900, 600)),
        "asset-tall": image_entry(png(700, 1400)),
        "asset-nvr1": image_entry(png(820, 560, (20, 90, 60))),
        "asset-nvr2": image_entry(png(820, 900, (120, 40, 40))),
    }


def _choice_item(n, section, prompt, answer, key, outcome, **extra):
    item = {
        "number": n,
        "kind": "single_choice",
        "section": section,
        "prompt": prompt,
        "choices": [
            {"id": "A", "text": "Run the full regression suite"},
            {"id": "B", "text": "Write a failing test that reproduces the bug"},
            {"id": "C", "text": "Ask the developer to look at the logs"},
            {"id": "D", "text": "Close the ticket as cannot reproduce"},
        ],
        "answer": answer,
        "correct_answer": key,
        "outcome": outcome,
        "mark": None,
    }
    item.update(extra)
    return item


def _sheet(attempt, code, title, language, score, passed, items, **extra):
    sheet = {
        "attempt_id": attempt,
        "language": language,
        "exam": {
            "code": code,
            "title": title,
            "subject": extra.pop("subject", "Software testing"),
            "level": extra.pop("level", 2),
            "time_limit_minutes": extra.pop("minutes", 40),
        },
        "attempt_number": 1,
        "submitted_at": "2026-12-14T10:20:00+00:00",
        "score_total": score,
        "passed": passed,
        "pass_mark": 8,
        "sections": extra.pop("sections", []),
        "feedback": extra.pop("feedback", ""),
        "marked_by_ai": False,
        "content_withheld": False,
        "keys_included": True,
        "left_page": extra.pop("left_page", {"count": 0, "seconds": 0}),
        "passages": [],
        "items": items,
    }
    sheet.update(extra)
    return sheet


def sheets() -> list[dict]:
    qa_items = [
        _choice_item(
            1,
            "Manual testing",
            "A user reports that saving a form sometimes fails. What do you do first?",
            "B",
            "B",
            "correct",
        ),
        _choice_item(
            2,
            "Manual testing",
            "Which check belongs in the smoke suite?",
            "A",
            "C",
            "wrong",
            flagged=True,
        ),
        _choice_item(
            3,
            "Automation and API testing",
            "An API returns 200 with an error body. How do you report it?",
            None,
            "D",
            "blank",
        ),
        {
            "number": 4,
            "kind": "single_choice",
            "section": "Automation and API testing",
            "prompt": "The chart shows failed builds per week. In which week did failures peak?",
            "stimulus_asset_id": "asset-wide",
            "table": {
                "headers": ["Week", "Builds", "Failed"],
                "rows": [["1", "42", "3"], ["2", "39", "7"], ["3", "45", "12"], ["4", "40", "5"]],
            },
            "choices": [
                {"id": "A", "text": "Week 1"},
                {"id": "B", "text": "Week 2"},
                {"id": "C", "text": "Week 3"},
                {"id": "D", "text": "Week 4"},
            ],
            "answer": "C",
            "correct_answer": "C",
            "outcome": "correct",
            "mark": None,
        },
        {
            "number": 5,
            "kind": "free_text",
            "section": "Automation and API testing",
            "prompt": "Write two pytest tests for the sign-in endpoint: a wrong password, and the "
            "lock after five failed attempts.",
            "answer_text": LONG_CODE_ANSWER,
            "outcome": "marked",
            "mark": 5,
            "mark_min": 0,
            "mark_max": 10,
            "mark_source": "person",
            "feedback": "Both cases are covered and the assertions are specific. The lock test "
            "should also check the lock expires; and the email belongs in a fixture.",
        },
        {
            "number": 6,
            "kind": "free_text",
            "section": "Manual testing",
            "prompt": "Describe how you would plan testing for a two-week sprint.",
            "answer_text": LONG_TEXT_ANSWER,
            "outcome": "marked",
            "mark": 4,
            "mark_min": 0,
            "mark_max": 5,
            "mark_source": "person",
            "feedback": "Clear priorities. Mention who signs off the release.",
        },
    ]
    nvr_items = [
        {
            "number": n,
            "kind": "free_text",
            "section": "Non-verbal and Figural Reasoning",
            "prompt": prompt,
            "stimulus_asset_id": asset,
            "answer_text": answer,
            "outcome": "marked",
            "mark": mark,
            "mark_min": 0,
            "mark_max": 1,
            "mark_source": "person",
            "feedback": "",
        }
        for n, prompt, asset, answer, mark in (
            (
                1,
                "Which option completes the pattern? Give the letter and the rule.",
                "asset-nvr1",
                "C, the square turns 90 degrees each step",
                1,
            ),
            (
                2,
                "Which figure is the odd one out? Give the letter and the rule.",
                "asset-nvr2",
                "B because it is the only one with three sides",
                0,
            ),
            (3, "Which option comes next in the sequence?", None, "D", 1),
        )
    ]
    ar_items = [
        {
            "number": 1,
            "kind": "single_choice",
            "section": "الفهم القرائي",
            "prompt": "ما الفكرة الرئيسية في النص؟",
            "choices": [
                {"id": "A", "text": "أهمية التخطيط قبل التنفيذ"},
                {"id": "B", "text": "تاريخ الشركة"},
                {"id": "C", "text": "قائمة الموظفين"},
                {"id": "D", "text": "أسعار المنتجات"},
            ],
            "answer": "A",
            "correct_answer": "A",
            "outcome": "correct",
            "mark": None,
        },
        {
            "number": 2,
            "kind": "single_choice",
            "section": "الفهم القرائي",
            "prompt": "أي جملة تدعم رأي الكاتب؟",
            "choices": [
                {"id": "A", "text": "الجملة الأولى"},
                {"id": "B", "text": "الجملة الثانية"},
                {"id": "C", "text": "الجملة الثالثة"},
            ],
            "answer": "C",
            "correct_answer": "B",
            "outcome": "wrong",
            "mark": None,
        },
        {
            "number": 3,
            "kind": "free_text",
            "section": "الكتابة",
            "prompt": "اكتب فقرة قصيرة عن خطة عملك للأسبوع القادم.",
            "answer_text": "سأبدأ بمراجعة المهام المفتوحة ثم أرتبها حسب الأولوية.\nبعد ذلك أتابع مع الفريق يومياً.",
            "outcome": "marked",
            "mark": 3,
            "mark_min": 0,
            "mark_max": 4,
            "mark_source": "person",
            "feedback": "فقرة واضحة ومنظمة.",
        },
    ]
    ver_items = [
        _choice_item(
            n,
            "Verbal Reasoning",
            f"Read the statement and choose the best conclusion (item {n}).",
            answer,
            key,
            outcome,
        )
        for n, answer, key, outcome in (
            (1, "A", "A", "correct"),
            (2, "B", "D", "wrong"),
            (3, "C", "C", "correct"),
            (4, None, "B", "blank"),
            (5, "D", "D", "correct"),
            (6, "A", "C", "wrong"),
        )
    ]
    return [
        _sheet(
            ATTEMPTS["qa"],
            "QA-L2",
            "Software Testing Level 2",
            "en",
            8.6,
            True,
            qa_items,
            sections=[
                {"name": "Manual testing", "score": 8.8},
                {"name": "Automation and API testing", "score": 8.6},
            ],
            feedback="Strong practical answers. Keep the test data out of the test body.",
            left_page={"count": 2, "seconds": 75},
        ),
        _sheet(
            ATTEMPTS["nvr"],
            "NVR-ADV",
            "Non-verbal and Figural Reasoning (Advanced 20)",
            "en",
            4.8,
            False,
            nvr_items,
            subject="Reasoning",
            level=None,
            minutes=25,
            sections=[{"name": "Non-verbal and Figural Reasoning", "score": 4.8}],
        ),
        _sheet(
            ATTEMPTS["ar"],
            "AR-1",
            "اختبار الفهم القرائي",
            "ar",
            6.5,
            False,
            ar_items,
            subject="اللغة العربية",
            level=1,
            minutes=20,
            sections=[{"name": "الفهم القرائي", "score": 5.0}, {"name": "الكتابة", "score": 7.5}],
        ),
        _sheet(
            ATTEMPTS["ver"],
            "VER-ADV",
            "Verbal Reasoning (Advanced 20)",
            "en",
            3.0,
            False,
            ver_items,
            subject="Reasoning",
            level=None,
            minutes=20,
            sections=[{"name": "Verbal Reasoning", "score": 3.0}],
        ),
    ]


def report(language: str = "en", summary: bool = True, long_summary: bool = False) -> dict:
    from app.services.assessment_report import FOOTER, _review_notes

    all_sheets = sheets()
    text = {
        "overview": (
            "Practical software testing is the clear strength: both testing levels were passed "
            "with careful, specific written answers. The reasoning tests are well below their pass "
            "marks, with most errors on questions that ask for a rule to be stated, not only "
            "chosen."
        ),
        "strengths": [
            "Plans test work around risk and writes precise, readable automated checks.",
            "Reads data in tables and charts accurately.",
        ],
        "needs_checking": [
            "Verbal reasoning conclusions were often chosen without the key evidence.",
            "Figural rules were described loosely on the harder items.",
        ],
        "next_step": (
            "Talk through two verbal reasoning items together and ask for the evidence behind "
            "each choice; agree one short practice set before any retake."
        ),
    }
    if long_summary:
        text["overview"] = " ".join([text["overview"]] * 3)
        text["next_step"] = " ".join([text["next_step"]] * 2)
    if language == "ar":
        text = {
            "overview": "يظهر الأداء قوة واضحة في الاختبار العملي، مع حاجة إلى مراجعة اختبارات الاستدلال.",
            "strengths": ["يخطط للاختبار حسب المخاطر.", "يقرأ الجداول بدقة."],
            "needs_checking": ["الاستنتاجات اللفظية تحتاج إلى أدلة أوضح."],
            "next_step": "ناقش سؤالين من الاستدلال اللفظي معاً واتفقا على تمرين قصير.",
        }
    tiles = [
        {
            "code": s["exam"]["code"],
            "title": s["exam"]["title"],
            "score_total": s["score_total"],
            "pass_mark": s["pass_mark"],
            "passed": s["passed"],
            "sections": s["sections"],
        }
        for s in all_sheets
    ]
    return {
        "language": language,
        "person": {
            "name": "Asmaa Sample",
            "kind": "candidate",
            "role": "Tester",
            "team": "AI Team",
        },
        "attempts": [],
        "tiles": tiles,
        "review_notes": _review_notes([], all_sheets, language),
        "sheets": all_sheets,
        "summary": {
            "id": "s-1",
            "stale": False,
            "generated_at": "2026-12-15T09:00:00+00:00",
            "generated_by": "Hana HR",
            "text": text,
        }
        if summary
        else None,
        "footer": dict(FOOTER[language]),
        "ai": {"configured": True},
    }


def nvr20_report(language: str = "en") -> dict:
    """The real NVR-ADV case: 20 picture questions, no answer key, no feedback text."""
    from app.services.assessment_report import _review_notes

    items = [
        {
            "number": n,
            "kind": "free_text",
            "section": "Non-verbal and Figural Reasoning",
            "prompt": "Which option completes the pattern? Give the letter and the rule.",
            "stimulus_asset_id": "asset-nvr1" if n % 2 else "asset-nvr2",
            "answer_text": "C, the shape turns a quarter turn each step",
            "outcome": "marked",
            "mark": n % 2,
            "mark_min": 0,
            "mark_max": 1,
            "mark_source": "person",
            "feedback": "",
        }
        for n in range(1, 21)
    ]
    sheet = _sheet(
        ATTEMPTS["nvr"],
        "NVR-ADV",
        "Non-verbal and Figural Reasoning (Advanced 20)",
        "en",
        5.0,
        False,
        items,
        subject="Reasoning",
        level=None,
        minutes=25,
        sections=[{"name": "Non-verbal and Figural Reasoning", "score": 5.0}],
    )
    base = report(language, summary=True)
    base["sheets"] = [sheet]
    base["tiles"] = [t for t in base["tiles"] if t["code"] == "NVR-ADV"]
    base["review_notes"] = _review_notes([], [sheet], language)
    return base
