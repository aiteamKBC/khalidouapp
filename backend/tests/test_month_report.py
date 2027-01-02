# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 6: the monthly PDF, from the same figures as the insights page.

The people and figures are those of ``test_company_insights.world``: November
company mean of Pay 26 / 4 = 6.5 (October 7.0), Fixture team 7.0 (6.0), Solo 5.0
from one answer (10.0).
"""

import re

import pytest
from sqlalchemy import select

from app.models import AuditLog
from app.services import assessment_month_report as report
from app.services import assessment_report_render as render
from test_assessment_exam import exam  # noqa: F401
from test_assessment_report_render import _pdf_pages
from test_company_insights import finding, world  # noqa: F401
from test_hci_foundation import hci_api  # noqa: F401

URL = "/assessments/company-insights/report.pdf"


@pytest.fixture()
def printed(monkeypatch):
    """The HTML that is laid out; the PDF itself is made in one test only."""
    pages = []
    monkeypatch.setattr(render, "render_pdf", lambda html: pages.append(html) or b"%PDF-synthetic")
    return pages


def words(html: str) -> str:
    body = re.sub(r"<style.*?</style>", " ", html, flags=re.S)
    return " ".join(re.sub(r"<[^>]+>", " ", body).split())


def test_report_shows_the_months_figures_and_names_nobody(world, printed):
    h = world.h
    action = finding(
        world, title="Review the pay bands", owner_name="Zzowner Person", description="Zzsecret"
    )
    made = h.api("POST", "/assessments/company-insights/actions", json=action)
    assert made.status_code == 201, made.text
    response = h.api("GET", f"{URL}?period=2026-11")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert "khaliduo-questionnaires-2026-11.pdf" in response.headers["content-disposition"]
    text = words(printed[0])
    assert "November 2026" in text and "October 2026" in text and "Final" in text
    # Four given, four answered; three in Fixture team and one in Solo.
    assert "4 Questionnaires given 4 Questionnaires answered 100% Answered" in text
    assert "Fixture team 3 of 3" in text and "Solo 1 of 1" in text
    # Company: Pay 6.5, -0.5; Ana +2, Ben 0, Dia -5 among the same three people: -1.0.
    assert "Pay 6.5 \u22120.5 \u22121.0 ( 3 ) 4" in text
    # Solo is one person. With Fixture team shown, 4 x 6.5 - 3 x 7.0 would be that
    # person's 5.0, so neither team is printed, also not among the changes.
    assert "Pay 6.5 few few" in text and "could point to one person" in text
    assert "+1.0 Job satisfaction: Pay" not in text and "\u22125.0" not in text
    # Sorted 5, 6, 6, 9: median 6.0; one at 5 or under, one at 8 or over. No ends.
    assert "Pay 4 6.5 6.0 1 1" in text and "Lowest" not in text
    assert "Review the pay bands Open" in text
    for name in ("Zzperson", "Zzowner", "Zzsecret", "@example"):
        assert name not in printed[0]
    with h.factory() as db:
        log = db.scalar(
            select(AuditLog).where(AuditLog.action == "assessment_month_report_downloaded")
        )
        assert log.details == {"period": "2026-11", "language": "en", "frozen": True}


def test_arabic_report_and_a_first_month(world, printed):
    h = world.h
    assert h.api("GET", f"{URL}?period=2026-11&language=ar").status_code == 200
    assert 'lang="ar" dir="rtl"' in printed[0]
    text = words(printed[0])
    assert "نوفمبر 2026" in text and "نتائج الفرق" in text and "3 من 3" in text
    assert "Company results" not in text
    # October has nothing before it: no comparison is drawn or claimed.
    assert h.api("GET", f"{URL}?period=2026-10").status_code == 200
    text = words(printed[1])
    assert "No earlier month" in text and "no earlier month to compare with" in text
    assert "Same people" not in text


def test_both_languages_have_every_label():
    assert set(report.LABELS["en"]) == set(report.LABELS["ar"])
    for key, value in report.LABELS["en"].items():
        fields = re.findall(r"{\w+}", value)
        assert sorted(fields) == sorted(re.findall(r"{\w+}", report.LABELS["ar"][key])), key
        assert "\u2014" not in value and "\u2014" not in report.LABELS["ar"][key]


def test_refusals(world, printed):
    h = world.h
    assert h.api("GET", f"{URL}?period=2026-05").status_code == 404
    assert h.api("GET", f"{URL}?period=May").status_code == 422
    assert h.api("GET", f"{URL}?language=fr").status_code == 422
    assert h.api("GET", URL, "lead").status_code == 403
    assert printed == []


def test_a_real_pdf_is_made(world):
    try:
        render._weasyprint()
    except Exception:  # noqa: BLE001 - the print library is not on every machine
        pytest.skip("WeasyPrint is not installed here")
    for language in ("en", "ar"):
        response = world.h.api("GET", f"{URL}?language={language}")
        assert response.status_code == 200 and response.content.startswith(b"%PDF-")
        assert 1 <= len(_pdf_pages(response.content)) <= 6
