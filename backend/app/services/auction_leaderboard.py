"""The leaderboard (contract-m7.md): who earned the most points in a month, or in all time.

It shows totals of a period and names no task, so the veil over earlier winners' points does not
apply here.
"""

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.domain.auction_houses import performance
from app.models import Employee
from app.services import auction_houses
from app.services.auction_performance_data import (
    EARLIER,
    Calendar,
    Months,
    by_person,
    calendar,
    every_bucket,
    first_month,
    points,
    team_names,
)
from app.services.auction_performance_scope import LEADERBOARD, choose, house_badges, scope
from app.services.auction_task_common import Actor, number, person

TREND = 6  # months in the small line beside each person


def period_info(calendar_: Calendar, first: int) -> dict[str, str]:
    return {
        "period": calendar_.text,
        "now": performance.month_text(calendar_.now),
        "first": performance.month_text(first),
    }


def leaderboard(
    db: Session, reader: Actor, period: str | None, house_id: UUID | None
) -> dict[str, Any]:
    """``Leaderboard``. The number of queries does not grow with people, houses or months."""
    calendar_ = calendar(db, reader.company_id, period)
    scope_ = scope(db, reader, LEADERBOARD)
    chosen = choose(scope_, reader, house_id)
    all_time = calendar_.month is None
    earned = points(
        db, reader.company_id, chosen.ids, Months(calendar_, TREND, earlier=all_time)
    )
    months = {bucket: by_person(houses) for bucket, houses in earned.items() if bucket != EARLIER}
    trend = [months.get(bucket, {}) for bucket in range(TREND)]
    now = by_person(every_bucket(earned)) if all_time else trend[-1]
    first = first_month(db, reader.company_id, chosen.ids, calendar_)
    compared = not all_time and calendar_.last > first
    place = performance.places(now)
    place_before = performance.places(trend[-2])
    people = auction_houses.people(db, reader.company_id, employee_ids=now)
    teams = team_names(db, reader.company_id, people.values())

    def row(employee_id: UUID) -> dict[str, Any]:
        one, total = people["employee", employee_id], now[employee_id]
        before = place_before.get(employee_id)
        return {
            "place": place[employee_id],
            "person": person(one),
            "team": teams.get(one["team_id"]),
            "points": number(total),
            "moved": before - place[employee_id] if compared and before is not None else None,
            "gain": number(total - trend[-2].get(employee_id, Decimal(0))) if compared else None,
            "trend": [number(month.get(employee_id, Decimal(0))) for month in trend],
        }

    ranked = sorted(
        (one for one in now if ("employee", one) in people),
        key=lambda one: (place[one], people["employee", one]["name"].casefold(), str(one)),
    )
    me = reader.id if isinstance(reader, Employee) else reader.employee_id
    return {
        **period_info(calendar_, first),
        "houses": house_badges(db, scope_),
        "house_id": str(chosen.house_id) if chosen.house_id else None,
        "left_out": scope_.left_out,
        "rows": [row(one) for one in ranked],
        "me": str(me) if me else None,
    }
