"""House work across stages. Scope first, then filter, summarize, and page in SQL."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import case, exists, func, or_, select
from sqlalchemy.orm import Session

from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAward,
    TaskAwardShare,
    TaskSubmission,
    TaskPointEntry,
)
from app.services import auction_shares, auction_viewers
from app.services.auction_performance_data import calendar
from app.services.auction_points import amounts
from app.services.auction_scope import managed_house, works_on
from app.services.auction_task_common import number

PAGE = 25


def page(
    db: Session,
    actor: AdminUser | Employee,
    offset: int,
    *,
    employee_id: UUID | None = None,
    house_id: UUID | None = None,
    period: str = "all",
    team: str | None = None,
) -> dict:
    manager = isinstance(actor, AdminUser)
    if not manager:
        employee_id = actor.id
    cal = calendar(db, actor.company_id, period)
    from app.domain.auction_houses.workday import on_time
    from app.services.auction_deadlines import overdue

    now = datetime.now(UTC)
    filters = [
        Task.company_id == actor.company_id,
        TaskAward.company_id == actor.company_id,
        TaskAward.house_id == Task.house_id,
        AuctionHouse.company_id == actor.company_id,
        or_(
            TaskAward.state == "active",
            TaskAward.failed_at.is_not(None),
            TaskAward.posted_at.is_not(None),
        ),
        managed_house(actor) if manager else works_on(actor),
    ]
    if house_id:
        filters.append(Task.house_id == house_id)
    if employee_id:
        filters.append(
            or_(
                TaskAward.employee_id == employee_id,
                exists().where(
                    TaskAwardShare.award_id == TaskAward.id,
                    TaskAwardShare.employee_id == employee_id,
                    TaskAwardShare.state == "accepted",
                ),
            )
        )
    at = func.coalesce(TaskAward.posted_at, TaskAward.failed_at, TaskAward.created_at)
    if cal.month is not None:
        filters.extend([at >= cal.start(cal.month), at < cal.start(cal.month + 1)])
    last_reply = (
        select(TaskSubmission.state)
        .where(TaskSubmission.award_id == TaskAward.id)
        .order_by(TaskSubmission.revision.desc())
        .limit(1)
        .scalar_subquery()
    )
    phase = case(
        (TaskAward.posted_at.is_not(None), "done"),
        (TaskAward.failed_at.is_not(None), "failed"),
        (Task.status != "active", "archived"),
        (last_reply == "returned", "returned"),
        else_=Task.stage,
    )

    def scoped(*columns):
        return (
            select(*columns)
            .select_from(TaskAward)
            .join(Task, Task.id == TaskAward.task_id)
            .join(AuctionHouse, AuctionHouse.id == Task.house_id)
            .where(*filters)
        )

    teams = []
    if manager:
        teams = list(
            db.scalars(
                scoped(TaskAward.team_label)
                .where(TaskAward.team_label.is_not(None))
                .distinct()
                .order_by(TaskAward.team_label)
                .limit(200)
            )
        )
    if team:
        filters.append(TaskAward.team_label == team)

    # Preserve the statistics page's clock: first hand-in, never the manager's review time.
    def delivery(column):
        return (
            select(column)
            .where(
                TaskSubmission.award_id == TaskAward.id,
                TaskSubmission.company_id == actor.company_id,
            )
            .correlate(TaskAward)
            .scalar_subquery()
        )

    handed = delivery(func.min(TaskSubmission.submitted_at))
    changes = delivery(func.count(case((TaskSubmission.state == "returned", 1))))
    records = scoped(
        TaskAward.id, Task.id.label("task_id"), phase.label("phase"), Task.deadline, Task.deadline_time
    ).subquery()
    counts = dict(db.execute(select(records.c.phase, func.count()).group_by(records.c.phase)).all())
    late = db.scalar(
        select(func.count())
        .select_from(records)
        .where(records.c.phase.in_(["working", "held", "returned"]), overdue(now, records.c))
    )
    # A fixed set of reads across the selection, independent of page length and participants.
    graded = scoped(Task.id, Task.deadline, Task.deadline_time, TaskAward.quality_stars, handed, changes).where(
        TaskAward.posted_at.is_not(None)
    )
    finished = db.execute(graded).all()
    dated = [on_time(at, due, clock, cal) for _, due, clock, _, at, _ in finished if due and at]
    ratings = [stars for _, _, _, stars, _, _ in finished if stars is not None]
    summary = {
        "completed": len(finished),
        "rated": len(ratings),
        "quality": round(sum(ratings) / len(ratings), 1) if ratings else None,
        "on_time": sum(dated),
        "dated": len(dated),
        "reworked": sum(times > 0 for *_, times in finished),
        "changes": sum(times for *_, times in finished),
        "earned": 0,
        "withheld": False,
    }
    rows = db.execute(
        scoped(
            TaskAward,
            Task.name,
            Task.deadline,
            Task.deadline_time,
            phase,
            at,
            AuctionHouse.name_en,
            AuctionHouse.name_ar,
            Task.status,
            Task.estimated_points,
            handed,
            changes,
        )
        .order_by(at.desc(), TaskAward.id.desc())
        .offset(offset)
        .limit(PAGE)
    ).all()
    ids = {r[0].task_id for r in rows} | {r[0] for r in finished}
    hidden = auction_viewers.veiled(db, actor, ids)
    if manager:
        hidden |= auction_viewers.results_sealed(db, actor, ids)
    if finished:
        posted = scoped(Task.id).where(TaskAward.posted_at.is_not(None))
        ledger = (
            select(TaskPointEntry.task_id, func.sum(TaskPointEntry.amount))
            .where(
                TaskPointEntry.company_id == actor.company_id,
                TaskPointEntry.task_id.in_(posted),
                TaskPointEntry.house_id.is_not(None),
            )
            .group_by(TaskPointEntry.task_id)
        )
        if employee_id:
            ledger = ledger.where(TaskPointEntry.employee_id == employee_id)
        summary["earned"] = number(sum(n for key, n in db.execute(ledger) if key not in hidden))
        summary["withheld"] = any(key in hidden for key, *_ in finished)
    awards = [r[0].id for r in rows]
    lines = auction_shares.lines_of(db, awards)
    names = (
        dict(
            db.execute(
                select(Employee.id, Employee.name).where(
                    Employee.company_id == actor.company_id,
                    Employee.id.in_({r[0].employee_id for r in rows}),
                )
            ).all()
        )
        if manager and rows
        else {}
    )
    items = []
    for award, title, deadline, clock, stage, event_at, en, ar, status, estimate, first, returns in rows:
        shares = {key: line.now.percent for key, line in lines[award.id].items() if line.now}
        participant = lines[award.id].get(employee_id)
        base = award.agreed_points
        bonus = award.bonus_percent or 0
        earned = amounts(base, award.employee_id, shares, bonus)
        value = earned.get(employee_id) if employee_id else sum(earned.values())
        job = (
            award.lead_job
            if employee_id == award.employee_id
            else (participant.now.job if participant and participant.now else None)
        )
        items.append(
            {
                "id": str(award.id),
                "task_id": str(award.task_id),
                "title": title,
                "stage": stage,
                "estimated_points": estimate if award.task_id not in hidden else None,
                "agreed_points": number(base) if award.task_id not in hidden and manager else None,
                "quality_stars": award.quality_stars if stage == "done" else None,
                "changes": returns,
                "on_time": on_time(first, deadline, clock, cal) if first and deadline else None,
                "house": en or ar,
                "date": event_at.isoformat(),
                "deadline": deadline.isoformat() if deadline else None,
                "lead": names.get(award.employee_id),
                "team": award.team_label,
                "job": job if award.task_id not in hidden else None,
                "points": None if award.task_id in hidden or stage == "failed" else number(value),
                "can_open": status == "active" and award.state == "active",
            }
        )
    return {
        "summary": summary,
        "counts": counts,
        "late": late,
        "items": items,
        "teams": teams,
        "total": sum(counts.values()),
        "next": offset + PAGE if offset + PAGE < sum(counts.values()) else None,
    }


def balance(db: Session, actor: AdminUser | Employee, employee_id: UUID) -> dict:
    filters = [
        TaskPointEntry.company_id == actor.company_id,
        TaskPointEntry.employee_id == employee_id,
        TaskPointEntry.house_id.is_not(None),
    ]
    if isinstance(actor, Employee):
        filters.append(TaskPointEntry.employee_id == actor.id)
        value = db.scalar(select(func.sum(TaskPointEntry.amount)).where(*filters))
        return {"balance": number(value or 0)}
    scoped = select(AuctionHouse.id).where(managed_house(actor))
    entries = dict(
        db.execute(
            select(TaskPointEntry.task_id, func.sum(TaskPointEntry.amount))
            .where(*filters, TaskPointEntry.house_id.in_(scoped))
            .group_by(TaskPointEntry.task_id)
        ).all()
    )
    hidden = auction_viewers.veiled(db, actor, entries) | auction_viewers.results_sealed(
        db, actor, entries
    )
    return {"balance": number(sum(total for task, total in entries.items() if task not in hidden))}
