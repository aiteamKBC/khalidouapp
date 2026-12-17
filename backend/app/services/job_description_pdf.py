"""Spec 022: the job description PDF (spec 017 report design).

One template (``templates/reports/job_description.html.j2``, extending
``base.html.j2``): logo band, employee name, job title, department, the full
content, then the acknowledgement text with blank handwriting lines
("Employee signature" with the name printed under it, "Effective date",
"Manager signature") and one small line "Approved in Khaliduo by <name> on
<date, time>, version <n>".

Page rules, checked with ``start-*``/``end-*`` anchors after layout:
1. Every content block keeps together. A block taller than a page is laid
   out again with breaks allowed between its items only.
2. The signature block keeps together and never sits alone on a page: if it
   lands on a page after the last content block ends, the last block (or, if
   that is too tall, its last item) is laid out together with it.
The combined PDF puts each job description on a new page and applies the same
rules to each one. WeasyPrint is loaded lazily (``assessment_report_render``).
"""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.models import Employee, JobDescriptionVersion
from app.services.assessment_report_render import _document, _env, _page_of
from app.services.report_assets import font_face_css, logo_data_uri

TEMPLATE = "job_description.html.j2"
# Tail modes for the signature block.
TAIL_NONE, TAIL_BLOCK, TAIL_ITEM = 0, 1, 2

LABELS = {
    "en": {
        "document": "Job description",
        "confidential": "Confidential",
        "job_title": "Job title",
        "department": "Department",
        "effective": "Effective",
        "version": "Version",
        "programme": "Programme",
        "line_manager": "Line manager",
        "job_level": "Job level",
        "job_title_translated": "Job title (translated)",
        "department_stated": "Department as stated",
        "note": "Note",
        "role_purpose": "Role purpose",
        "outputs": "Outputs and performance indicators",
        "skills": "Skills",
        "acknowledgement": "Acknowledgement",
        "employee_signature": "Employee signature",
        "effective_date": "Effective date",
        "manager_signature": "Manager signature",
        "approved_line": "Approved in Khaliduo by {name} on {when}, version {number}",
        "footer": "Confidential. Job description.",
        "page": "Page",
        "of": "of",
    },
    "ar": {
        "document": "الوصف الوظيفي",
        "confidential": "سري",
        "job_title": "المسمى الوظيفي",
        "department": "القسم",
        "effective": "يسري من",
        "version": "الإصدار",
        "programme": "البرنامج",
        "line_manager": "المدير المباشر",
        "job_level": "المستوى الوظيفي",
        "job_title_translated": "المسمى الوظيفي (مترجم)",
        "department_stated": "القسم كما ورد",
        "note": "ملاحظة",
        "role_purpose": "الغرض من الوظيفة",
        "outputs": "المخرجات ومؤشرات الأداء",
        "skills": "المهارات",
        "acknowledgement": "إقرار",
        "employee_signature": "توقيع الموظف",
        "effective_date": "تاريخ السريان",
        "manager_signature": "توقيع المدير",
        "approved_line": "وافق عليه {name} في خالديو بتاريخ {when}، الإصدار {number}",
        "footer": "سري. الوصف الوظيفي.",
        "page": "صفحة",
        "of": "من",
    },
}
DETAIL_ORDER = ("programme", "line_manager", "job_level", "job_title_translated", "department_stated")


def _zone(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(name or "Africa/Cairo")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def when_text(moment: datetime | None, zone_name: str | None) -> str:
    if moment is None:
        return ""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=ZoneInfo("UTC"))
    local = moment.astimezone(_zone(zone_name))
    return f"{local.day} {local:%b %Y, %H:%M}"


def _blocks(content: dict, labels: dict) -> list[dict]:
    """Content as a flat list of blocks (each one unbreakable unless tall)."""
    blocks = []
    if content.get("note"):
        blocks.append({"kind": "text", "heading": labels["note"], "text": content["note"], "note": True})
    if content.get("role_purpose"):
        blocks.append({"kind": "text", "heading": labels["role_purpose"], "text": content["role_purpose"]})
    for section in content.get("sections") or []:
        if section.get("items") is not None:
            blocks.append(
                {
                    "kind": "list",
                    "heading": section["heading"],
                    "list_label": section.get("list_label"),
                    "items": list(section["items"]),
                }
            )
        else:
            blocks.append({"kind": "text", "heading": section["heading"], "text": section.get("text") or ""})
    if content.get("outputs_and_performance_indicators"):
        blocks.append({"kind": "text", "heading": labels["outputs"], "text": content["outputs_and_performance_indicators"]})
    if content.get("skills"):
        blocks.append({"kind": "text", "heading": labels["skills"], "text": content["skills"]})
    for number, block in enumerate(blocks, start=1):
        block["key"] = f"b{number}"
    return blocks


def document_view(version: JobDescriptionVersion, employee: Employee | None, *, prefix: str = "") -> dict:
    language = version.language if version.language in LABELS else "en"
    labels = LABELS[language]
    content = version.content or {}
    details = content.get("details") or {}
    name = employee.name if employee else ""
    zone = employee.timezone if employee else None
    effective = version.effective_date
    effective_text = (
        f"{effective.day} {effective:%B %Y}" if effective else (content.get("effective_date_text") or "")
    )
    approved_line = (
        labels["approved_line"].format(name=name, when=when_text(version.approved_at, zone), number=version.number)
        if version.approved_at
        else ""
    )
    return {
        "prefix": prefix,
        "language": language,
        "dir": "rtl" if language == "ar" else "ltr",
        "labels": labels,
        "name": name,
        "job_title": version.job_title,
        "department": version.department,
        "effective": effective_text,
        "version": version.number,
        "details": [(labels[key], details[key]) for key in DETAIL_ORDER if details.get(key)],
        "blocks": _blocks(content, labels),
        "acknowledgement": content.get("acknowledgement_text") or "",
        "approved_line": approved_line,
        "tall": set(),
        "tail": TAIL_NONE,
    }


def render_html(documents: list[dict]) -> str:
    first = documents[0] if documents else {"language": "en", "dir": "ltr", "labels": LABELS["en"], "name": ""}
    labels = first["labels"]
    title = labels["document"] + (f" - {first['name']}" if len(documents) == 1 and first["name"] else "")
    return _env.get_template(TEMPLATE).render(
        documents=documents,
        language=first["language"],
        dir=first["dir"],
        labels=labels,
        title=title,
        footer_line=labels["footer"],
        logo_uri=logo_data_uri(),
        font_css=font_face_css(),
        page_label=labels["page"],
        of_label=labels["of"],
        TAIL_BLOCK=TAIL_BLOCK,
        TAIL_ITEM=TAIL_ITEM,
    )


def _check(document_pages: dict[str, int], view: dict) -> tuple[set[str], bool]:
    """Blocks split across pages, and whether the signature block sits alone."""
    prefix = view["prefix"]
    split = set()
    for block in view["blocks"]:
        if view["tail"] == TAIL_ITEM and block is view["blocks"][-1]:
            continue  # its last item is laid out with the signature on purpose

        start = document_pages.get(f"start-{prefix}{block['key']}")
        end = document_pages.get(f"end-{prefix}{block['key']}")
        if start is not None and end is not None and start != end:
            split.add(block["key"])
    sign = document_pages.get(f"start-{prefix}sign")
    last = view["blocks"][-1]["key"] if view["blocks"] else None
    content_end = document_pages.get(f"end-{prefix}{last}") if last else None
    alone = sign is not None and content_end is not None and sign > content_end
    return split, alone


def layout(views: list[dict]):
    """Lay out, then fix tall blocks and a lonely signature block (at most 4 passes)."""
    document = _document(render_html(views))
    for _ in range(3):
        pages = _page_of(document)
        changed = False
        for view in views:
            split, alone = _check(pages, view)
            new_tall = split - view["tall"]
            if new_tall:
                view["tall"] |= new_tall
                changed = True
            if alone and view["tail"] < TAIL_ITEM and view["blocks"]:
                view["tail"] += 1
                changed = True
        if not changed:
            break
        document = _document(render_html(views))
    return document


def render_version_pdf(version: JobDescriptionVersion, employee: Employee | None) -> bytes:
    return layout([document_view(version, employee)]).write_pdf()


def render_combined_pdf(items: list[tuple[JobDescriptionVersion, Employee | None]]) -> bytes:
    views = [document_view(version, employee, prefix=f"d{index}-") for index, (version, employee) in enumerate(items, start=1)]
    return layout(views).write_pdf()
