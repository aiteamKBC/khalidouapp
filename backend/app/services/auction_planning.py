"""One house at a time. Keep workload and availability separate from personal leave details."""

from datetime import datetime, timedelta

from sqlalchemy import and_, case, exists, func, or_, select

from app.domain.auction_houses.board import OPEN_WORK, OWN_MOVES, REVIEW, SUBMITTED
from app.domain.auction_houses.workday import CAIRO
from app.models import Employee, LeaveRequest, Task, TaskAuction, TaskAward, TaskAwardShare
from app.services.auction_deadlines import overdue
from app.services.auction_scope import get_managed_house, house_members


def commitments(house, except_task=None, through=None):
    scope = [Task.house_id == house.id, Task.company_id == house.company_id,
             Task.status == "active", Task.stage.in_(OPEN_WORK)]
    if except_task:
        scope.append(Task.id != except_task)
    if through:
        scope.append(or_(Task.start_date.is_(None), Task.start_date <= through))
    # Each accepted share reduces the lead's share. Pending offers earn no share.
    shares = (select(TaskAwardShare.task_id.label("task"), TaskAwardShare.employee_id.label("person"),
                     TaskAwardShare.percent.label("pct"))
              .join(TaskAward, TaskAward.id == TaskAwardShare.award_id)
              .where(TaskAward.house_id == house.id, TaskAward.company_id == house.company_id,
                     TaskAward.state == "active", TaskAwardShare.state == "accepted").cte())
    total = select(shares.c.task, func.sum(shares.c.pct).label("pct")).group_by(shares.c.task).subquery()
    load = (select(Task.assignee_employee_id.label("person"), Task.estimated_points.label("size"),
                   (100 - func.coalesce(total.c.pct, 0)).label("pct"))
            .outerjoin(total, Task.id == total.c.task)
            .where(*scope, Task.assignee_employee_id.is_not(None))
            .union_all(select(shares.c.person, Task.estimated_points, shares.c.pct)
                       .join(Task, Task.id == shares.c.task).where(*scope))).subquery()
    return select(
        load.c.person, func.count().label("tasks"), func.count(load.c.size).label("sized"),
        func.sum(load.c.size * load.c.pct).label("weight"),
    ).group_by(load.c.person)


def away(company, first, last):
    return exists().where(
        LeaveRequest.company_id == company, LeaveRequest.employee_id == Employee.id,
        LeaveRequest.status == "approved", LeaveRequest.start_date <= last, LeaveRequest.end_date >= first
    )


def plan(db, admin, house_id, view, offset, now=None):
    house = get_managed_house(db, admin, house_id)
    now = now or datetime.now(CAIRO)
    day = now.astimezone(CAIRO).date()
    end = day + timedelta(days=6)
    brief = {"from_day": day.isoformat(), "through": end.isoformat(), "view": view}
    if view == "week":
        from app.models import TaskAward, TaskSubmission
        start = datetime.combine(day - timedelta(days=6), datetime.min.time(), CAIRO)
        def count(model, at, *criteria):
            return db.scalar(select(func.count()).select_from(model).where(
                model.company_id == house.company_id, model.house_id == house.id,
                at >= start, at <= now, *criteria))
        return {**brief, "from_day": start.date().isoformat(), "through": day.isoformat(),
                "week": {
                    "completed": count(TaskAward, TaskAward.posted_at),
                    "sent": count(TaskSubmission, TaskSubmission.submitted_at),
                    "returned": count(TaskSubmission, TaskSubmission.decided_at,
                                      TaskSubmission.state == "returned"),
                }}
    if view == "capacity":
        used = commitments(house, through=end).subquery()
        off = away(house.company_id, day, end)
        rows = db.execute(select(
            Employee.id, Employee.name, used.c.tasks, used.c.sized, used.c.weight, off
        ).outerjoin(used, used.c.person == Employee.id).where(house_members(house))
            .order_by(off, func.coalesce(used.c.tasks, 0), func.coalesce(used.c.weight, 0),
                      Employee.name, Employee.id).offset(offset).limit(31)).all()
        return {**brief, "more": len(rows) > 30, "people": [
            {"name": name, "id": str(uid), "open": count or 0, "sized": sized or 0,
             "weight": (size or 0) / 100, "away": unavailable}
            for uid, name, count, sized, size, unavailable in rows[:30]]}

    pending = Task.stage.in_(OWN_MOVES)
    review = Task.stage.in_([SUBMITTED, REVIEW])
    late = and_(pending, overdue(now))
    stuck = and_(pending, Task.blocked_reason.is_not(None))
    ended = exists().where(TaskAuction.task_id == Task.id, TaskAuction.state == "closed")
    extension = and_(pending, Task.extension["state"].as_string() == "pending")
    needs = or_(review, stuck, ended, extension, and_(pending, Task.deadline <= day))
    where = {"today": needs, "late": late, "review": review, "blocked": stuck, "decide": ended}
    reason = case((extension, "extension"), (stuck, "blocked"), (ended, "decide"),
                  (review, "review"), (late, "late"), else_="due")
    rows = db.execute(select(Task.id, Task.name, Employee.name, Task.deadline, Task.deadline_time,
                             reason, late).outerjoin(Employee, and_(
                                 Employee.company_id == house.company_id, Employee.id == Task.assignee_employee_id
                             )).where(Task.company_id == house.company_id, Task.house_id == house.id,
                                       Task.status == "active", where[view])
                      .order_by(Task.deadline.is_(None), Task.deadline, Task.deadline_time.is_(None),
                                Task.deadline_time, Task.id).offset(offset).limit(31)).all()
    return {**brief, "more": len(rows) > 30, "tasks": [
        {"id": str(uid), "title": name, "owner": owner, "date": due.isoformat() if due else None,
         "time": clock, "reason": why, "late": bool(delayed)}
        for uid, name, owner, due, clock, why, delayed in rows[:30]]}
