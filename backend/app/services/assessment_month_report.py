"""Spec 024 phases 6 and 8: the monthly questionnaire report as a PDF (HR only).

Built from the figures of the company insights page
(``assessment_company_insights.build`` and ``actions``) and from every other
questionnaire of the month (``assessment_report_detail``), with the print stack
of the other assessment reports. Two files:

- the report: nobody is named, an action's owner and its free description stay
  out, and a figure that could point to one person is taken out (``shareable``);
- the report with names, for HR and General Admin only: small teams are marked,
  and it lists who may need attention, whose answers need checking and who has
  not finished. Each download is written to the audit log on its own.
"""

from __future__ import annotations

import math
from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments.period_figures import SMALL_GROUP_BELOW
from app.models.hci_content import HciContentVersion
from app.services import assessment_company_insights as insights
from app.services import (
    assessment_period_reading,
    assessment_report_detail,
    assessment_report_detail_view as detail_view,
)
from app.services import assessment_report_render as render
from app.services.assessment_access import AssessmentAccess
from app.services.assessment_export_pdf import text_dir
from app.services.assessment_open import can_view_wellbeing
from app.services.assessment_report_detail_labels import DETAIL_LABELS
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit
from app.services.report_assets import font_face_css, logo_data_uri

COMPANY, NO_TEAM = "company", "no_team"
TEAMS_PER_TABLE = 6
MINUS = "\u2212"

LABELS = {
    "en": {
        "title": "Monthly questionnaire report",
        "confidential": "Confidential",
        "figures_as_of": "Figures as of",
        "state": "Month",
        "final": "Final",
        "open": "Still open",
        "compared": "Compared with",
        "nothing": "No earlier month",
        "prepared": "Prepared",
        "sent": "Questionnaires given",
        "answered": "Questionnaires answered",
        "rate": "Answered",
        "participation": "Participation",
        "participation_note": (
            "Questionnaires answered out of those given this month. One person can have several."
        ),
        "company": "Company",
        "no_team": "No team",
        "count_of": "{n} of {total}",
        "company_results": "Company results",
        "company_note": (
            "Average score of each topic. The bar runs from the lowest to the highest point "
            "of the scale."
        ),
        "marker_note": "The dark line on a bar is the average of {month}.",
        "same_note": (
            "Same people is the change among the people who answered in both months, "
            "with their number."
        ),
        "topic": "Topic",
        "average": "Average",
        "change": "Change",
        "same_people": "Same people",
        "answers": "Answers",
        "scale": "Scale {low} to {high}",
        "no_results": "No scored answers this month.",
        "team_results": "Team results",
        "team_note": "Average score of each topic by team.",
        "small_moves": "Fewer than {n} answers: one person can move these a lot",
        "small_note": "* Fewer than {n} answers: read this figure with care.",
        "teams_group": "Teams {first} to {last} of {total}",
        "no_teams": "No team results this month.",
        "changes": "Changes",
        "changes_note": "The largest differences from {month}, for the company and each team.",
        "rises": "Largest rises",
        "falls": "Largest falls",
        "no_move": "None.",
        "no_compare": "There is no earlier month to compare with.",
        "now_at": "now {mean}",
        "answers_n": "{n} answers",
        "answers_1": "1 answer",
        "actions": "Actions",
        "actions_note": "Actions on a finding of this month or an earlier one.",
        "no_actions": "No actions are recorded.",
        "status_open": "Open",
        "status_done": "Done",
        "status_dropped": "Dropped",
        "due": "Due {day}",
        "found": "Found in {month}",
        "progress": "{then} then, {now} in {month}",
        "sep": ", ",
        "footer": "Confidential. For HR use only. Averages and counts only: nobody is named.",
        "page": "Page",
        "of": "of",
    },
    "ar": {
        "title": "تقرير الاستبيانات الشهري",
        "confidential": "سري",
        "figures_as_of": "الأرقام حتى",
        "state": "الشهر",
        "final": "نهائي",
        "open": "ما زال مفتوحاً",
        "compared": "المقارنة مع",
        "nothing": "لا يوجد شهر سابق",
        "prepared": "تاريخ الإعداد",
        "sent": "الاستبيانات المرسلة",
        "answered": "الاستبيانات المُجابة",
        "rate": "نسبة الإجابة",
        "participation": "المشاركة",
        "participation_note": (
            "عدد الاستبيانات المُجابة من بين المرسلة هذا الشهر. قد يكون للشخص الواحد أكثر من "
            "استبيان."
        ),
        "company": "الشركة",
        "no_team": "بلا فريق",
        "count_of": "{n} من {total}",
        "company_results": "نتائج الشركة",
        "company_note": "متوسط درجة كل محور. يمتد الشريط من أدنى نقطة في المقياس إلى أعلاها.",
        "marker_note": "الخط الداكن على الشريط هو متوسط {month}.",
        "same_note": ("«الأشخاص أنفسهم» هو التغيّر لدى من أجابوا في الشهرين، ومعه عددهم."),
        "topic": "المحور",
        "average": "المتوسط",
        "change": "التغيّر",
        "same_people": "الأشخاص أنفسهم",
        "answers": "الإجابات",
        "scale": "المقياس من {low} إلى {high}",
        "no_results": "لا توجد إجابات محتسبة هذا الشهر.",
        "team_results": "نتائج الفرق",
        "team_note": "متوسط درجة كل محور حسب الفريق.",
        "small_moves": "أقل من {n} إجابات: قد يغيّرها شخص واحد كثيرًا",
        "small_note": "* أقل من {n} إجابات: يُقرأ هذا الرقم بحذر.",
        "teams_group": "الفرق {first} إلى {last} من {total}",
        "no_teams": "لا توجد نتائج للفرق هذا الشهر.",
        "changes": "التغيّرات",
        "changes_note": "أكبر الفروق عن {month}، للشركة ولكل فريق.",
        "rises": "أكبر الارتفاعات",
        "falls": "أكبر الانخفاضات",
        "no_move": "لا يوجد.",
        "no_compare": "لا يوجد شهر سابق للمقارنة.",
        "now_at": "الآن {mean}",
        "answers_n": "عدد الإجابات {n}",
        "answers_1": "إجابة واحدة",
        "actions": "الإجراءات",
        "actions_note": "إجراءات على نتيجة من هذا الشهر أو من شهر سابق.",
        "no_actions": "لا توجد إجراءات مسجلة.",
        "status_open": "مفتوح",
        "status_done": "منجز",
        "status_dropped": "متروك",
        "due": "الموعد {day}",
        "found": "نتيجة {month}",
        "progress": "كان {then} وأصبح {now} في {month}",
        "sep": "، ",
        "footer": "سري. لاستخدام الموارد البشرية فقط. متوسطات وأعداد فقط: لا يُذكر اسم أي شخص.",
        "page": "صفحة",
        "of": "من",
    },
}
for _language, _words in DETAIL_LABELS.items():
    LABELS[_language].update(_words)


def month_text(period: str | None, language: str) -> str:
    """ "2026-12" -> "December 2026" / "ديسمبر 2026"."""
    if not period:
        return ""
    if language != "ar":
        return render.period_text(period)
    year, month = period.split("-")
    return f"{render.MONTHS['ar'][int(month) - 1]} {year}"


def file_name(period: str, named: bool = False) -> str:
    return f"khaliduo-questionnaires-{period}{'-with-names' if named else ''}.pdf"


def _mean(value) -> str:
    return "" if value is None else f"{value:.1f}"


def _signed(value) -> str:
    """+0.5, −1.0 (a real minus sign), 0.0; empty when there is nothing to compare."""
    if value is None:
        return ""
    return f"{'+' if value > 0 else MINUS if value < 0 else ''}{abs(value):.1f}"


def _place(value, low: float, high: float) -> float:
    """Where a value stands on its scale, in percent."""
    if value is None or high <= low:
        return 0.0
    return round(100 * max(0.0, min(1.0, (value - low) / (high - low))), 1)


def _participation(detail: dict, name) -> dict:
    """Every questionnaire of the month, also the check-ins and profiles."""
    rows = [
        {
            "name": name(row["team_key"]),
            "company": row["team_key"] == COMPANY,
            "assigned": row["assigned"],
            "submitted": row["submitted"],
            "width": round(100 * row["submitted"] / row["assigned"], 1) if row["assigned"] else 0,
        }
        for row in detail["participation"]["rows"]
        if row["assigned"] or row["team_key"] == COMPANY
    ]
    whole = next((row for row in rows if row["company"]), None)
    return {"rows": rows, "total": whole}


def _company_tests(data: dict, topic) -> list[dict]:
    tests = []
    for test in data["tests"]:
        rows, scales = [], set()
        for item in data["dimensions"]:
            cell = data["company"].get(item["key"])
            if item["instrument_id"] != test["instrument_id"] or cell is None:
                continue
            low, high = item["scale_min"], item["scale_max"]
            scales.add((low, high))
            rows.append(
                {
                    "name": topic(item),
                    "mean": _mean(cell["mean"]),
                    "width": _place(cell["mean"], low, high),
                    "previous": None
                    if cell["previous_mean"] is None
                    else _place(cell["previous_mean"], low, high),
                    "change": _signed(cell["change"]),
                    "same": _signed(cell["matched_change"]),
                    "same_count": cell["matched_count"],
                    "count": cell["count"],
                    "small": cell["small"],
                    "hidden": cell.get("hidden", False),
                }
            )
        if rows:
            low, high = min(scales)
            tests.append(
                {
                    **test,
                    "rows": rows,
                    "scale": (render.number(low), render.number(high))
                    if len(scales) == 1
                    else None,
                }
            )
    return tests


def _team_tables(data: dict, topic, name, labels: dict) -> list[dict]:
    """Topics down, teams across, at most six teams a table (balanced)."""
    keys = [team["key"] for team in data["teams"] if team["key"] in data["by_team"]]
    if not keys:
        return []
    size = math.ceil(len(keys) / math.ceil(len(keys) / TEAMS_PER_TABLE))
    tables = []
    for start in range(0, len(keys), size):
        chosen = keys[start : start + size]
        groups = []
        for test in data["tests"]:
            rows = []
            for item in data["dimensions"]:
                if item["instrument_id"] != test["instrument_id"]:
                    continue
                cells = [data["by_team"][key].get(item["key"]) for key in chosen]
                company = data["company"].get(item["key"])
                if company is None or not any(cells):
                    continue
                rows.append(
                    {
                        "name": topic(item),
                        "company": _mean(company["mean"]),
                        "cells": [
                            {
                                "mean": _mean(cell["mean"]),
                                "small": cell["small"],
                                "hidden": cell.get("hidden", False),
                            }
                            if cell
                            else None
                            for cell in cells
                        ],
                    }
                )
            if rows:
                groups.append({"title": test["title"], "code": test["code"], "rows": rows})
        caption = labels["teams_group"].format(
            first=start + 1, last=start + len(chosen), total=len(keys)
        )
        tables.append(
            {
                "teams": [name(key) for key in chosen],
                "groups": groups,
                "caption": caption if len(keys) > size else "",
            }
        )
    return tables


def _moves(rows: list[dict], topics: dict, name, labels: dict) -> list[dict]:
    return [
        {
            "place": name(row["team_key"]),
            "topic": topics.get(row["key"], ""),
            "change": _signed(row["change"]),
            "now": labels["now_at"].format(mean=_mean(row["mean"])),
            "answers": labels["answers_1"]
            if row["count"] == 1
            else labels["answers_n"].format(n=row["count"]),
            "small": row["count"] < SMALL_GROUP_BELOW,
        }
        for row in rows
    ]


def _actions(rows: list[dict], topics: dict, name, labels: dict, language: str) -> list[dict]:
    shown = []
    for row in rows:
        progress = row["progress"]
        key = f"{row['instrument_id']}:{row['dimension']}"
        shown.append(
            {
                "title": row["title"],
                "status": row["status"],
                "status_text": labels[f"status_{row['status']}"],
                "place": name(row["team_id"] or COMPANY),
                "topic": topics.get(key) or row["dimension"] or "",
                "found": labels["found"].format(month=month_text(row["period"], language)),
                "due": labels["due"].format(day=render.day_text(row["due_date"], language))
                if row["due_date"]
                else "",
                "progress": labels["progress"].format(
                    then=_mean(progress["then"]),
                    now=_mean(progress["now"]),
                    month=month_text(progress["now_period"], language),
                )
                if progress and progress["now"] is not None
                else "",
                "change": _signed(progress["change"]) if progress else "",
            }
        )
    return shown


def _marks(tables: list[dict], tests: list[dict], kind: str) -> bool:
    cells = [
        cell for t in tables for g in t["groups"] for row in g["rows"] for cell in row["cells"]
    ]
    return any(cell and cell[kind] for cell in [*cells, *(row for t in tests for row in t["rows"])])


def report_context(
    data: dict,
    detail: dict,
    actions: list[dict],
    language: str = "en",
    arabic: dict | None = None,
    texts: dict | None = None,
) -> dict:
    """Template values from the insights answer and the detail of the same month.

    ``arabic``: {instrument_id: {title, topics}}; ``texts``: the AI readings per
    scope. The people are printed when ``detail["named"]`` is there; without
    them every figure that could point to one person goes first.
    """
    language = "ar" if language == "ar" else "en"
    labels = LABELS[language]
    arabic = (arabic or {}) if language == "ar" else {}
    named = detail["named"] is not None
    if not named:
        data, detail, actions = detail_view.shareable(data, detail, actions)
    teams = {**detail["teams"], **{team["key"]: team["name"] for team in data["teams"]}}
    order = sorted(
        detail["teams"], key=lambda key: (key == NO_TEAM, detail["teams"][key].casefold())
    )

    def name(key: str) -> str:
        if key in (COMPANY, NO_TEAM):
            return labels[key]
        return teams.get(key, "")

    def topic(item: dict) -> str:
        names = arabic.get(item["instrument_id"], {}).get("topics", {})
        return names.get(item["name"]) or item["name"]

    data = {
        **data,
        "tests": [
            {**test, "title": arabic.get(test["instrument_id"], {}).get("title") or test["title"]}
            for test in data["tests"]
        ],
    }
    titles = {test["instrument_id"]: test["title"] for test in data["tests"]}
    topics = {
        item["key"]: f"{titles.get(item['instrument_id'], item['code'])}: {topic(item)}"
        for item in data["dimensions"]
    }
    before = month_text(data["compare"], language)
    movers = data["movers"]
    tests = _company_tests(data, topic)
    tables = _team_tables(data, topic, name, labels)
    personal = detail_view.as_insights(detail, ("checkin", "profile"))
    personal["tests"] = [
        {**test, "title": arabic.get(test["instrument_id"], {}).get("title") or test["title"]}
        for test in personal["tests"]
    ]
    personal["teams"] = [{"key": key, "name": teams[key]} for key in order]
    person_tables = _team_tables(personal, topic, name, labels)
    title = labels["people_title" if named else "title"]
    return {
        **detail_view.context(detail, texts or {}, labels, language, arabic, name, order),
        "heading": title,
        "language": language,
        "dir": "rtl" if language == "ar" else "ltr",
        "labels": labels,
        "title": f"{title} - {month_text(data['period'], language)}",
        "month": month_text(data["period"], language),
        "before": before,
        "state": labels["final" if data["frozen"] else "open"],
        "as_of": render.day_text(data["as_of"], language),
        "prepared": render.day_text(date.today(), language),
        "participation": _participation(detail, name),
        "tests": tests,
        "team_tables": tables,
        "person_tables": person_tables,
        "any_small": named and _marks([*tables, *person_tables], tests, "small"),
        "any_hidden": _marks([*tables, *person_tables], tests, "hidden"),
        "small_note": labels["small_note"].format(n=data["small_group_below"]),
        "small_moves": labels["small_moves"].format(n=data["small_group_below"]),
        "rises": _moves(movers["rises"], topics, name, labels),
        "falls": _moves(movers["falls"], topics, name, labels),
        "actions": _actions(actions, topics, name, labels, language),
        "tdir": text_dir,
        "logo_uri": logo_data_uri(),
        "font_css": font_face_css(),
        "footer_line": labels["people_footer" if named else "footer"],
        "page_label": labels["page"],
        "of_label": labels["of"],
    }


def report_html(
    data: dict,
    detail: dict,
    actions: list[dict],
    language: str = "en",
    arabic: dict | None = None,
    texts: dict | None = None,
) -> str:
    template = render._env.get_template("month_report.html.j2")
    return template.render(**report_context(data, detail, actions, language, arabic, texts))


def _arabic_texts(db: Session, company_id: UUID, instrument_ids: list[str]) -> dict:
    """Arabic title and topic names from the newest version of each test, where it has them."""
    texts: dict[str, dict] = {}
    for instrument_id, metadata, items in db.execute(
        select(
            HciContentVersion.instrument_id,
            HciContentVersion.source_metadata,
            HciContentVersion.items,
        )
        .where(
            HciContentVersion.company_id == company_id,
            HciContentVersion.instrument_id.in_([UUID(value) for value in instrument_ids]),
            HciContentVersion.status != "draft",
        )
        .order_by(HciContentVersion.sequence)
    ):
        entry = texts.setdefault(str(instrument_id), {"title": "", "topics": {}})
        entry["title"] = (metadata or {}).get("title_ar") or entry["title"]
        for item in items or []:
            if item.get("section") and item.get("section_ar"):
                entry["topics"][item["section"]] = item["section_ar"]
    return texts


def download(
    db: Session, access: AssessmentAccess, period: date | None, language: str, named: bool = False
) -> tuple[bytes, str]:
    """(PDF, file name) of one month; 404 when the month has no results.

    ``named`` prints the people too. Well-being follows the viewer's own grant.
    """
    access.require_hr()
    company = access.admin.company_id
    data = insights.build(db, company, period)
    if data["period"] is None:
        raise ApiError("ASSESSMENT_PERIOD_NOT_FOUND", "There are no results for this month.", 404)
    month = insights.parse_period(data["period"])
    actions = insights.actions(db, company, month)
    detail = assessment_report_detail.build(
        db, company, month, wellbeing=can_view_wellbeing(db, access), named=named
    )
    texts = assessment_period_reading.report_texts(db, company, data, language)
    arabic = (
        _arabic_texts(
            db,
            company,
            list({test["instrument_id"] for test in [*data["tests"], *detail["tests"]]}),
        )
        if language == "ar"
        else None
    )
    db.commit()  # Do not hold a database connection while the file is laid out.
    content = render.render_pdf(report_html(data, detail, actions, language, arabic, texts))
    record_audit_log(
        db,
        access.admin,
        "assessment_month_names_report_downloaded"
        if named
        else "assessment_month_report_downloaded",
        "assessment_period",
        details={"period": data["period"], "language": language, "frozen": data["frozen"]},
    )
    commit(db)
    return content, file_name(data["period"], named)
