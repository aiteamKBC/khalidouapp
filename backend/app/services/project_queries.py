"""Project dashboard read models, separated from HTTP and workflow mutations."""

from math import floor
from uuid import UUID

from sqlalchemy import and_, func, not_, select
from sqlalchemy.orm import Session

from app.models import AdminUser, Employee, Project, Task, TaskCollaborator, WorkSession
from app.services.permissions import has_capability
from app.services.task_time import employee_task_time_totals
from app.services.team_scope import accessible_team_ids_statement, ensure_team_access


def build_task_metrics(
    db: Session,
    current_admin: AdminUser,
    team_id: UUID | None = None,
    *,
    project_ids: list[UUID] | None = None,
    task_ids: list[UUID] | None = None,
    include_system_defaults: bool = True,
) -> list[dict]:
    task_statement = (
        select(Task.id)
        .join(Project, Project.id == Task.project_id)
        .where(Task.company_id == current_admin.company_id)
    )
    session_statement = (
        select(
            WorkSession.employee_id,
            WorkSession.task_id,
            func.coalesce(func.sum(WorkSession.active_seconds), 0),
            func.coalesce(func.sum(WorkSession.idle_seconds), 0),
            func.coalesce(func.sum(WorkSession.deducted_seconds), 0),
        )
        .join(Task, Task.id == WorkSession.task_id)
        .join(Project, Project.id == Task.project_id)
        .where(WorkSession.company_id == current_admin.company_id, WorkSession.task_id.is_not(None))
        .group_by(WorkSession.employee_id, WorkSession.task_id)
    )
    if team_id:
        ensure_team_access(db, current_admin, team_id)
        task_statement = task_statement.where(Project.team_id == team_id)
        session_statement = session_statement.where(Project.team_id == team_id)
    else:
        accessible_teams = accessible_team_ids_statement(current_admin)
        task_statement = task_statement.where(Project.team_id.in_(accessible_teams))
        session_statement = session_statement.where(
            Project.team_id.in_(accessible_team_ids_statement(current_admin))
        )
    if project_ids is not None:
        if not project_ids:
            return []
        task_statement = task_statement.where(Project.id.in_(project_ids))
        session_statement = session_statement.where(Project.id.in_(project_ids))
    if task_ids is not None:
        if not task_ids:
            return []
        task_statement = task_statement.where(Task.id.in_(task_ids))
        session_statement = session_statement.where(Task.id.in_(task_ids))
    if not include_system_defaults:
        task_statement = task_statement.where(_visible_task_condition())
        session_statement = session_statement.where(_visible_task_condition())
    visible_task_ids = list(db.scalars(task_statement).all())
    totals = {
        task_id: {"active_seconds": 0, "idle_seconds": 0, "tracked_seconds": 0}
        for task_id in visible_task_ids
    }
    session_rows = list(db.execute(session_statement).all())
    employees_requiring_idle_rebuild = {
        employee_id
        for employee_id, _task_id, _active, idle, _deducted in session_rows
        if int(idle or 0) > 0
    }
    for employee_id, task_id, raw_active, _idle, deducted in session_rows:
        if employee_id in employees_requiring_idle_rebuild or task_id not in totals:
            continue
        active_seconds = max(0, int(raw_active or 0) - int(deducted or 0))
        totals[task_id]["active_seconds"] += active_seconds
        totals[task_id]["tracked_seconds"] += active_seconds

    # Accurate idle attribution needs the schedule-scoped workday timeline.
    # Only employees with actual idle counters take that more expensive path;
    # active-only employees are aggregated in the bounded query above.
    for employee_id in employees_requiring_idle_rebuild:
        employee_totals = employee_task_time_totals(
            db,
            company_id=current_admin.company_id,
            employee_id=employee_id,
            task_ids=visible_task_ids,
        )
        for task_id, metric in employee_totals.items():
            totals[task_id]["active_seconds"] += metric["active_seconds"]
            totals[task_id]["idle_seconds"] += metric["idle_seconds"]
            totals[task_id]["tracked_seconds"] += metric["tracked_seconds"]
    return [
        {
            "task_id": str(task_id),
            "active_seconds": metric["active_seconds"],
            "idle_seconds": metric["idle_seconds"],
        }
        for task_id, metric in totals.items()
        if metric["tracked_seconds"] > 0
    ]


STAGE_PROGRESS = {
    "new_requests": 0,
    "backlog": 0,
    "assigned": 25,
    "in_progress": 50,
    "blocked": 50,
    "ready_for_review": 80,
    "completed": 100,
}


def _visible_task_condition():
    return not_(
        and_(
            Task.name == "General Work",
            Task.assignee_employee_id.is_(None),
            Task.created_by_employee_id.is_(None),
            Project.name.startswith("General Work"),
        )
    )


def project_summaries(db: Session, admin: AdminUser, project_ids: list[UUID]) -> list[dict]:
    """All facts for the visible projects, without serializing task histories."""
    projects = list(
        db.execute(
            select(Project.id, Project.name).where(
                Project.company_id == admin.company_id,
                Project.team_id.in_(accessible_team_ids_statement(admin)),
                Project.id.in_(project_ids),
                Project.status != "deleted",
            )
        )
    )
    if not projects:
        return []
    visible_ids = [row.id for row in projects]
    tasks = list(
        db.execute(
            select(
                Task.id,
                Task.project_id,
                Task.assignee_employee_id,
                Task.status,
                Task.stage,
                Task.updated_at,
            )
            .join(Project, Project.id == Task.project_id)
            .where(
                Task.company_id == admin.company_id,
                Task.project_id.in_(visible_ids),
                Task.status != "deleted",
                _visible_task_condition(),
            )
        )
    )
    members_by_task: dict[UUID, set[UUID]] = {}
    if tasks:
        for task_id, employee_id in db.execute(
            select(TaskCollaborator.task_id, TaskCollaborator.employee_id).where(
                TaskCollaborator.task_id.in_(
                    select(Task.id).where(
                        Task.company_id == admin.company_id,
                        Task.project_id.in_(visible_ids),
                        Task.status != "deleted",
                    )
                ),
            )
        ):
            members_by_task.setdefault(task_id, set()).add(employee_id)
    member_ids = {task.assignee_employee_id for task in tasks if task.assignee_employee_id}
    member_ids.update(employee_id for ids in members_by_task.values() for employee_id in ids)
    names = {}
    if member_ids and has_capability(admin, "people.view"):
        names = dict(
            db.execute(
                select(Employee.id, Employee.name).where(
                    Employee.company_id == admin.company_id,
                    Employee.id.in_(member_ids),
                )
            ).all()
        )
    metrics = (
        {
            UUID(row["task_id"]): row
            for row in build_task_metrics(
                db, admin, project_ids=visible_ids, task_ids=[task.id for task in tasks]
            )
        }
        if tasks
        else {}
    )
    result = []
    for project in projects:
        own = [task for task in tasks if task.project_id == project.id]
        members = set()
        for task in own:
            if task.assignee_employee_id:
                members.add(task.assignee_employee_id)
            members.update(members_by_task.get(task.id, ()))
        progress_tasks = [
            task
            for task in own
            if task.status == "active" and task.stage not in {"rejected", "cancelled"}
        ]
        progress = (
            floor(
                sum(STAGE_PROGRESS.get(task.stage, 0) for task in progress_tasks)
                / len(progress_tasks)
                + 0.5
            )
            if progress_tasks
            else 0
        )
        # Round once at display time, preserving subminute work across tasks.
        tracked_seconds = sum(
            metrics.get(task.id, {}).get("active_seconds", 0)
            + metrics.get(task.id, {}).get("idle_seconds", 0)
            for task in own
        )
        result.append(
            {
                "project_id": str(project.id),
                "task_count": len(own),
                "progress": progress,
                "progress_task_count": len(progress_tasks),
                "completed_task_count": sum(task.stage == "completed" for task in own),
                "member_count": len(members),
                "members": [
                    {"id": str(employee_id), "name": names.get(employee_id)}
                    for employee_id in sorted(members, key=str)[:4]
                ],
                "tracked_seconds": tracked_seconds,
                "last_active_at": max((task.updated_at for task in own), default=None),
            }
        )
    return result
