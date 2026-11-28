"""One automatic penalty per attendance day; reads never append charges."""

from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import DailyAttendance, Employee, EmployeeWorkProfile, LatenessDeductionPolicy


def company_policies(db: Session, company_id: UUID) -> list[LatenessDeductionPolicy]:
    return list(
        db.scalars(
            select(LatenessDeductionPolicy)
            .where(LatenessDeductionPolicy.company_id == company_id)
            .order_by(
                LatenessDeductionPolicy.starts_on.desc(),
                LatenessDeductionPolicy.created_at.desc(),
                LatenessDeductionPolicy.id.desc(),
            )
        ).all()
    )


def serialize_policy(policy: LatenessDeductionPolicy) -> dict:
    return {
        "id": str(policy.id),
        "starts_on": policy.starts_on.isoformat(),
        "enabled": policy.enabled,
        "brackets": policy.brackets,
        "created_at": policy.created_at.isoformat(),
    }


def attendance_deductions(
    employee: Employee,
    profile: EmployeeWorkProfile,
    attendance: list[DailyAttendance],
    policies: list[LatenessDeductionPolicy],
) -> list[dict]:
    def revision_key(policy: LatenessDeductionPolicy):
        created = policy.created_at or datetime.min.replace(tzinfo=UTC)
        created = created.replace(tzinfo=UTC) if created.tzinfo is None else created.astimezone(UTC)
        return policy.starts_on, created, str(policy.id)

    policies = sorted(policies, key=revision_key, reverse=True)
    salary = Decimal(str(profile.salary_amount or 0))
    daily_rate = (
        salary * Decimal(profile.required_daily_minutes or 480) / Decimal(60)
        if profile.salary_type == "hourly"
        else salary / Decimal(30)
    )
    result = []
    # A day is a stable key even when attendance is refreshed repeatedly.
    for row in {item.work_date: item for item in attendance}.values():
        if (
            row.company_id != employee.company_id
            or row.employee_id != employee.id
            or row.actual_first_activity_at is None
            or row.deductible_late_seconds <= 0
        ):
            continue
        policy = next(
            (
                p
                for p in policies
                if p.company_id == employee.company_id and p.starts_on <= row.work_date
            ),
            None,
        )
        if policy is None or not policy.enabled:
            continue
        matching = [b for b in policy.brackets if row.raw_late_seconds >= b["after_minutes"] * 60]
        if not matching:
            continue
        bracket = max(matching, key=lambda b: b["after_minutes"])
        days = Decimal(str(bracket["deduct_days"]))
        amount = (days * daily_rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        result.append(
            {
                "id": f"lateness:{employee.id}:{row.work_date}",
                "employee_id": str(employee.id),
                "employee_name": employee.name,
                "date": row.work_date.isoformat(),
                "policy_id": str(policy.id),
                "late_minutes": round(row.raw_late_seconds / 60, 2),
                "threshold_minutes": bracket["after_minutes"],
                "deduct_days": float(days),
                "amount": float(amount),
                "currency": profile.salary_currency or "EGP",
                "reason": bracket.get("note") or "Automatic lateness deduction",
            }
        )
    return sorted(result, key=lambda r: (r["date"], r["employee_name"]), reverse=True)


def deduction_summary(rows: list[dict]) -> dict:
    totals: dict[str, Decimal] = {}
    for row in rows:
        currency = row["currency"]
        totals[currency] = totals.get(currency, Decimal(0)) + Decimal(str(row["amount"]))
    return {
        "rows": rows,
        "count": len(rows),
        "total_days": float(sum((Decimal(str(r["deduct_days"])) for r in rows), Decimal(0))),
        "totals_by_currency": {key: float(value) for key, value in totals.items()},
    }
