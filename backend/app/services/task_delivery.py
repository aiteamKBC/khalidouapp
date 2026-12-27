"""Scoped task delivery use cases. All writers lock Task before its agreement."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import String, case, cast, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.task_points import distribute_points
from app.models import (
    AdminUser,
    Employee,
    Project,
    Task,
    TaskBid,
    TaskDelivery,
    TaskNotification,
    TaskPointEntry,
    Team,
    TeamMember,
    TeamOwner,
)
from app.schemas.task_delivery import AuctionDecision, DeliveryConfig
from app.services.permissions import has_capability, require_capability
from app.services.projects import get_task_or_404
from app.services.task_workflow import (
    create_workflow_request,
    notify_employee,
    notify_project_admins,
    notify_task_participants,
    record_task_activity,
    stop_task_tracking,
)


def enabled():
    if not settings.task_points_enabled:
        raise ApiError("TASK_POINTS_DISABLED", "Task achievement points are not enabled yet.", 409)


def notify_reviewers(
    db, task, project, notification_type, title, message, event_key, workflow_request_id=None
):
    from app.services.permissions import capabilities_for_admin, has_company_data_scope
    from app.services.task_workflow import create_notification

    owners = set(
        db.scalars(
            select(TeamOwner.admin_user_id).where(TeamOwner.team_id == project.team_id)
        ).all()
    )
    candidates = db.scalars(
        select(AdminUser).where(
            AdminUser.company_id == task.company_id, AdminUser.status == "active"
        )
    ).all()
    required = (
        "tasks.quality.review"
        if notification_type == "testing_requested"
        else "tasks.rewards.approve"
    )
    for admin in candidates:
        capabilities = set(capabilities_for_admin(admin))
        if "notifications.view" not in capabilities or required not in capabilities:
            continue
        if not has_company_data_scope(admin) and admin.id not in owners:
            continue
        if admin.employee_id and participant(task, admin.employee_id):
            continue
        create_notification(
            db,
            company_id=task.company_id,
            admin_user_id=admin.id,
            task_id=task.id,
            workflow_request_id=workflow_request_id,
            notification_type=notification_type,
            title=title,
            message=message if "people.view" in capabilities else task.name,
            dedupe_key=f"admin:{admin.id}:{task.id}:{event_key}",
        )


def utc(value):
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


def agreement(db: Session, task: Task):
    return db.scalar(
        select(TaskDelivery)
        .where(
            TaskDelivery.task_id == task.id,
            TaskDelivery.company_id == task.company_id,
        )
        .execution_options(populate_existing=True)
    )


def lock_task(db: Session, task: Task):
    return db.scalar(
        select(Task)
        .where(Task.id == task.id, Task.company_id == task.company_id)
        .with_for_update(of=Task)
        .execution_options(populate_existing=True)
    )


def lock_project(db, project):
    return db.scalar(
        select(Project)
        .where(Project.id == project.id, Project.company_id == project.company_id)
        .with_for_update(of=Project)
        .execution_options(populate_existing=True)
    )


def ensure_active(db, task, project):
    team = db.get(Team, project.team_id)
    if (
        task.status != "active"
        or project.status != "active"
        or team is None
        or team.status != "active"
    ):
        raise ApiError(
            "TASK_INACTIVE",
            "Restore this task, project and team before changing its delivery agreement.",
            409,
        )


def admin_task(db, admin, task_id, capability="projects.view", lock=False, allow_inactive=False):
    enabled()
    require_capability(admin, capability)
    task, project = get_task_or_404(db, admin, task_id)
    if lock:
        task = lock_task(db, task)
        if task.project_id != project.id:
            task, project = get_task_or_404(db, admin, task.id)
        project = lock_project(db, project)
        from app.services.team_scope import ensure_team_access

        ensure_team_access(db, admin, project.team_id)
        if not allow_inactive:
            ensure_active(db, task, project)
    return task, project


def active_members(db, project):
    return set(
        db.scalars(
            select(Employee.id)
            .join(TeamMember, TeamMember.employee_id == Employee.id)
            .where(
                TeamMember.team_id == project.team_id,
                TeamMember.status == "active",
                Employee.company_id == project.company_id,
                Employee.status == "active",
            )
        ).all()
    )


def allocations_for(db, project, owner, collaborator_ids, allocations):
    participants = {owner, *collaborator_ids} - {None}
    if owner is None or not participants.issubset(active_members(db, project)):
        raise ApiError(
            "INVALID_PARTICIPANTS", "Choose active employees from this task's team.", 400
        )
    shares = {str(item.employee_id): item.percent for item in allocations}
    if not shares and participants == {owner}:
        shares = {str(owner): Decimal(100)}
    if len(shares) != len(allocations) and allocations:
        raise ApiError("INVALID_ALLOCATIONS", "Each employee must appear exactly once.", 400)
    if set(shares) != {str(value) for value in participants}:
        raise ApiError(
            "INVALID_ALLOCATIONS", "Specify a share for every execution participant.", 400
        )
    try:
        distribute_points(Decimal(1), 0, shares, str(owner))
    except ValueError as exc:
        raise ApiError("INVALID_ALLOCATIONS", str(exc), 400) from None
    return [{"employee_id": key, "percent": str(value)} for key, value in shares.items()]


def configure(db, admin, task, project, config: DeliveryConfig):
    enabled()
    require_capability(admin, "tasks.auctions.manage")
    project = lock_project(db, project)
    from app.services.team_scope import ensure_team_access

    ensure_team_access(db, admin, project.team_id)
    ensure_active(db, task, project)
    if task.stage in {"completed", "cancelled", "rejected", "testing", "ready_for_review"}:
        raise ApiError(
            "TASK_AGREEMENT_LOCKED", "Configure points before submitting or closing the task.", 409
        )
    if agreement(db, task):
        raise ApiError(
            "TASK_AGREEMENT_LOCKED",
            "This agreement is published. Reopen its auction or create additional work.",
            409,
        )
    if config.mode != "direct" and task.stage == "new_requests":
        raise ApiError(
            "REQUEST_DIRECT_ONLY", "Approve requested work with direct points first.", 400
        )
    members = active_members(db, project)
    if config.mode == "direct":
        collaborators = (
            [
                row.employee_id
                for row in config.allocations
                if row.employee_id != task.assignee_employee_id
            ]
            if config.allocations
            else [row.id for row in task.collaborators]
        )
        shares = allocations_for(
            db, project, task.assignee_employee_id, collaborators, config.allocations
        )
        task.collaborators = (
            list(
                db.scalars(
                    select(Employee).where(
                        Employee.id.in_(collaborators), Employee.company_id == task.company_id
                    )
                ).all()
            )
            if collaborators
            else []
        )
        candidates = []
        closes = None
    else:
        if task.assignee_employee_id is not None or task.collaborators or config.allocations:
            raise ApiError(
                "AUCTION_UNASSIGNED",
                "Choose bidders separately; execution is assigned after the auction.",
                400,
            )
        candidates = (
            set(config.eligible_employee_ids) if config.mode == "selected_auction" else members
        )
        if not candidates or not candidates.issubset(members):
            raise ApiError("INVALID_BIDDERS", "Invite active members of this task's team.", 400)
        closes = utc(config.closes_at) or datetime.now(UTC) + timedelta(hours=24)
        if closes <= datetime.now(UTC) or closes > datetime.now(UTC) + timedelta(days=30):
            raise ApiError(
                "INVALID_AUCTION_DEADLINE", "Choose an auction close within the next 30 days.", 400
            )
        if task.deadline and closes.date() > task.deadline:
            raise ApiError(
                "INVALID_AUCTION_DEADLINE", "The auction must close by the delivery deadline.", 400
            )
        shares = []
    policy = TaskDelivery(
        company_id=task.company_id,
        task_id=task.id,
        mode=config.mode,
        base_points=Decimal(config.points),
        agreed_points=Decimal(config.points) if config.mode == "direct" else None,
        allocations=shares,
        eligible_employee_ids=[str(value) for value in candidates],
        acceptance_criteria=config.acceptance_criteria.strip(),
        complexity=config.complexity,
        creativity_mode=config.creativity_mode,
        creativity_criteria=config.creativity_criteria,
        auction_state="not_applicable" if config.mode == "direct" else "open",
        closes_at=closes,
        configured_by_admin_id=admin.id,
    )
    db.add(policy)
    db.flush()
    if task.stage != "new_requests":
        task.stage = "assigned" if config.mode == "direct" else "backlog"
    if config.mode != "direct":
        for employee_id in sorted(candidates, key=str):
            notify_employee(
                db,
                task,
                employee_id,
                "auction_invited",
                "New task auction",
                f"Submit your points offer for: {task.name}",
                f"auction:{policy.id}:1",
            )
    else:
        notify_task_participants(
            db,
            task,
            "task_assigned",
            "Task assigned",
            f"{task.name}: {config.points} shared achievement points.",
            f"delivery:{policy.id}",
        )
    record_task_activity(
        db,
        task,
        "delivery_configured",
        admin=admin,
        details={"mode": config.mode, "points": config.points, "allocations": shares},
    )
    return policy


def participant(task, employee_id):
    return task.assignee_employee_id == employee_id or any(
        row.id == employee_id for row in task.collaborators
    )


def queue_derived_task(db, task):
    """Copied/recurring work is a fresh request, never a previously earned award."""
    task.stage = "new_requests"
    task.created_by_employee_id = task.assignee_employee_id
    workflow = None
    if task.assignee_employee_id:
        workflow = create_workflow_request(
            db,
            task,
            requested_by_employee_id=task.assignee_employee_id,
            request_type="task_creation",
            from_stage="new_requests",
            requested_stage="assigned",
        )
    project = db.get(Project, task.project_id)
    notify_project_admins(
        db,
        task,
        project,
        "task_approval_requested",
        "New work needs points approval",
        task.name,
        f"derived-task:{task.id}",
        workflow_request_id=workflow.id if workflow else None,
    )


def employee_task(db, employee, task_id, *, bidding=False, lock=False):
    enabled()
    row = db.execute(
        select(Task, Project)
        .join(Project, Project.id == Task.project_id)
        .join(Team, Team.id == Project.team_id)
        .where(
            Task.id == task_id,
            Task.company_id == employee.company_id,
            Project.company_id == employee.company_id,
            Task.status == "active",
            Project.status == "active",
            Team.status == "active",
        )
    ).one_or_none()
    if row is None:
        raise ApiError("TASK_NOT_FOUND", "Task is not available.", 404)
    task, project = row
    if lock:
        task = lock_task(db, task)
        if task.project_id != project.id:
            project = db.get(Project, task.project_id)
        project = lock_project(db, project)
        ensure_active(db, task, project)
    policy = agreement(db, task)
    member = (
        db.scalar(
            select(TeamMember.id).where(
                TeamMember.team_id == project.team_id,
                TeamMember.employee_id == employee.id,
                TeamMember.status == "active",
            )
        )
        is not None
    )
    eligible = (
        policy is not None
        and member
        and policy.mode != "direct"
        and (policy.mode == "team_auction" or str(employee.id) in policy.eligible_employee_ids)
    )
    if (bidding and not eligible) or (not bidding and not participant(task, employee.id)):
        raise ApiError("TASK_NOT_FOUND", "Task is not available.", 404)
    return task, project, policy


def ranked_bids(db, policy):
    team_id = (
        select(Project.team_id)
        .join(Task, Task.project_id == Project.id)
        .where(Task.id == policy.task_id)
        .scalar_subquery()
    )
    return (
        select(TaskBid)
        .join(Employee, Employee.id == TaskBid.employee_id)
        .join(TeamMember, TeamMember.employee_id == TaskBid.employee_id)
        .where(
            Employee.company_id == policy.company_id,
            Employee.status == "active",
            TeamMember.team_id == team_id,
            TeamMember.status == "active",
            TaskBid.company_id == policy.company_id,
            TaskBid.delivery_id == policy.id,
            TaskBid.round == policy.auction_round,
            TaskBid.active.is_(True),
        )
        .order_by(TaskBid.points, TaskBid.price_submitted_at, TaskBid.id)
    )


def snapshot(db, task, policy, *, employee_id=None, manager=False):
    if policy is None:
        return None
    first_bid = db.scalar(ranked_bids(db, policy).limit(1))
    lowest = first_bid.points if first_bid else None
    own = None
    if employee_id is not None:
        own = db.scalar(
            select(TaskBid).where(
                TaskBid.delivery_id == policy.id,
                TaskBid.round == policy.auction_round,
                TaskBid.employee_id == employee_id,
                TaskBid.company_id == task.company_id,
            )
        )
    state = policy.auction_state
    if state == "open" and utc(policy.closes_at) <= datetime.now(UTC):
        state = "closed"
    is_execution = manager or (employee_id is not None and participant(task, employee_id))
    own_points = None
    if employee_id is not None and policy.agreed_points is not None and policy.allocations:
        _, amounts = distribute_points(
            policy.agreed_points,
            policy.bonus_percent if policy.posted_at else 0,
            {row["employee_id"]: Decimal(row["percent"]) for row in policy.allocations},
            str(task.assignee_employee_id),
        )
        own_points = float(amounts[str(employee_id)]) if str(employee_id) in amounts else None
    return {
        "id": str(policy.id),
        "task_id": str(task.id),
        "name": task.name,
        "description": task.description,
        "project_id": str(task.project_id),
        "stage": task.stage,
        "deadline": task.deadline.isoformat() if task.deadline else None,
        "mode": policy.mode,
        "points": float(policy.base_points),
        "agreed_points": float(policy.agreed_points) if policy.agreed_points is not None else None,
        "own_points": own_points,
        "acceptance_criteria": policy.acceptance_criteria,
        "complexity": policy.complexity,
        "creativity_mode": policy.creativity_mode,
        "creativity_criteria": policy.creativity_criteria,
        "auction_state": state,
        "round": policy.auction_round,
        "closes_at": utc(policy.closes_at).isoformat() if policy.closes_at else None,
        "lowest_bid": lowest,
        "own_bid": {"id": str(own.id), "points": own.points, "note": own.note, "active": own.active}
        if own
        else None,
        "allocations": policy.allocations
        if manager
        else [row for row in policy.allocations if row["employee_id"] == str(employee_id)],
        "submitted_evidence": policy.submitted_evidence if is_execution else None,
        "test_note": policy.test_note if is_execution else None,
        "tested": policy.tested_revision is not None
        and policy.tested_revision == policy.submission_revision,
        "creativity_passed": policy.creativity_passed if is_execution else None,
        "bonus_percent": policy.bonus_percent if is_execution else None,
        "bonus_note": policy.bonus_note if is_execution else None,
        "posted_at": utc(policy.posted_at).isoformat()
        if policy.posted_at and is_execution
        else None,
        "can_submit": employee_id is not None
        and task.assignee_employee_id == employee_id
        and task.stage in {"assigned", "in_progress"},
    }


def place_bid(db, employee, task_id, payload=None, *, withdraw=False):
    task, project, policy = employee_task(db, employee, task_id, bidding=True, lock=True)
    if policy.auction_state != "open" or utc(policy.closes_at) <= datetime.now(UTC):
        raise ApiError("AUCTION_CLOSED", "Bidding has closed.", 409)
    bid = db.scalar(
        select(TaskBid).where(
            TaskBid.delivery_id == policy.id,
            TaskBid.round == policy.auction_round,
            TaskBid.employee_id == employee.id,
            TaskBid.company_id == employee.company_id,
        )
    )
    if withdraw:
        if bid:
            bid.active = False
    else:
        if payload.points > policy.base_points:
            raise ApiError("BID_OVER_BUDGET", "The offer exceeds the published point ceiling.", 400)
        if bid is not None and bid.active and payload.points > bid.points:
            raise ApiError(
                "BID_INCREASE_FORBIDDEN", "An active bid may only stay the same or decrease.", 409
            )
        now = datetime.now(UTC)
        if bid is None:
            bid = TaskBid(
                company_id=employee.company_id,
                delivery_id=policy.id,
                employee_id=employee.id,
                round=policy.auction_round,
                points=payload.points,
                price_submitted_at=now,
            )
            db.add(bid)
        elif not bid.active or payload.points != bid.points:
            bid.price_submitted_at = now
        bid.points, bid.note, bid.active = payload.points, payload.note, True
    record_task_activity(
        db,
        task,
        "bid_withdrawn" if withdraw else "bid_submitted",
        employee=employee,
        details={"round": policy.auction_round, "points": None if withdraw else payload.points},
    )
    db.flush()
    return snapshot(db, task, policy, employee_id=employee.id)


def select_winner(db, admin, task_id, payload: AuctionDecision):
    task, project = admin_task(db, admin, task_id, "tasks.auctions.manage", lock=True)
    require_capability(admin, "projects.manage")
    policy = agreement(db, task)
    if (
        policy is None
        or policy.auction_state != "open"
        or utc(policy.closes_at) > datetime.now(UTC)
    ):
        raise ApiError(
            "AUCTION_NOT_CLOSED", "Choose a winner after the published closing time.", 409
        )
    first_bid = db.scalar(ranked_bids(db, policy).limit(1))
    selected = db.scalar(ranked_bids(db, policy).where(TaskBid.id == payload.bid_id))
    if selected is None:
        raise ApiError(
            "INVALID_BID", "Choose an active eligible offer from this auction round.", 400
        )
    if selected.id != first_bid.id and not (payload.note or "").strip():
        raise ApiError(
            "SELECTION_REASON_REQUIRED",
            "Explain why the lowest/earliest offer was not selected.",
            400,
        )
    participant_ids = [row.employee_id for row in payload.allocations]
    collaborators = [value for value in participant_ids if value != selected.employee_id]
    shares = allocations_for(db, project, selected.employee_id, collaborators, payload.allocations)
    task.assignee_employee_id = selected.employee_id
    task.collaborators = (
        list(
            db.scalars(
                select(Employee).where(
                    Employee.id.in_(collaborators), Employee.company_id == task.company_id
                )
            ).all()
        )
        if collaborators
        else []
    )
    task.stage = "assigned"
    policy.agreed_points = Decimal(selected.points)
    policy.allocations, policy.awarded_bid_id = shares, selected.id
    policy.auction_state, policy.selection_note = "awarded", payload.note
    record_task_activity(
        db,
        task,
        "auction_awarded",
        admin=admin,
        details={
            "bid_id": str(selected.id),
            "points": selected.points,
            "note": payload.note,
            "allocations": shares,
        },
    )
    notify_task_participants(
        db,
        task,
        "task_assigned",
        "Auction task assigned",
        f"You are assigned to: {task.name}",
        f"award:{policy.id}:{policy.auction_round}",
    )
    return snapshot(db, task, policy, manager=True)


def reopen_auction(db, admin, task_id):
    task, project = admin_task(db, admin, task_id, "tasks.auctions.manage", lock=True)
    require_capability(admin, "projects.manage")
    policy = agreement(db, task)
    if (
        policy is None
        or policy.mode == "direct"
        or policy.auction_state != "open"
        or utc(policy.closes_at) > datetime.now(UTC)
    ):
        raise ApiError("AUCTION_LOCKED", "Only an unawarded closed auction may be reopened.", 409)
    policy.auction_round += 1
    policy.closes_at = datetime.now(UTC) + timedelta(hours=24)
    if task.deadline and policy.closes_at.date() > task.deadline:
        raise ApiError("DEADLINE_PASSED", "Create new work with a suitable delivery deadline.", 409)
    candidates = active_members(db, project)
    if policy.mode == "selected_auction":
        candidates &= {UUID(value) for value in policy.eligible_employee_ids}
    if not candidates:
        raise ApiError("NO_ELIGIBLE_BIDDERS", "No active invited employees remain.", 409)
    for employee_id in candidates:
        notify_employee(
            db,
            task,
            employee_id,
            "auction_invited",
            "Task auction reopened",
            task.name,
            f"auction:{policy.id}:{policy.auction_round}",
        )
    record_task_activity(
        db, task, "auction_reopened", admin=admin, details={"round": policy.auction_round}
    )
    return snapshot(db, task, policy, manager=True)


def assign_closed_auction(db, admin, task_id, payload):
    task, project = admin_task(db, admin, task_id, "tasks.auctions.manage", lock=True)
    require_capability(admin, "projects.manage")
    policy = agreement(db, task)
    if (
        policy is None
        or policy.mode == "direct"
        or policy.auction_state != "open"
        or utc(policy.closes_at) > datetime.now(UTC)
    ):
        raise ApiError(
            "AUCTION_LOCKED", "Only an unawarded closed auction can be assigned directly.", 409
        )
    if payload.points > policy.base_points:
        raise ApiError(
            "POINTS_OVER_BUDGET", "Direct points must stay within the published ceiling.", 400
        )
    collaborators = [
        row.employee_id for row in payload.allocations if row.employee_id != payload.employee_id
    ]
    shares = allocations_for(db, project, payload.employee_id, collaborators, payload.allocations)
    task.assignee_employee_id = payload.employee_id
    task.collaborators = (
        list(
            db.scalars(
                select(Employee).where(
                    Employee.id.in_(collaborators), Employee.company_id == task.company_id
                )
            ).all()
        )
        if collaborators
        else []
    )
    task.stage = "assigned"
    policy.agreed_points, policy.allocations = Decimal(payload.points), shares
    policy.auction_state, policy.selection_note = "awarded", payload.note
    record_task_activity(
        db,
        task,
        "auction_assigned_directly",
        admin=admin,
        details={"points": payload.points, "note": payload.note, "allocations": shares},
    )
    notify_task_participants(
        db,
        task,
        "task_assigned",
        "Task assigned",
        task.name,
        f"direct-award:{policy.id}:{policy.auction_round}",
    )
    return snapshot(db, task, policy, manager=True)


def ensure_reviewer(admin, task, capability):
    require_capability(admin, capability)
    if admin.employee_id and participant(task, admin.employee_id):
        raise ApiError(
            "SELF_REVIEW_FORBIDDEN",
            "Execution participants cannot approve their own work or points.",
            403,
        )


def submit(db, employee, task_id, evidence):
    task, project, policy = employee_task(db, employee, task_id, lock=True)
    if task.assignee_employee_id != employee.id:
        raise ApiError(
            "PRIMARY_ASSIGNEE_REQUIRED",
            "The responsible employee submits shared work for testing.",
            403,
        )
    if (
        policy is None
        or policy.agreed_points is None
        or task.stage not in {"assigned", "in_progress"}
    ):
        raise ApiError(
            "TASK_NOT_SUBMITTABLE", "An assigned points agreement is required before testing.", 409
        )
    policy.submitted_evidence = evidence.strip()
    policy.submission_revision += 1
    policy.tested_revision = None
    policy.creativity_passed = None
    task.stage = "testing"
    stop_task_tracking(db, task, reason="task_testing")
    record_task_activity(
        db,
        task,
        "submitted_for_testing",
        employee=employee,
        details={"revision": policy.submission_revision},
    )
    notify_project_admins(
        db,
        task,
        project,
        "testing_requested",
        "Task needs testing",
        task.name,
        f"testing:{policy.id}:{policy.submission_revision}",
    )
    return snapshot(db, task, policy, employee_id=employee.id)


def quality_review(db, admin, task_id, payload):
    task, project = admin_task(db, admin, task_id, "tasks.quality.review", lock=True)
    ensure_reviewer(admin, task, "tasks.quality.review")
    policy = agreement(db, task)
    if policy is None or task.stage != "testing":
        raise ApiError("TASK_NOT_TESTING", "This task is not awaiting a test decision.", 409)
    if payload.passed and policy.creativity_mode == "required" and not payload.creativity_passed:
        raise ApiError(
            "CREATIVITY_REQUIRED",
            "The published creativity requirement must pass before approval.",
            400,
        )
    policy.test_note, policy.tested_by_admin_id = payload.note.strip(), admin.id
    policy.creativity_passed = payload.creativity_passed
    policy.tested_revision = policy.submission_revision if payload.passed else None
    task.stage = "ready_for_review" if payload.passed else "in_progress"
    record_task_activity(
        db,
        task,
        "quality_passed" if payload.passed else "quality_returned",
        admin=admin,
        details={
            "revision": policy.submission_revision,
            "note": payload.note,
            "creativity_passed": payload.creativity_passed,
        },
    )
    if payload.passed:
        workflow = create_workflow_request(
            db,
            task,
            requested_by_employee_id=task.assignee_employee_id,
            request_type="completion",
            from_stage="testing",
            requested_stage="completed",
            request_note=policy.submitted_evidence,
        )
        notify_project_admins(
            db,
            task,
            project,
            "completion_requested",
            "Task ready for approval",
            task.name,
            f"review:{policy.id}:{policy.submission_revision}",
            workflow_request_id=workflow.id,
        )
    else:
        notify_task_participants(
            db,
            task,
            "review_returned",
            "Task needs changes",
            payload.note,
            f"quality-returned:{policy.id}:{policy.submission_revision}",
        )
    return snapshot(db, task, policy, manager=True)


def post_points(db, admin, task, *, bonus_percent=0, note=None):
    policy = agreement(db, task)
    if policy is None:
        return
    ensure_reviewer(admin, task, "tasks.rewards.approve")
    project = lock_project(db, db.get(Project, task.project_id))
    ensure_active(db, task, project)
    if policy.posted_at is not None:
        raise ApiError("POINTS_ALREADY_POSTED", "Points were already posted for this task.", 409)
    if (
        policy.agreed_points is None
        or policy.tested_revision is None
        or policy.tested_revision != policy.submission_revision
    ):
        raise ApiError(
            "QUALITY_REVIEW_REQUIRED",
            "Pass the current delivery through testing before final approval.",
            409,
        )
    if bonus_percent and not (note or "").strip():
        raise ApiError(
            "BONUS_REASON_REQUIRED",
            "Explain the quality or creative contribution earning this bonus.",
            400,
        )
    shares = {row["employee_id"]: Decimal(row["percent"]) for row in policy.allocations}
    _, amounts = distribute_points(
        policy.agreed_points, bonus_percent, shares, str(task.assignee_employee_id)
    )
    for employee_id, amount in amounts.items():
        db.add(
            TaskPointEntry(
                company_id=task.company_id,
                task_id=task.id,
                employee_id=UUID(employee_id),
                amount=amount,
                entry_key="award",
                reason=(note or "Approved delivery").strip(),
                admin_user_id=admin.id,
            )
        )
    policy.bonus_percent, policy.bonus_note, policy.posted_at = (
        bonus_percent,
        note,
        datetime.now(UTC),
    )
    record_task_activity(
        db,
        task,
        "achievement_points_posted",
        admin=admin,
        details={
            "base_points": str(policy.agreed_points),
            "bonus_percent": bonus_percent,
            "amounts": {key: str(value) for key, value in amounts.items()},
        },
    )


def guard_changes(db, task, changes):
    if not settings.task_points_enabled and task.delivery is None:
        return
    policy = agreement(db, task)
    if policy is None:
        if changes.get("stage") == "completed":
            raise ApiError(
                "TASK_POINTS_REQUIRED", "Set this task's points before final approval.", 400
            )
        return
    frozen = {
        "name",
        "description",
        "project_id",
        "assignee_employee_id",
        "collaborator_employee_ids",
        "start_date",
        "deadline",
        "recurrence_rule",
    }
    if frozen & set(changes):
        raise ApiError(
            "TASK_AGREEMENT_LOCKED",
            "Published scope and participants are fixed; create additional work for scope changes.",
            409,
        )
    if changes.get("stage") in {"testing", "ready_for_review", "completed"}:
        raise ApiError(
            "DELIVERY_ACTION_REQUIRED",
            "Use submit, testing and final approval actions for points tasks.",
            409,
        )
    if changes.get("stage") and policy.agreed_points is None:
        raise ApiError("AUCTION_UNASSIGNED", "This auction must be assigned before execution.", 409)
    if policy.posted_at and changes.get("stage"):
        raise ApiError("TASK_ALREADY_AWARDED", "A rewarded task cannot be reopened.", 409)


def auction_list(db, employee, page, page_size):
    enabled()
    membership = select(TeamMember.team_id).where(
        TeamMember.employee_id == employee.id, TeamMember.status == "active"
    )
    statement = (
        select(Task, TaskDelivery)
        .join(TaskDelivery, TaskDelivery.task_id == Task.id)
        .join(Project, Project.id == Task.project_id)
        .join(Team, Team.id == Project.team_id)
        .where(
            Task.company_id == employee.company_id,
            TaskDelivery.company_id == employee.company_id,
            Project.company_id == employee.company_id,
            Project.team_id.in_(membership),
            Project.status == "active",
            Team.status == "active",
            Task.status == "active",
            TaskDelivery.auction_state == "open",
            or_(
                TaskDelivery.mode == "team_auction",
                cast(TaskDelivery.eligible_employee_ids, String).contains(f'"{employee.id}"'),
            ),
        )
    )
    total = db.scalar(select(func.count()).select_from(statement.subquery())) or 0
    rows = db.execute(
        statement.order_by(TaskDelivery.closes_at, Task.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    # Two bounded batch reads instead of per-row bid queries.
    policy_ids = [policy.id for _, policy in rows]
    bids = (
        db.scalars(
            select(TaskBid)
            .join(TaskDelivery, TaskDelivery.id == TaskBid.delivery_id)
            .where(
                TaskBid.delivery_id.in_(policy_ids),
                TaskBid.company_id == employee.company_id,
                TaskBid.employee_id == employee.id,
                TaskBid.round == TaskDelivery.auction_round,
            )
        ).all()
        if policy_ids
        else []
    )
    lowest_rows = (
        db.execute(
            select(TaskBid.delivery_id, func.min(TaskBid.points))
            .join(TaskDelivery, TaskDelivery.id == TaskBid.delivery_id)
            .join(Task, Task.id == TaskDelivery.task_id)
            .join(Project, Project.id == Task.project_id)
            .join(
                TeamMember,
                (TeamMember.employee_id == TaskBid.employee_id)
                & (TeamMember.team_id == Project.team_id),
            )
            .join(Employee, Employee.id == TaskBid.employee_id)
            .where(
                TaskBid.delivery_id.in_(policy_ids),
                TaskBid.company_id == employee.company_id,
                TaskBid.round == TaskDelivery.auction_round,
                TaskBid.active.is_(True),
                TeamMember.status == "active",
                Employee.status == "active",
            )
            .group_by(TaskBid.delivery_id)
        ).all()
        if policy_ids
        else []
    )
    lowest_by_policy = dict(lowest_rows)
    result = []
    for task, policy in rows:
        relevant = [
            bid
            for bid in bids
            if bid.delivery_id == policy.id and bid.round == policy.auction_round
        ]
        own = next((bid for bid in relevant if bid.employee_id == employee.id), None)
        result.append(
            {
                "task_id": str(task.id),
                "name": task.name,
                "description": task.description,
                "points": float(policy.base_points),
                "mode": policy.mode,
                "closes_at": utc(policy.closes_at).isoformat(),
                "closed": utc(policy.closes_at) <= datetime.now(UTC),
                "lowest_bid": lowest_by_policy.get(policy.id),
                "own_bid": {"points": own.points, "note": own.note, "active": own.active}
                if own
                else None,
                "acceptance_criteria": policy.acceptance_criteria,
                "creativity_mode": policy.creativity_mode,
                "creativity_criteria": policy.creativity_criteria,
                "deadline": task.deadline.isoformat() if task.deadline else None,
            }
        )
    return result, total


def history(db, employee, page, page_size):
    return scoped_history(db, employee, page, page_size)


def scoped_history(db, employee, page, page_size, team_ids=None):
    enabled()
    participation = or_(
        Task.assignee_employee_id == employee.id, Task.collaborators.any(Employee.id == employee.id)
    )
    query = (
        select(Task, TaskDelivery)
        .outerjoin(TaskDelivery, TaskDelivery.task_id == Task.id)
        .where(
            Task.company_id == employee.company_id, Task.house_id.is_(None), participation
        )
    )
    if team_ids is not None:
        query = query.join(Project, Project.id == Task.project_id).where(
            Project.team_id.in_(team_ids)
        )
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.execute(
        query.order_by(Task.updated_at.desc(), Task.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    task_ids = [task.id for task, _ in rows]
    entries = (
        db.scalars(
            select(TaskPointEntry)
            .where(
                TaskPointEntry.employee_id == employee.id,
                TaskPointEntry.company_id == employee.company_id,
                TaskPointEntry.task_id.in_(task_ids),
            )
            .order_by(TaskPointEntry.created_at, TaskPointEntry.id)
        ).all()
        if task_ids
        else []
    )
    balance_query = select(func.coalesce(func.sum(TaskPointEntry.amount), 0)).where(
        TaskPointEntry.employee_id == employee.id,
        TaskPointEntry.company_id == employee.company_id,
        TaskPointEntry.house_id.is_(None),
    )
    if team_ids is not None:
        balance_query = balance_query.where(
            TaskPointEntry.task_id.in_(
                select(Task.id)
                .join(Project, Project.id == Task.project_id)
                .where(Task.company_id == employee.company_id, Project.team_id.in_(team_ids))
            )
        )
    balance = db.scalar(balance_query)
    result = []
    for task, policy in rows:
        own_entries = [entry for entry in entries if entry.task_id == task.id]
        share = (
            next(
                (
                    row["percent"]
                    for row in policy.allocations
                    if row["employee_id"] == str(employee.id)
                ),
                None,
            )
            if policy
            else None
        )
        result.append(
            {
                "task_id": str(task.id),
                "name": task.name,
                "stage": task.stage,
                "points": float(policy.agreed_points)
                if policy and policy.agreed_points is not None
                else None,
                "share_percent": share,
                "earned_points": float(sum((row.amount for row in own_entries), Decimal(0))),
                "bonus_percent": policy.bonus_percent if policy else None,
                "entries": [
                    {
                        "id": str(row.id),
                        "amount": float(row.amount),
                        "reason": row.reason,
                        "created_at": utc(row.created_at).isoformat(),
                    }
                    for row in own_entries
                ],
            }
        )
    return {
        "items": result,
        "balance": float(balance),
        "total": total,
        "page": page,
        "page_size": page_size,
    }


def manager_history(db, admin, employee_id, page, page_size):
    from app.services.team_scope import accessible_team_ids_statement, ensure_employee_access

    enabled()
    require_capability(admin, "projects.view")
    employee = ensure_employee_access(db, admin, employee_id)
    return scoped_history(db, employee, page, page_size, accessible_team_ids_statement(admin))


def manager_bids(db, admin, task, page, page_size):
    policy = agreement(db, task)
    if policy is None:
        return {"items": [], "total": 0}
    query = select(TaskBid).where(
        TaskBid.delivery_id == policy.id,
        TaskBid.company_id == task.company_id,
        TaskBid.round == policy.auction_round,
    )
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(
        query.order_by(TaskBid.points, TaskBid.price_submitted_at, TaskBid.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    names = {}
    if rows and has_capability(admin, "people.view"):
        names = dict(
            db.execute(
                select(Employee.id, Employee.name).where(
                    Employee.company_id == admin.company_id,
                    Employee.id.in_([bid.employee_id for bid in rows]),
                )
            ).all()
        )
    return {
        "items": [
            {
                "id": str(bid.id),
                "employee_id": str(bid.employee_id),
                "employee_name": names.get(bid.employee_id),
                "points": bid.points,
                "note": bid.note,
                "active": bid.active,
                "submitted_at": utc(bid.price_submitted_at).isoformat(),
            }
            for bid in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


def adjust_points(db, admin, task_id, payload):
    task, _ = admin_task(
        db, admin, task_id, "tasks.rewards.approve", lock=True, allow_inactive=True
    )
    ensure_reviewer(admin, task, "tasks.rewards.approve")
    policy = agreement(db, task)
    if policy is None or policy.posted_at is None:
        raise ApiError("POINTS_NOT_POSTED", "Approve the task before correcting its points.", 409)
    entries = db.scalars(
        select(TaskPointEntry).where(
            TaskPointEntry.task_id == task.id,
            TaskPointEntry.company_id == task.company_id,
            TaskPointEntry.employee_id == payload.employee_id,
        )
    ).all()
    existing = next(
        (entry for entry in entries if entry.entry_key == f"adjust:{payload.request_key}"), None
    )
    if existing:
        if existing.amount != payload.amount or existing.reason != payload.reason.strip():
            raise ApiError(
                "ADJUSTMENT_KEY_REUSED", "Use a new request key for a different correction.", 409
            )
        return {"id": str(existing.id), "amount": float(existing.amount)}
    original = next((entry.amount for entry in entries if entry.entry_key == "award"), None)
    corrected = sum((entry.amount for entry in entries), Decimal(0)) + payload.amount
    if original is None or payload.amount == 0 or not Decimal(0) <= corrected <= original:
        raise ApiError(
            "INVALID_POINT_CORRECTION",
            "Corrected points must stay between zero and this participant's approved award.",
            400,
        )
    entry = TaskPointEntry(
        company_id=task.company_id,
        task_id=task.id,
        employee_id=payload.employee_id,
        amount=payload.amount,
        entry_key=f"adjust:{payload.request_key}",
        reason=payload.reason.strip(),
        admin_user_id=admin.id,
    )
    db.add(entry)
    db.flush()
    record_task_activity(
        db,
        task,
        "points_corrected",
        admin=admin,
        details={
            "employee_id": str(payload.employee_id),
            "amount": str(payload.amount),
            "reason": payload.reason.strip(),
        },
    )
    return {"id": str(entry.id), "amount": float(entry.amount)}


def device_notifications(db, device):
    if not settings.task_points_enabled:
        return {"enabled": False, "unread_count": 0, "items": []}
    teams = select(TeamMember.team_id).where(
        TeamMember.employee_id == device.employee_id, TeamMember.status == "active"
    )
    query = (
        select(TaskNotification)
        .join(Task, Task.id == TaskNotification.task_id)
        .join(Project, Project.id == Task.project_id)
        .join(Team, Team.id == Project.team_id)
        .where(
            TaskNotification.company_id == device.company_id,
            TaskNotification.employee_id == device.employee_id,
            Task.company_id == device.company_id,
            Project.company_id == device.company_id,
            Task.status == "active",
            Project.status == "active",
            Team.status == "active",
            Project.team_id.in_(teams),
            TaskNotification.read_at.is_(None),
        )
    )
    count = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(
        query.order_by(TaskNotification.created_at.desc(), TaskNotification.id).limit(25)
    ).all()
    return {
        "enabled": True,
        "unread_count": count,
        "items": [
            {
                "id": str(row.id),
                "task_id": str(row.task_id),
                "type": row.notification_type,
                "title": row.title,
                "message": row.message,
                "created_at": utc(row.created_at).isoformat(),
            }
            for row in rows
        ],
    }


def device_board(db, device, view, page, page_size):
    if not settings.task_points_enabled:
        return {"enabled": False, "items": [], "total": 0, "page": page, "page_size": page_size}
    employee = db.scalar(
        select(Employee).where(
            Employee.id == device.employee_id,
            Employee.company_id == device.company_id,
            Employee.status == "active",
        )
    )
    if employee is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "This employee is not active.", 404)
    if view == "auctions":
        rows, total = auction_list(db, employee, page, page_size)
        return {
            "enabled": True,
            "items": rows,
            "total": total,
            "page": page,
            "page_size": page_size,
        }
    teams = select(TeamMember.team_id).where(
        TeamMember.employee_id == employee.id, TeamMember.status == "active"
    )
    query = (
        select(
            Task.id,
            Task.name,
            Task.stage,
            Task.deadline,
            Task.priority,
            TaskDelivery.agreed_points,
            TaskDelivery.allocations,
            Task.assignee_employee_id,
        )
        .join(Project, Project.id == Task.project_id)
        .outerjoin(TaskDelivery, TaskDelivery.task_id == Task.id)
        .where(
            Task.company_id == employee.company_id,
            Task.status == "active",
            Project.status == "active",
            Project.team_id.in_(teams),
            Task.stage.not_in(("completed", "cancelled", "rejected")),
            or_(
                Task.assignee_employee_id == employee.id,
                Task.collaborators.any(Employee.id == employee.id),
            ),
        )
    )
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    urgency = case(
        (Task.priority == "urgent", 0),
        (Task.priority == "high", 1),
        (Task.priority == "medium", 2),
        else_=3,
    )
    rows = db.execute(
        query.order_by(urgency, Task.deadline.asc().nullslast(), Task.created_at, Task.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    items = []
    for task_id, name, stage, deadline, priority, points, allocations, owner in rows:
        own_points = None
        if points is not None and allocations:
            _, amounts = distribute_points(
                points,
                0,
                {item["employee_id"]: Decimal(item["percent"]) for item in allocations},
                str(owner),
            )
            own_points = float(amounts[str(employee.id)]) if str(employee.id) in amounts else None
        items.append(
            {
                "task_id": str(task_id),
                "name": name,
                "stage": stage,
                "deadline": deadline.isoformat() if deadline else None,
                "priority": priority,
                "points": float(points) if points is not None else None,
                "own_points": own_points,
                "trackable": stage in {"backlog", "assigned", "in_progress"},
            }
        )
    return {"enabled": True, "items": items, "total": total, "page": page, "page_size": page_size}


def mark_opened(db, employee, task_id, auction=False):
    task, _, _ = employee_task(db, employee, task_id, bidding=auction)
    db.execute(
        update(TaskNotification)
        .where(
            TaskNotification.task_id == task.id,
            TaskNotification.company_id == employee.company_id,
            TaskNotification.employee_id == employee.id,
            TaskNotification.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )
    return {"read": True}
