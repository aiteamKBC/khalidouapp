"""Spec 022: the job description PDF (spec 017 design, page rules).

Invented people and text. The page rules are checked with the ``start-*`` /
``end-*`` anchors WeasyPrint writes as named destinations: no block splits
across pages, the signature block is on one page, and it never sits alone on
a page after the content has ended. The JDs are sized by hand so that, without
the fix, the signature block would fall alone onto a new page. These tests
need WeasyPrint with Pango (MSYS2 on Windows).
"""

import io
import re
from datetime import UTC, date, datetime
from types import SimpleNamespace

import pytest

from test_hci_foundation import hci_api  # noqa: F401
from app.core.exceptions import ApiError
from app.services import assessment_report_render
from app.services import job_description_pdf as pdf

APPROVED = datetime(2026, 12, 16, 7, 30, tzinfo=UTC)  # 09:30 in Cairo


@pytest.fixture(scope="module")
def weasy():
    try:
        return assessment_report_render._weasyprint()
    except ApiError:
        pytest.skip("WeasyPrint with Pango is not installed here")


def version(last_items=4, number=3, title="Learning Support Officer", language="en", filler=10):
    sections = [
        {
            "heading": f"Area {index}",
            "list_label": "Duty",
            "items": [f"Duty {index}.{item} " + "word " * 18 for item in range(7)],
        }
        for index in range(3)
    ]
    sections.append(
        {"heading": "Last area", "list_label": "Duty", "items": [f"Final duty {item} " + "word " * 18 for item in range(last_items)]}
    )
    content = {
        "details": {"programme": "Invented Programme", "line_manager": "Invented Manager"},
        "note": None,
        "role_purpose": "Purpose " * filler,
        "sections": sections,
        "outputs_and_performance_indicators": None,
        "skills": None,
        "effective_date_text": "1 September 2025",
        "acknowledgement_text": "I confirm that I have read and understood this job description.",
    }
    return SimpleNamespace(
        language=language,
        content=content,
        job_title=title,
        department="Student Services",
        effective_date=date(2025, 9, 1),
        number=number,
        approved_at=APPROVED,
    )


def person(name="Nadia Invented"):
    return SimpleNamespace(name=name, timezone="Africa/Cairo")


def pages_text(content: bytes) -> list[str]:
    from pypdf import PdfReader

    return [page.extract_text() or "" for page in PdfReader(io.BytesIO(content)).pages]


def anchors(content: bytes) -> dict[str, int]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(content))
    return {str(name): reader.get_destination_page_number(dest) + 1 for name, dest in reader.named_destinations.items()}


def assert_rules(found: dict[str, int], view: dict, *, prefix: str = "") -> None:
    keys = [block["key"] for block in view["blocks"]]
    last = keys[-1]
    for key in keys:
        if key == last and view["tail"] == pdf.TAIL_ITEM:
            continue  # its last item sits with the signature (block taller than what is left)
        assert found[f"start-{prefix}{key}"] == found[f"end-{prefix}{key}"], f"{prefix}{key} split"
    sign = found[f"start-{prefix}sign"]
    assert found[f"end-{prefix}sign"] == sign, "signature block split"
    assert found[f"end-{prefix}{last}"] == sign, "signature block alone on its page"


def render(item, who=None):
    view = pdf.document_view(item, who or person())
    content = pdf.layout([view]).write_pdf()
    return view, content


def test_content_signature_block_and_approval_line(weasy):
    view, content = render(version(last_items=4))
    text = "\n".join(pages_text(content))
    for expected in (
        "Nadia Invented", "Learning Support Officer", "Student Services", "1 September 2025",
        "Invented Programme", "Invented Manager", "Area 0", "Last area", "DUTY", "Final duty 3",
        "I confirm that I have read and understood this job description.",
        "Employee signature", "Effective date", "Manager signature",
    ):
        assert expected in text, expected
    assert "Approved in Khaliduo by Nadia Invented on 16 Dec 2026, 09:30, version 3" in text
    assert len(re.findall("Approved in Khaliduo", text)) == 1
    last_page = pages_text(content)[-1]
    # The employee's name is printed under "Employee signature".
    assert re.search(r"Employee signature\s+Nadia Invented", last_page)
    found = anchors(content)
    assert_rules(found, view)
    assert found["doc-start"] == 1 and len(pages_text(content)) >= 2


def test_duties_are_numbered_and_numbering_restarts_per_section():
    """Owner: people refer to "duty 4" when they ask for a change, so each
    section's items print as 1, 2, 3... in the handbook's order."""
    html = pdf.render_html([pdf.document_view(version(last_items=4), person())])
    numbered = re.findall(r'<li class="item"><span class="n">(\d+)\.</span><span class="t">([^<]*)', html)
    assert [int(n) for n, _ in numbered] == [1, 2, 3, 4, 5, 6, 7] * 3 + [1, 2, 3, 4]
    # Text and order unchanged: item n is the n-th duty of its section.
    assert [text.split(" ")[1] for _, text in numbered[:7]] == [f"0.{i}" for i in range(7)]
    assert "<ul" not in html


def test_numbers_survive_the_signature_block_split(weasy):
    """The last item pulled next to the signature keeps its own number."""
    view, content = render(version(last_items=10))
    text = "\n".join(pages_text(content))
    assert re.search(r"10\.\s*Final duty 9", text)


@pytest.mark.parametrize("last_items", [2, 6, 10])
def test_no_block_splits_across_pages(weasy, last_items):
    view, content = render(version(last_items=last_items))
    found = anchors(content)
    assert len(pages_text(content)) >= 3
    assert view["tail"] == pdf.TAIL_NONE and not view["tall"]
    assert_rules(found, view)


def test_signature_block_moves_with_the_last_block(weasy):
    """One short last item: on its own the signature block would start page 4 alone."""
    view, content = render(version(last_items=1))
    assert view["tail"] == pdf.TAIL_BLOCK  # the fix was needed and used
    found = anchors(content)
    assert_rules(found, view)
    assert found["start-sign"] == found["start-b5"]


def test_signature_block_takes_the_last_item_when_the_block_is_too_tall(weasy):
    """A last block that fills a whole page: its last item goes with the signature."""
    view, content = render(version(last_items=13))
    assert view["tail"] == pdf.TAIL_ITEM
    found = anchors(content)
    assert_rules(found, view)
    last_page = pages_text(content)[found["start-sign"] - 1]
    assert "13. Final duty 12" in last_page.replace("\n", " ")


def test_combined_pdf_starts_each_job_description_on_a_new_page(weasy):
    items = [
        (version(last_items=1, number=1), person("Adam Invented")),
        (version(last_items=6, number=2), person("Bea Invented")),
        (version(last_items=13, number=4), person("Cy Invented")),
    ]
    views = [pdf.document_view(item, who, prefix=f"d{index}-") for index, (item, who) in enumerate(items, start=1)]
    content = pdf.layout(views).write_pdf()
    found = anchors(content)
    texts = pages_text(content)
    for index, view in enumerate(views, start=1):
        assert_rules(found, view, prefix=f"d{index}-")
        if index > 1:
            assert found[f"d{index}-doc-start"] == found[f"d{index - 1}-doc-end"] + 1
            assert texts[found[f"d{index}-doc-start"] - 1].lstrip().startswith("Khaliduo")
    joined = "\n".join(texts)
    for name, number in (("Adam Invented", 1), ("Bea Invented", 2), ("Cy Invented", 4)):
        assert f"Approved in Khaliduo by {name} on 16 Dec 2026, 09:30, version {number}" in joined
    # The public entry point gives the same document.
    assert pdf.render_combined_pdf(items)[:5] == b"%PDF-"


def test_arabic_version_is_right_to_left_with_arabic_labels(weasy):
    view = pdf.document_view(version(language="ar"), person())
    html = pdf.render_html([view])
    assert 'dir="rtl"' in html and "توقيع الموظف" in html and "توقيع المدير" in html
    content = pdf.layout([view]).write_pdf()
    assert_rules(anchors(content), view)


def test_no_fetches_and_html_escapes_text():
    item = version()
    item.content["sections"][0]["heading"] = '<img src="https://example.invalid/x.png">'
    html = pdf.render_html([pdf.document_view(item, person())])
    assert "&lt;img" in html and 'src="https://' not in html


def test_approval_stores_no_file_and_the_pdf_is_built_on_download(weasy, hci_api, tmp_path, monkeypatch):  # noqa: F811
    from test_assessment_survey import employee_headers

    from app.core.config import settings

    monkeypatch.setattr(settings, "job_description_storage_path", tmp_path / "jd")
    h = hci_api
    api = "/api/v1/job-descriptions"
    body = {
        "employee_id": str(h.employees["visible"].id),
        "job_title": "Learning Support Officer",
        "department": "Student Services",
        "content": version().content,
    }
    created = h.client.post(api, headers=h.headers["hr"], json=body).json()["data"]
    version_id = created["versions"][0]["id"]
    assert h.client.post(f"{api}/versions/{version_id}/send", headers=h.headers["hr"]).status_code == 200
    assert h.client.get(f"{api}/versions/{version_id}/pdf", headers=h.headers["hr"]).status_code == 409
    portal = "/api/v1/employee-portal/job-description"
    view = h.client.get(portal, headers=employee_headers(h)).json()["data"]
    body = {"content_hash": view["pending"]["content_hash"]}
    assert h.client.post(f"{portal}/versions/{version_id}/approve", headers=employee_headers(h), json=body).status_code == 200
    # Owner decision (17 Dec 2026): no PDF is stored; each download builds it.
    assert not (tmp_path / "jd").exists()
    response = h.client.get(f"{api}/versions/{version_id}/pdf", headers=h.headers["hr"])
    assert response.status_code == 200 and response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF")
    assert "Fixture visible - Job description v1.pdf" in response.headers["content-disposition"]
    assert h.client.get(f"{api}/versions/{version_id}/pdf", headers=h.headers["lead"]).status_code == 404
    mine = h.client.get(f"{portal}/versions/{version_id}/pdf", headers=employee_headers(h))
    assert mine.status_code == 200 and mine.content.startswith(b"%PDF")
    assert not (tmp_path / "jd").exists()
    combined = h.client.post(f"{api}/pdf/combined", headers=h.headers["hr"], json={})
    assert combined.status_code == 200 and combined.content[:5] == b"%PDF-"
    text = "\n".join(pages_text(combined.content))
    assert "Approved in Khaliduo by Fixture visible on" in text
