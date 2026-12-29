"""Export only authorized attendance figures, without salary or media."""

from datetime import timedelta
from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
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
    "extra": "Shift OT",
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
    "deductions": "Deductions (days)",
    "early_days": "Left early days",
    "rest_days": "Rest days worked",
    "punctuality": "Punctual %",
    "unknown": "Unresolved days",
}


DAY_COLORS = {
    "on_time": "DAF5E9",
    "grace": "FFF2C8",
    "late": "FFE1CB",
    "absent": "FFDCE4",
    "leave": "DFEEFF",
    "rest_work": "EEE4FF",
    "flex": "DAF5E9",
    "unknown": "FFF1D6",
}


def _append(sheet, values, durations=None, *, header=False, days=()):
    cells = []
    for i, value in enumerate(values, 1):
        cell = WriteOnlyCell(sheet)
        if isinstance(value, str):
            cell.value = ILLEGAL_CHARACTERS_RE.sub("", value)
            cell.data_type = "s"  # Treat formula-looking employee names as literal text.
        else:
            cell.value = value
        if header:
            cell.fill = PatternFill("solid", fgColor="4B1D52")
            cell.font = Font(color="FFFFFF", bold=True)
            sheet.column_dimensions[get_column_letter(i)].width = (
                52 if value == "Review" else 30 if i <= 11 else max(15, len(value) + 4)
            )
        cells.append(cell)
    if durations:
        for key in DURATIONS:
            value = durations.get(key)
            cell = WriteOnlyCell(sheet, value=None if value is None else value / 86400)
            cell.number_format = "[h]:mm:ss"
            cells.append(cell)
    for day in days:
        status = day["status"]
        cell = WriteOnlyCell(sheet, value=status.replace("_", " ").capitalize())
        cell.fill = PatternFill("solid", fgColor=DAY_COLORS.get(status, "F2F3F6"))
        cells.append(cell)
    sheet.append(cells)


def export_cycle(db, admin, start, end, employees):
    if (end - start).days not in range(62):
        raise ApiError("INVALID_RANGE", "Choose a period of 1 to 62 days.", 400)
    book = Workbook(write_only=True)
    output = BytesIO()
    try:
        _write_book(book, db, admin, start, end, employees)
    finally:
        # Saving disposes openpyxl's temporary buffers, even on a stale selection.
        # A failed build propagates the exception and never returns partial bytes.
        book.save(output)
    return output.getvalue()


def _write_book(book, db, admin, start, end, employees):
    summary = book.create_sheet("Summary")
    daily = book.create_sheet("Daily Details")
    exceptions = book.create_sheet("Exceptions")
    for sheet in book:
        sheet.freeze_panes = "B2"
    dates = [(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)]
    _append(
        summary,
        [
            "Employee",
            "Team",
            "Role",
            "From",
            "To",
            "Review",
            *COUNTS.values(),
            "Deduction amount",
            "Currency",
            *DURATIONS.values(),
            *dates,
        ],
        header=True,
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
            "Deductions (days)",
            "Deduction amount",
            "Currency",
            "Rule (min)",
            "Deduction reason",
            "Deduction source",
            *DURATIONS.values(),
        ],
        header=True,
    )
    _append(exceptions, ["Employee", "Date", "Review"], header=True)
    ids = list(dict.fromkeys(employees))
    exception_count = 0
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
            amounts = row["deduction_amounts"]
            # A custom range can span a currency change. Never add unlike currencies.
            if len(amounts) > 1:
                amount = " / ".join(
                    f"{value:.2f} {currency}" for currency, value in amounts.items()
                )
                currency = "Mixed"
            else:
                currency, amount = next(iter(amounts.items()), (None, 0))
            if not any(d.get("from") for d in row["days"]):
                amount = None
                totals = {key: None for key in totals} | {"unknown": totals["unknown"]}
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
                    amount,
                    currency,
                ],
                totals,
                days=row["days"],
            )
            for reason in row["review"]:
                if reason.startswith("Payroll mismatch"):
                    _append(exceptions, [name, "Cycle", reason])
                    exception_count += 1
            for day in row["days"]:
                charge = day.get("deduction", {})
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
                        charge.get("deduct_days"),
                        charge.get("amount"),
                        charge.get("currency"),
                        charge.get("threshold_minutes"),
                        charge.get("reason"),
                        ("Approved payroll" if charge["frozen"] else "Automatic")
                        if charge
                        else None,
                    ],
                    day,
                )
                if day["review"]:
                    _append(exceptions, [name, day["date"], ", ".join(day["review"])])
                    exception_count += 1
    summary.auto_filter.ref = (
        f"A1:{get_column_letter(8 + len(COUNTS) + len(DURATIONS) + len(dates))}{1 + len(ids)}"
    )
    daily.auto_filter.ref = (
        f"A1:{get_column_letter(18 + len(DURATIONS))}{1 + len(ids) * len(dates)}"
    )
    exceptions.auto_filter.ref = f"A1:C{1 + exception_count}"
