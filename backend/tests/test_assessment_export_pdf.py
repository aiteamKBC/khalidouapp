"""Spec 018: the comparison PDF and the ZIP of person reports (no database).

``export_data`` builds an ``ExportData`` dict (contract shape) with invented
names. PDF tests need WeasyPrint with Pango and are skipped without it.
"""

import io
import re
import zipfile
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from app.core.exceptions import ApiError
from app.services import assessment_export_pdf as export_pdf
from app.services import assessment_report_render as render
from test_assessment_report_render import _pdf_pages, anchor_pages

FIRST = ["Lina", "Omar", "Maya", "Sami", "Rana", "Karim", "Nour", "Hadi", "Dina", "Tarek"]
LAST = ["Haddad", "Mansour", "Saleh", "Khoury", "Nasser", "Aziz", "Fares", "Rahal"]
SECRET = "SECRET-KEY-TEXT"
TESTS = [
    ("QA-L1", "Software testing, level 1"),
    ("QA-L2", "Software testing, level 2"),
    ("VER-ADV", "Verbal reasoning, advanced"),
    ("NUM-ADV", "Numerical reasoning, advanced"),
    ("NVR-ADV", "Figural reasoning, advanced"),
    ("ENG-B2", "English, upper intermediate"),
    ("XL-1", "Spreadsheets, core skills"),
    ("CS-1", "Customer service scenarios"),
    ("PM-1", "Project planning basics"),
    ("SQL-1", "SQL queries, level 1"),
    ("PY-1", "Python, level 1"),
    ("SEC-1", "Security awareness"),
]


def _summary(n: int, language: str = "en", stale: bool = False) -> dict:
    return {
        "text": "Steady results across the tests, with the clearest strength in practical "
        f"testing work, and reads tables accurately ({n}).",
        "strengths": ["Plans test work around risk.", "Reads tables and charts accurately."],
        "needs_checking": ["Verbal conclusions were often chosen without the key evidence."],
        "next_step": "Talk through two reasoning items together and agree one short practice set.",
        "language": language,
        "generated_at": "2026-12-14T10:00:00+00:00",
        "stale": stale,
    }


def export_data(people: int = 40, tests: int = 5) -> dict:
    instruments = [
        {"instrument_id": str(UUID(int=k + 1)), "code": code, "title": title}
        for k, (code, title) in enumerate(TESTS[:tests])
    ]
    rows = []
    attempt_count = 0
    for n in range(people):
        attempts = []
        for k, test in enumerate(instruments):
            if (n + k) % 7 == 3:
                continue  # not taken
            score = round(((n * 3 + k * 5) % 21) / 2, 1)
            pass_mark = 6.0 if k != 2 else 7.0
            attempts.append(
                {
                    "attempt_id": str(uuid4()),
                    "instrument_id": test["instrument_id"],
                    "code": test["code"],
                    "title": test["title"],
                    "score": score,
                    "pass_mark": pass_mark,
                    "passed": score >= pass_mark,
                    "sections": [{"name": "Part A", "score": score}],
                    "correct": 7,
                    "wrong": 3,
                    "not_answered": 0,
                    "person_marked": 0,
                    "submitted_at": f"2026-12-{1 + (n + k) % 9:02d}T09:00:00+00:00",
                    "time_allowed_minutes": 30,
                    "left_page_count": 0,
                    "left_page_seconds": 0,
                    "marking_mode": "auto",
                    "feedback": f"{SECRET}: the correct answer to question 3 was B.",
                }
            )
        attempt_count += len(attempts)
        summary = None if n % 5 == 1 else _summary(n, stale=n % 5 == 2)
        rows.append(
            {
                "employee_id": str(UUID(int=1000 + n)),
                "type": "candidate" if n % 3 == 0 else "employee",
                "name": f"{FIRST[n % len(FIRST)]} {LAST[n % len(LAST)]} {n + 1}",
                "role": "Software tester" if n % 2 else "Data analyst",
                "team": "Operations",
                "attempts": attempts,
                "summary": summary,
                "notes": [{"code": "QA-L2", "kind": "no_key", "text": f"{SECRET} note"}],
            }
        )
    return {
        "people": rows,
        "tests": instruments,
        "people_count": len(rows),
        "attempt_count": attempt_count,
        "scope_description": "All released results, 1 to 14 December 2026",
    }


@pytest.fixture(scope="module")
def weasy():
    try:
        return render._weasyprint()
    except ApiError:
        pytest.skip("WeasyPrint with Pango is not installed here")


def _english_fixed_strings() -> list[str]:
    texts = []
    arabic = export_pdf.LABELS["ar"]
    for key, value in export_pdf.LABELS["en"].items():
        if arabic.get(key) == value:
            continue
        texts += [part.strip(" .,:;()") for part in re.split(r"\{[a-z_]+\}", value)]
    return sorted({t for t in texts if len(t) >= 4})


# ---- HTML -----------------------------------------------------------------------------


def test_html_is_self_contained():
    html = export_pdf.comparison_html(export_data(6, 3))
    assert not re.search(r"""(?:src|href)\s*=\s*["']?\s*(?:https?:|//)""", html, re.I)
    assert not re.search(r"url\(\s*['\"]?(?!data:)", html)
    assert "http://" not in html and "https://" not in html
    assert html.count("@font-face") == 6
    assert 'src="data:image/png;base64,' in html


@pytest.mark.parametrize("language", ["en", "ar"])
def test_html_has_no_answer_keys_feedback_or_notes(language):
    html = export_pdf.comparison_html(export_data(8, 5), language)
    assert SECRET not in html
    for label in ("Correct answer", "Answer given", "Marker feedback", "Answer sheet"):
        assert label not in html
    body = html.split("<body>", 1)[1]
    for css in ('class="choices"', "is-key", "key-line", "tag-key", 'class="q ', "sheet"):
        assert css not in body


def test_not_generated_and_stale_appear_when_expected():
    data = export_data(5, 3)  # person 2 (n=1) has no summary; person 3 (n=2) is stale
    html = export_pdf.comparison_html(data)
    pages = html.split('class="pp"')[1:]
    assert len(pages) == 5
    assert 'data-testid="not-generated"' in pages[1] and "Not generated" in pages[1]
    assert 'data-testid="stale"' in pages[2] and ">Stale" in pages[2].replace(" ", "")
    for index in (0, 3, 4):
        assert "Not generated" not in pages[index] and 'data-testid="stale"' not in pages[index]
    assert html.count('data-testid="stale"') == 1
    assert html.count('data-testid="not-generated"') == 1
    # The disclaimer is under each AI text, never on a page without one.
    assert html.count(export_pdf.LABELS["en"]["disclaimer"]) == 4


def test_cells_show_score_word_or_dash():
    data = export_data(4, 5)
    context = export_pdf.comparison_context(data)
    states = [cell["state"] for p in context["people"] for cell in p["cells"].values()]
    assert {"pass", "fail", "none"} <= set(states)
    html = export_pdf.comparison_html(data)
    assert ">Pass<" not in html  # the word sits after the icon, not alone
    assert "Pass\n" in html or " Pass" in html
    assert " Not yet" in html and "Not taken" in html


def test_arabic_has_no_english_fixed_strings():
    html = export_pdf.comparison_html(export_data(6, 8), "ar")
    assert '<html lang="ar" dir="rtl">' in html
    visible = re.sub(r"<style>.*?</style>", " ", html, flags=re.S)
    visible = re.sub(r"<[^>]+>", " ", visible)
    for text in _english_fixed_strings():
        assert text not in visible, text
    assert export_pdf.LABELS["ar"]["title"] in html
    assert '<bdi dir="ltr">' in html


def test_many_tests_go_landscape_in_balanced_groups_of_at_most_ten():
    narrow = export_pdf.comparison_context(export_data(3, 6))
    assert narrow["wide"] is False and len(narrow["groups"]) == 1
    wide = export_pdf.comparison_context(export_data(3, 12))
    assert wide["wide"] is True
    assert [len(g["columns"]) for g in wide["groups"]] == [6, 6]
    assert wide["groups"][1]["caption"] == "Tests 7 to 12 of 12"
    assert len(export_pdf.comparison_context(export_data(2, 10))["groups"]) == 1


# ---- PDF ------------------------------------------------------------------------------


def _assert_layout(pdf: bytes, people: int, groups: int = 1) -> dict[str, int]:
    anchors = anchor_pages(pdf)
    prefixes = [""] + [f"g{k}-" for k in range(2, groups + 1)]
    for prefix in prefixes:
        for n in range(1, people + 1):
            start = anchors[f"start-row-{prefix}{n}"]
            assert anchors[f"end-row-{prefix}{n}"] == start, f"row {prefix}{n} split"
    person_pages = [anchors[f"person-{n}"] for n in range(1, people + 1)]
    # One page per person: each starts a new page after the table.
    last_row = max(p for name, p in anchors.items() if name.startswith("end-row-"))
    assert person_pages[0] > last_row
    assert person_pages == list(range(person_pages[0], person_pages[0] + people))
    assert len(_pdf_pages(pdf)) == person_pages[-1]  # the last person page is not split
    return anchors


def test_pdf_rows_and_person_pages_never_split(weasy):
    data = export_data(40, 5)
    pdf = export_pdf.comparison_pdf(data)
    anchors = _assert_layout(pdf, 40)
    table_pages = {p for name, p in anchors.items() if name.startswith("start-row-")}
    assert len(table_pages) >= 2
    text = "".join(_pdf_pages(pdf))
    assert SECRET not in text and "Correct answer" not in text
    assert "Not generated" in text and "Stale" in text
    assert "Assessment comparison" in text and "Confidential" in text


def test_pdf_landscape_groups_and_arabic(weasy):
    data = export_data(12, 12)
    pdf = export_pdf.comparison_pdf(data, "ar")
    _assert_layout(pdf, 12, groups=2)
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(pdf))
    anchors = anchor_pages(pdf)
    table_page = reader.pages[anchors["start-row-1"] - 1]
    person_page = reader.pages[anchors["person-1"] - 1]
    assert float(table_page.mediabox.width) > float(table_page.mediabox.height)
    assert float(person_page.mediabox.width) < float(person_page.mediabox.height)
    assert SECRET not in "".join(_pdf_pages(pdf))


# ---- ZIP ------------------------------------------------------------------------------


def test_zip_has_one_pdf_per_person_and_unique_names(monkeypatch):
    from app.services import assessment_report

    reports = {
        UUID(int=1): {"person": {"name": "Lina Haddad"}, "sheets": [{"attempt_id": "a"}]},
        UUID(int=2): {"person": {"name": "Lina Haddad"}, "sheets": [{"attempt_id": "b"}]},
        UUID(int=3): {"person": {"name": "Omar/Saleh"}, "sheets": [{"attempt_id": "c"}]},
        UUID(int=4): {"person": {"name": "No Release"}, "sheets": []},
    }
    calls = []

    def build_report(db, access, employee_id, attempt_ids, language):
        calls.append((employee_id, attempt_ids, language))
        return reports[employee_id]

    monkeypatch.setattr(assessment_report, "build_report", build_report)
    monkeypatch.setattr(render, "load_images", lambda db, company, sheets: {"sheets": sheets})
    monkeypatch.setattr(
        render,
        "render_person_pdf",
        lambda report, images: b"%PDF-" + report["person"]["name"].encode(),
    )
    access = SimpleNamespace(admin=SimpleNamespace(company_id=uuid4()))
    progress = []
    content = export_pdf.zip_bytes(None, access, list(reports), "ar", progress.append)
    assert calls == [(key, None, "ar") for key in reports]
    assert progress == [1, 2, 3, 4]
    archive = zipfile.ZipFile(io.BytesIO(content))
    assert archive.testzip() is None
    names = archive.namelist()
    assert len(names) == 3
    assert all(info.compress_type == zipfile.ZIP_DEFLATED for info in archive.infolist())
    day = names[0].rsplit(" - ", 1)[1]
    assert names == [
        f"Lina Haddad - Assessment report - {day}",
        f"Lina Haddad - Assessment report - {day[:-4]} (2).pdf",
        f"Omar Saleh - Assessment report - {day}",
    ]
    assert all(archive.read(name).startswith(b"%PDF-") for name in names)


def test_zip_with_real_person_reports(weasy, monkeypatch):
    """The real ``render_person_pdf`` on the seeded sample report (with answer keys)."""
    import report_sample as sample
    from app.services import assessment_report

    def build_report(db, access, employee_id, attempt_ids, language):
        return sample.report(language)

    monkeypatch.setattr(assessment_report, "build_report", build_report)
    monkeypatch.setattr(render, "load_images", lambda db, company, sheets: sample.images())
    access = SimpleNamespace(admin=SimpleNamespace(company_id=uuid4()))
    content = export_pdf.zip_bytes(None, access, [uuid4(), uuid4()])
    archive = zipfile.ZipFile(io.BytesIO(content))
    names = archive.namelist()
    assert len(names) == 2 and names[1].endswith(" (2).pdf")
    pdf = archive.read(names[0])
    assert pdf.startswith(b"%PDF-") and len(_pdf_pages(pdf)) >= 4


def test_unique_name_is_case_insensitive():
    used: set[str] = set()
    assert export_pdf.unique_name("a.pdf", used) == "a.pdf"
    assert export_pdf.unique_name("A.pdf", used) == "A (2).pdf"
    assert export_pdf.unique_name("a.pdf", used) == "a (3).pdf"


def test_even_slices_differ_by_at_most_one():
    assert export_pdf._even_slices(13, 2) == [(0, 7), (7, 13)]
    assert export_pdf._even_slices(5, 1) == [(0, 5)]
    assert export_pdf._even_slices(2, 5) == [(0, 1), (1, 2)]
    assert export_pdf._even_slices(0, 3) == [(0, 0)]


def test_landscape_pages_are_evenly_filled(weasy):
    """A landscape group whose rows need two pages fills both about evenly,
    instead of a full page and one with a row or two."""
    for people in (12, 13, 16):
        data = export_data(people, 12)
        pdf = export_pdf.comparison_pdf(data)
        anchors = _assert_layout(pdf, people, groups=2)
        for prefix in ("", "g2-"):
            pages = [anchors[f"start-row-{prefix}{n}"] for n in range(1, people + 1)]
            counts = sorted(pages.count(page) for page in set(pages))
            assert counts[-1] - counts[0] <= 1, (people, prefix, counts)
