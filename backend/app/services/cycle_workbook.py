"""Export only authorized attendance figures, without salary or media."""

from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from app.core.exceptions import ApiError
from app.services.cycle_review import PAGE, cycle_page

DURATIONS = {
    "expected": "Scheduled",
    "worked": "Worked",
    "normal": "Regular work",
    "payable": "Payable",
    "short": "Shortfall",
    "raw": "Raw late",
    "late": "After grace",
    "early": "Left early",
    "paid_break": "Paid break",
    "unpaid_break": "Unpaid break",
    "idle": "Idle",
    "before": "Before shift",
    "after": "After shift",
    "recorded": "All OT recorded",
    "approved": "OT approved",
    "pending": "OT pending",
    "rejected": "OT rejected",
    "recorded_only": "OT recorded only",
}
COUNTS = {
    "scheduled": "Scheduled days",
    "present": "Present",
    "absent": "Absent",
    "paid_leave": "Paid leave",
    "unpaid_leave": "Unpaid leave",
    "on_time": "On time",
    "grace": "Within grace",
    "late_days": "Late days",
    "early_days": "Left early days",
    "rest_days": "Rest days worked",
    "punctuality": "Punctual %",
    "unknown": "Unresolved days",
}


def _append(sheet, values, durations=None):
    sheet.append(
        [ILLEGAL_CHARACTERS_RE.sub("", val) if isinstance(val, str) else val for val in values]
    )
    for cell in sheet[sheet.max_row]:
        if isinstance(cell.value, str):
            cell.data_type = "s"  # Explicit text even for formula-looking employee names.
    if durations:
        for i, key in enumerate(DURATIONS, len(values) + 1):
            if durations.get(key) is not None:
                cell = sheet.cell(sheet.max_row, i, durations[key] / 86400)
                cell.number_format = "[h]:mm:ss"


def export_cycle(db, admin, start, end, employees):
    book = Workbook()
    summary = book.active
    summary.title = "Summary"
    daily = book.create_sheet("Daily Details")
    exceptions = book.create_sheet("Exceptions")
    _append(
        summary,
        ["Employee", "Team", "Role", "From", "To", "Review", *COUNTS.values(), *DURATIONS.values()],
    )
    _append(
        daily,
        [
            "Employee",
            "Date",
            "Status",
            "Leave",
            "Timezone",
            "Start",
            "End",
            "Arrival",
            "Last activity",
            "Sign-out",
            "Grace (min)",
            "Review",
            *DURATIONS.values(),
        ],
    )
    _append(exceptions, ["Employee", "Date", "Review"])
    ids = list(dict.fromkeys(employees))
    for i in range(0, len(ids), PAGE):
        selected = ids[i : i + PAGE]
        rows = cycle_page(db, admin, start, end, selected=selected)["rows"]
        by_id = {r["id"]: r for r in rows}
        if len(rows) != len(selected):
            raise ApiError("STALE_SELECTION", "Refresh the employee list and retry.", 409)
        for pid in selected:
            row = by_id[str(pid)]
            name = row["name"]
            totals = row["totals"]
            _append(
                summary,
                [
                    name,
                    ", ".join(row["teams"]),
                    row["job"],
                    start,
                    end,
                    ", ".join(row["review"]),
                    *(totals[k] for k in COUNTS),
                ],
                totals,
            )
            for reason in row["review"]:
                if reason.startswith("Payroll mismatch"):
                    _append(exceptions, [name, "Cycle", reason])
            for day in row["days"]:
                _append(
                    daily,
                    [
                        name,
                        day["date"],
                        day["status"],
                        day.get("leave"),
                        day.get("zone"),
                        *(
                            day.get(k)
                            for k in ("start", "end", "first", "last", "checkout", "grace")
                        ),
                        ", ".join(day["review"]),
                    ],
                    day,
                )
                if day["review"]:
                    _append(exceptions, [name, day["date"], ", ".join(day["review"])])
    for sheet in book:
        sheet.freeze_panes = "B2"
        sheet.auto_filter.ref = sheet.dimensions
        for cell in sheet[1]:
            cell.fill = PatternFill("solid", fgColor="4B1D52")
            cell.font = Font(color="FFFFFF", bold=True)
            sheet.column_dimensions[get_column_letter(cell.column)].width = (
                52
                if cell.value == "Review"
                else 30
                if cell.column <= 11
                else max(15, len(cell.value) + 4)
            )
    output = BytesIO()
    book.save(output)
    return output.getvalue()
