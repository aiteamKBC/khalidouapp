"""Spec 016: download the person assessment report and survey insights (PDF or HTML).

HR only (general admin has HR authority). Both downloads come from one print
template (``assessment_report_render``); every download is audit-logged. See
specs/016-ai-reports/contracts.md.
"""

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.api.assessment_deps import Access, Database
from app.api.hci_cache import no_store
from app.core.exceptions import ApiError
from app.services import assessment_company_insights, assessment_month_report
from app.services import assessment_report_render as render
from app.services import assessment_survey, assessment_survey_reading
from app.services.assessment_access import require_assessments_enabled
from app.services.audit import record_audit_log

router = APIRouter(
    prefix="",
    tags=["assessments-reports"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)

MEDIA = {"pdf": "application/pdf", "html": "text/html; charset=utf-8"}


def _file(content: bytes, file_name: str, file_format: str) -> Response:
    return Response(
        content=content,
        media_type=MEDIA[file_format],
        headers={
            "Content-Disposition": render.content_disposition(file_name),
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/assessments/people/{employee_id}/report/download")
def person_report_download(
    employee_id: UUID,
    db: Database,
    access: Access,
    format: Literal["pdf", "html"] = Query("pdf"),
    attempt_ids: list[UUID] | None = Query(None),
    language: Literal["en", "ar"] = Query("en"),
    confirm_stale: bool = Query(False),
):
    access.require_hr()
    # Agent A's read model (same branch after the merge); imported here so this
    # router loads even where the report service is not present yet.
    from app.services.assessment_report import build_report

    report = build_report(db, access, employee_id, attempt_ids, language)
    summary = report.get("summary")
    if summary and summary.get("stale") and not confirm_stale:
        raise ApiError(
            "REPORT_SUMMARY_STALE",
            "Results changed since this summary was written.",
            409,
        )
    images = render.load_images(db, access.admin.company_id, report.get("sheets") or [])
    db.commit()  # Do not hold a database connection while the file is laid out.
    if format == "pdf":
        content = render.render_person_pdf(report, images)
    else:
        content = render.render_person_html(report, images).encode("utf-8")
    shown_ids = [str(sheet.get("attempt_id")) for sheet in report.get("sheets") or []]
    record_audit_log(
        db,
        access.admin,
        "assessment_report_downloaded",
        "employee",
        entity_id=employee_id,
        details={
            "format": format,
            "attempt_ids": shown_ids,
            "language": language,
            "summary_id": summary.get("id") if summary else None,
            "stale_confirmed": bool(summary and summary.get("stale")),
        },
    )
    db.commit()
    person = report.get("person") or {}
    name = render.person_file_name(person.get("name") or "", date.today(), format)
    return _file(content, name, format)


@router.get("/assessments/survey/windows/{window_id}/report/download")
def survey_report_download(
    window_id: UUID,
    db: Database,
    access: Access,
    format: Literal["pdf", "html"] = Query("pdf"),
    team_id: UUID | None = Query(None),
):
    access.require_hr()
    access.require("assessments.survey.insights")
    insights = assessment_survey.insights(db, access, window_id, team_id)
    reading = assessment_survey_reading.reading(db, access, window_id)
    db.commit()
    html = render.render_survey_html(insights, reading)
    content = render.render_pdf(html) if format == "pdf" else html.encode("utf-8")
    record_audit_log(
        db,
        access.admin,
        "assessment_survey_report_downloaded",
        "assessment_survey_window",
        entity_id=window_id,
        details={
            "format": format,
            "team_id": str(team_id) if team_id else None,
            "reading_included": bool(reading.get("result")) and reading.get("state") == "ready",
        },
    )
    db.commit()
    name = render.survey_file_name(insights.get("period") or "", date.today(), format)
    return _file(content, name, format)


@router.get("/assessments/company-insights/report.pdf")
def month_report_download(
    db: Database,
    access: Access,
    period: str | None = Query(None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    language: Literal["en", "ar"] = Query("en"),
):
    content, name = assessment_month_report.download(
        db, access, assessment_company_insights.parse_period(period), language
    )
    return _file(content, name, "pdf")


@router.get("/assessments/company-insights/report-with-names.pdf")
def month_names_report_download(
    db: Database,
    access: Access,
    period: str | None = Query(None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    language: Literal["en", "ar"] = Query("en"),
):
    """The same month with the people: HR and General Admin only, logged on its own."""
    content, name = assessment_month_report.download(
        db, access, assessment_company_insights.parse_period(period), language, named=True
    )
    return _file(content, name, "pdf")
