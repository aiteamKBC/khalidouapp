"""Automatic lateness deductions for one scoped page. Never create a payroll run."""

from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import load_only

from app.models import EmployeeWorkProfile, PayrollEntry, PayrollRun
from app.services.deductions import attendance_deductions, company_policies, deduction_summary
from app.services.payroll import FROZEN_RUN_STATUSES, payroll_period_bounds


def _detail(item, *, frozen):
    # Payroll snapshots contain other private figures. Only expose the fields
    # shown in the HR deductions report, never the snapshot or salary inputs.
    return {
        "deduct_days": item["deduct_days"],
        "amount": item["amount"],
        "currency": item["currency"],
        "threshold_minutes": item["threshold_minutes"],
        "late_minutes": item["late_minutes"],
        "reason": item["reason"],
        "frozen": frozen,
    }


def _approved_days(db, company, ids, first, last):
    # Older runs have only an ending month. Include next month's label when
    # the selection covers dates on or after the 26th, then clip exactly.
    last_label = (last.replace(day=28) + timedelta(days=4)).replace(day=1)
    entries = db.execute(
        select(
            PayrollEntry.employee_id,
            PayrollRun.month,
            PayrollRun.period_start,
            PayrollRun.period_end,
            PayrollEntry.calculation_snapshot,
        )
        .join(PayrollRun, PayrollRun.id == PayrollEntry.payroll_run_id)
        .where(
            PayrollRun.company_id == company,
            PayrollEntry.company_id == company,
            PayrollEntry.employee_id.in_(ids),
            PayrollRun.status.in_(FROZEN_RUN_STATUSES),
            or_(
                and_(PayrollRun.period_start <= last, PayrollRun.period_end >= first),
                and_(
                    or_(PayrollRun.period_start.is_(None), PayrollRun.period_end.is_(None)),
                    PayrollRun.month.between(first.replace(day=1), last_label),
                ),
            ),
        )
        .order_by(PayrollRun.month, PayrollRun.id)
    )
    frozen = {}
    for pid, month, start, end, snapshot in entries:
        if not start or not end:
            start, end = payroll_period_bounds(month)
        start, end = max(start, first), min(end, last)
        # No deduction in an approved period is an authoritative zero.
        for offset in range((end - start).days + 1):
            frozen.setdefault((pid, start + timedelta(days=offset)), None)
        for entry in (snapshot or {}).get("automatic_lateness_deductions", []):
            day = date.fromisoformat(entry["date"])
            if start <= day <= end and entry.get("employee_id", str(pid)) == str(pid):
                frozen[pid, day] = _detail(entry, frozen=True)
    return frozen


def cycle_deductions(db, company, people, pairs, stored, first, last):
    people_by_id = {person.id: person for person in people}
    charges = _approved_days(db, company, list(people_by_id), first, last)
    policies = company_policies(db, company)
    if not any(rule.enabled and rule.starts_on <= last for rule in policies):
        return charges
    # Reuse the read-only attendance projection. No extra timeline requests.
    candidates = defaultdict(list)
    for person, day in pairs:
        key = person.id, day
        row = stored.get(key)
        if (
            key in charges
            or not row
            or not row.actual_first_activity_at
            or row.deductible_late_seconds <= 0
        ):
            continue
        if person.last_working_day and day > person.last_working_day:
            continue
        candidates[person.id].append(row)
    if not candidates:
        return charges
    profiles = db.scalars(
        select(EmployeeWorkProfile)
        .options(
            load_only(
                EmployeeWorkProfile.employee_id,
                EmployeeWorkProfile.salary_amount,
                EmployeeWorkProfile.salary_currency,
                EmployeeWorkProfile.salary_type,
                EmployeeWorkProfile.required_daily_minutes,
                raiseload=True,
            )
        )
        .where(
            EmployeeWorkProfile.company_id == company,
            EmployeeWorkProfile.employee_id.in_(candidates.keys()),
        )
    )
    for profile in profiles:
        pid = profile.employee_id
        for item in attendance_deductions(people_by_id[pid], profile, candidates[pid], policies):
            charges[pid, date.fromisoformat(item["date"])] = _detail(item, frozen=False)
    return charges


def attach_deductions(summary, days, pid, charges):
    items = []
    for day in days:
        charge = charges.get((pid, date.fromisoformat(day["date"])))
        if charge:
            day["deduction"] = charge
            items.append(charge)
    report = deduction_summary(items)
    summary["totals"]["deductions"] = report["total_days"]
    summary["deduction_amounts"] = report["totals_by_currency"]
