# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 016: the two download routes (HR only, audited, attachment names).

The person report's read model (``assessment_report.build_report``) is agent
A's work on another branch; here it is replaced by a stub that returns a
fixture dict in the contract's shape. The survey download runs for real
against the shared in-memory fixture.
"""

import sys
import types
from urllib.parse import unquote
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.models import AuditLog
from app.models.hci_content import HciContentAsset
from app.services import assessment_report_render as render
from test_assessment_report_render import png, report
from test_assessment_survey import (  # noqa: F401
    FIRST,
    admin,
    answer,
    enabled,
    h,
    open_survey,
    window,
)
from test_hci_foundation import hci_api  # noqa: F401


@pytest.fixture()
def built(monkeypatch):
    """Stub ``app.services.assessment_report`` with a recording ``build_report``."""
    calls = []
    value = {"report": report("ar")}

    def build_report(db, access, employee_id, attempt_ids, language):
        access.require_hr()
        calls.append((employee_id, attempt_ids, language))
        return value["report"]

    module = types.ModuleType("app.services.assessment_report")
    module.build_report = build_report
    monkeypatch.setitem(sys.modules, "app.services.assessment_report", module)
    return types.SimpleNamespace(calls=calls, value=value)


def audits(h, action):
    with h.factory() as db:
        return list(db.scalars(select(AuditLog).where(AuditLog.action == action)))


def test_person_report_html_download_is_an_attachment_and_audited(h, built):
    person = uuid4()
    attempt = str(uuid4())
    response = admin(
        h,
        "GET",
        f"/assessments/people/{person}/report/download"
        f"?format=html&language=ar&attempt_ids={attempt}",
    )
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/html")
    disposition = response.headers["content-disposition"]
    assert disposition.startswith('attachment; filename="Sara Ahmed - Assessment report - ')
    assert '.html"; filename*=' in disposition
    assert built.calls == [(person, [UUID(attempt)], "ar")]
    assert '<html lang="ar" dir="rtl">' in response.text
    rows = audits(h, "assessment_report_downloaded")
    assert len(rows) == 1 and rows[0].entity_id == person
    assert rows[0].details["format"] == "html" and rows[0].details["language"] == "ar"


def test_non_ascii_name_uses_rfc5987(h, built):
    built.value["report"] = {**report(), "person": {**report()["person"], "name": "سارة أحمد"}}
    response = admin(h, "GET", f"/assessments/people/{uuid4()}/report/download?format=html")
    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    assert "filename*=UTF-8''" in disposition
    assert "سارة أحمد - Assessment report - " in unquote(disposition.split("''", 1)[1])


def test_stale_summary_needs_confirmation(h, built):
    stale = report()
    stale["summary"]["stale"] = True
    built.value["report"] = stale
    path = f"/assessments/people/{uuid4()}/report/download?format=html"
    refused = admin(h, "GET", path)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "REPORT_SUMMARY_STALE"
    assert audits(h, "assessment_report_downloaded") == []
    confirmed = admin(h, "GET", path + "&confirm_stale=true")
    assert confirmed.status_code == 200
    assert "Results changed since this summary was written." in confirmed.text
    assert audits(h, "assessment_report_downloaded")[0].details["stale_confirmed"] is True


def test_person_report_is_hr_only(h, built):
    for actor in ("lead", "empty"):
        response = admin(h, "GET", f"/assessments/people/{uuid4()}/report/download", actor=actor)
        assert response.status_code == 403
    assert built.calls == []


def test_pdf_unavailable_gives_503_and_html_still_works(h, built, monkeypatch):
    def missing():
        raise render.ApiError("REPORT_PDF_UNAVAILABLE", "No PDF engine.", 503)

    monkeypatch.setattr(render, "_weasyprint", missing)
    path = f"/assessments/people/{uuid4()}/report/download"
    response = admin(h, "GET", path + "?format=pdf")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "REPORT_PDF_UNAVAILABLE"
    assert admin(h, "GET", path + "?format=html").status_code == 200


def test_pictures_are_read_for_the_company_only(h, built):
    from app.core.config import settings

    root = settings.hci_content_storage_path
    root.mkdir(parents=True, exist_ok=True)
    picture = png(40, 30)
    own, foreign = uuid4(), uuid4()
    with h.factory() as db:
        for asset_id, company in ((own, h.company_id), (foreign, h.other_company_id)):
            key = f"{asset_id}.png"
            (root / key).write_bytes(picture)
            db.add(
                HciContentAsset(
                    id=asset_id,
                    company_id=company,
                    instrument_id=uuid4(),
                    storage_key=key,
                    original_name="figure.png",
                    content_type="image/png",
                    byte_size=len(picture),
                    sha256=str(asset_id).replace("-", "") * 2,
                )
            )
        db.commit()
        sheet = {"items": [{"stimulus_asset_id": str(own), "choices": []}]}
        sheet["items"].append({"stimulus_asset_id": str(foreign), "choices": []})
        images = render.load_images(db, h.company_id, [sheet])
    assert set(images) == {str(own)}
    assert images[str(own)]["uri"].startswith("data:image/png;base64,")


def test_survey_download_shows_insights_and_is_audited(h, monkeypatch):
    open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    path = f"/assessments/survey/windows/{current.id}/report/download?format=html"
    response = admin(h, "GET", path)
    assert response.status_code == 200, response.text
    assert "Staff survey insights" in response.text
    assert "No AI reading yet." in response.text
    disposition = unquote(response.headers["content-disposition"])
    assert "Survey insights - 2030-03 - " in disposition
    rows = audits(h, "assessment_survey_report_downloaded")
    assert len(rows) == 1 and rows[0].entity_id == current.id
    assert rows[0].details["format"] == "html"
    assert admin(h, "GET", path, actor="lead").status_code == 403
