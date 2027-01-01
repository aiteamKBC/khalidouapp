"""A task workspace session is never an admin, portal, or device session."""

from dataclasses import dataclass
from datetime import timedelta
import hmac
from uuid import UUID

import jwt
from sqlalchemy import func, select
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.security import create_jwt_token, decode_jwt_token, verify_password
from app.models import AdminUser, AuctionHouse, Employee, Task, TaskSubmission
from app.models.work_flow import WorkGrant, WorkspaceRole, WorkRequest, WorkCheck
from app.services import work_inbox as inbox
from app.services.work_permissions import forbidden

KIND = "task_workspace"


def invalid():
    return ApiError("WORK_SIGN_IN", "Sign in again to open your task workspace.", 401)


@dataclass
class Viewer:
    employee: Employee
    entries: list

    def ids(self, cap, *, notices=False):
        return [
            g.house_id for g, r, _ in self.entries if getattr(r, cap) and (not notices or r.notices)
        ]

    def require(self, cap):
        ids = self.ids(cap)
        if not ids:
            raise forbidden()
        return ids

    def version(self):
        # Only a keyed revision is sent. Password resets and role edits invalidate open sessions.
        grants = [f"{g.id}/{g.updated_at}/{r.id}/{r.updated_at}" for g, r, _ in self.entries]
        value = "|".join([self.employee.portal_password_hash, *grants])
        return hmac.digest(settings.jwt_secret_key.encode(), value.encode(), "sha256").hex()


def _scoped(db, person):
    entries = db.execute(
        select(WorkGrant, WorkspaceRole, func.coalesce(AuctionHouse.name_en, AuctionHouse.name_ar))
        .join(WorkspaceRole, WorkspaceRole.id == WorkGrant.workspace_role_id)
        .join(AuctionHouse, AuctionHouse.id == WorkGrant.house_id)
        .where(
            WorkGrant.company_id == person.company_id,
            WorkGrant.employee_id == person.id,
            WorkspaceRole.company_id == person.company_id,
            AuctionHouse.company_id == person.company_id,
            AuctionHouse.status == "active",
            WorkGrant.propose == WorkspaceRole.propose,
            WorkGrant.test == WorkspaceRole.test,
            WorkGrant.triage.is_(False),
            WorkGrant.approve.is_(False),
            WorkGrant.assign_self.is_(False),
            WorkGrant.approve_self.is_(False),
        )
        .order_by(WorkGrant.id)
        .limit(250)
    ).all()
    return Viewer(person, entries)


def login(db, email, password):
    def denied():
        return ApiError("INVALID_CREDENTIALS", "Invalid email or password.", 401)

    address = email.strip().lower()
    # A dashboard account must always resolve via the regular admin login.
    if db.scalar(
        select(AdminUser.id)
        .where(AdminUser.status == "active", func.lower(AdminUser.email) == address)
        .limit(1)
    ):
        raise denied()
    candidates = db.execute(
        select(
            Employee.id,
            Employee.company_id,
            Employee.portal_password_hash,
            select(WorkGrant.id)
            .where(
                WorkGrant.employee_id == Employee.id,
                WorkGrant.company_id == Employee.company_id,
                WorkGrant.workspace_role_id.is_not(None),
            )
            .exists(),
        )
        .where(
            func.lower(Employee.email) == address,
            Employee.status == "active",
            Employee.portal_password_hash.is_not(None),
        )
        .limit(2)
    ).all()
    db.commit()
    if (
        len(candidates) != 1
        or not candidates[0][3]
        or not verify_password(password, candidates[0][2])
    ):
        raise denied()
    key, company, credential, _ = candidates[0]
    person = db.scalar(
        select(Employee)
        .where(
            Employee.id == key,
            Employee.company_id == company,
            Employee.status == "active",
            Employee.portal_password_hash == credential,
            func.lower(Employee.email) == address,
        )
        .execution_options(populate_existing=True)
    )
    if not person:
        raise denied()
    actor = _scoped(db, person)
    if not actor.entries:
        raise denied()
    return {
        "workspace_token": create_jwt_token(
            subject=person.id,
            company_id=company,
            token_type=KIND,
            expires_delta=timedelta(hours=8),
            extra_claims={"revision": actor.version()},
        )
    }


def current(db, token):
    try:
        claims = decode_jwt_token(token)
        if claims.get("type") != KIND:
            raise invalid()
        key, company = UUID(str(claims["sub"])), UUID(str(claims["company_id"]))
    except (jwt.PyJWTError, ValueError, KeyError):
        raise invalid() from None
    person = db.scalar(
        select(Employee).where(
            Employee.id == key,
            Employee.company_id == company,
            Employee.status == "active",
            Employee.portal_password_hash.is_not(None),
        )
    )
    if not person:
        raise invalid()
    actor = _scoped(db, person)
    if not actor.entries or not hmac.compare_digest(
        actor.version(), str(claims.get("revision", ""))
    ):
        raise invalid()
    return actor


def proposal(db, actor, body):
    if body.house_id not in actor.require("propose"):
        raise forbidden()
    # Serialize saves with access edits. A normal employee membership cannot grant this action.
    db.scalar(
        select(AuctionHouse)
        .where(
            AuctionHouse.id == body.house_id, AuctionHouse.company_id == actor.employee.company_id
        )
        .with_for_update()
    )
    if body.house_id not in _scoped(db, actor.employee).ids("propose"):
        raise forbidden()
    return inbox.propose(db, actor.employee, body)


def summary(db, actor):
    e = actor.employee
    propose, review = actor.ids("propose"), actor.ids("test")
    pending = (
        db.scalar(
            select(func.count()).select_from(
                inbox._assigned(e, review).with_only_columns(WorkCheck.id).subquery()
            )
        )
        if review
        else 0
    )
    own = select(WorkRequest).where(
        WorkRequest.company_id == e.company_id,
        WorkRequest.employee_id == e.id,
        WorkRequest.house_id.in_(propose),
    )
    counts = (
        dict(
            db.execute(
                own.with_only_columns(WorkRequest.state, func.count()).group_by(WorkRequest.state)
            ).all()
        )
        if propose
        else {}
    )
    updates = []
    if actor.ids("propose", notices=True):
        for x in db.scalars(
            own.where(WorkRequest.house_id.in_(actor.ids("propose", notices=True)))
            .order_by(WorkRequest.updated_at.desc(), WorkRequest.id.desc())
            .limit(8)
        ):
            updates.append(
                dict(title=x.title, state=x.state, at=x.updated_at.isoformat(), section="requests")
            )
    if actor.ids("test", notices=True):
        rows = db.execute(
            select(WorkCheck, Task.name)
            .join(TaskSubmission, TaskSubmission.id == WorkCheck.submission_id)
            .join(Task, Task.id == TaskSubmission.task_id)
            .where(
                WorkCheck.company_id == e.company_id,
                WorkCheck.employee_id == e.id,
                WorkCheck.house_id.in_(actor.ids("test", notices=True)),
                WorkCheck.state.in_(["waiting", "passed", "returned"]),
                Task.company_id == e.company_id,
                TaskSubmission.company_id == e.company_id,
                Task.house_id == WorkCheck.house_id,
                TaskSubmission.house_id == WorkCheck.house_id,
                (WorkCheck.state != "waiting")
                | WorkCheck.id.in_(
                    inbox._assigned(e, actor.ids("test", notices=True))
                    .with_only_columns(WorkCheck.id)
                    .correlate(None)
                ),
            )
            .order_by(WorkCheck.updated_at.desc(), WorkCheck.id.desc())
            .limit(8)
        )
        for x, title in rows:
            updates.append(
                dict(title=title, state=x.state, at=x.updated_at.isoformat(), section="tests")
            )
    return dict(
        name=e.name,
        roles=[
            dict(name=r.name, house=label, propose=r.propose, test=r.test, notices=r.notices)
            for g, r, label in actor.entries
        ],
        pending=pending,
        requests=counts,
        updates=sorted(updates, key=lambda u: u["at"], reverse=True)[:8],
    )
