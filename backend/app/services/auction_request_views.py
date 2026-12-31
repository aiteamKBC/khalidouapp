"""Requests as the screens read them. The employee's view leaves out the reason for passing the
open-task limit and who else is in the house."""

from collections.abc import Mapping, Sequence
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.auction_houses import requests as terms
from app.domain.auction_houses.catalogue import BY_KEY
from app.models import AdminUser, AuctionHouse, Employee, HouseTaskRequest, Task, TaskAttachment
from app.services import auction_houses, auction_settings, auction_viewers
from app.services.auction_bans import banned
from app.services.auction_paging import before_mark, page_mark
from app.services.auction_request_common import (
    AGREED,
    CLOSED,
    CONFIRM,
    OFFERED,
    OPEN,
    TRACK,
    WAITING,
    houses_to_ask,
    own_request,
    read_request,
    visible,
    why_not_ask,
    workable,
)
from app.services.auction_requests import own_rules, terms_of
from app.services.auction_scope import get_managed_house
from app.services.auction_task_awards import at_limit, open_counts
from app.services.auction_task_common import Actor, badge, number, person, task_values
from app.services.auction_task_time import tracked_seconds
from app.services.session_tracking import utc

ON_A_PAGE = 30
MAX_FILES = 40
STATES = {"waiting": (WAITING,), "offered": (OFFERED,), "closed": CLOSED}
Tab = Literal["waiting", "offered", "closed"]
# What the employee's form reads. Nothing else about the house's rules is sent.
FORM_KEYS = (
    "task_form.description", "task_form.attachments", "task_form.metrics", "task_form.deadline",
    "task_form.priority", "task_form.labels", "task_form.estimate", "task_form.checklist",
    "metrics.list", "points.precision", TRACK, CONFIRM,
)


def _veiled(db: Session, actor: Actor, rows: Sequence[Any]) -> set[UUID]:
    """Agreed work that came back and that this manager may still bid on: its points stay sealed."""
    agreed = [task.id for request, task, _house in rows if request.state == AGREED]
    if not agreed or isinstance(actor, Employee):
        return set()
    return auction_viewers.veiled(db, actor, agreed)


def _when(value: Any) -> str | None:
    return utc(value).isoformat() if value else None


def _line(
    request: HouseTaskRequest,
    task: Task,
    badges: Mapping[UUID, Mapping[str, Any]],
    asker: Mapping[str, Any] | None,
    sealed: bool,
) -> dict[str, Any]:
    settled = request.agreed or {}
    due = settled.get("deadline") if settled else task.deadline and task.deadline.isoformat()
    return {
        "task_id": str(task.id),
        "title": settled.get("title") or task.name,
        "house": badge(badges[request.house_id]),
        "person": person(asker),
        "state": request.state,
        "version": request.version,
        "asked_points": None if sealed else request.asked.get("points"),
        "points": None if sealed else number(request.points),
        "deadline": due or None,
        "sent_at": _when(request.created_at),
        "decided_at": _when(request.decided_at),
        "closed_at": _when(request.closed_at),
    }


def _lines(
    db: Session, actor: Actor, rows: Sequence[Any]
) -> list[dict[str, Any]]:
    houses = {house.id: house for _request, _task, house in rows}
    badges = auction_houses.badges(db, list(houses.values()))
    people = auction_houses.people(
        db, actor.company_id, employee_ids={request.employee_id for request, _task, _house in rows}
    )
    sealed = _veiled(db, actor, rows)
    return [
        _line(
            request, task, badges, people.get(("employee", request.employee_id)), task.id in sealed
        )
        for request, task, _house in rows
    ]


def _query(actor: Actor):
    return (
        select(HouseTaskRequest, Task, AuctionHouse)
        .join(Task, Task.id == HouseTaskRequest.task_id)
        .join(AuctionHouse, AuctionHouse.id == HouseTaskRequest.house_id)
        .where(visible(actor))
    )


def _page(db: Session, actor: Actor, query: Any, before: str | None) -> dict[str, Any]:
    if before:
        query = query.where(before_mark(before, HouseTaskRequest.created_at, HouseTaskRequest.id))
    rows = (
        db.execute(
            query.order_by(HouseTaskRequest.created_at.desc(), HouseTaskRequest.id.desc()).limit(
                ON_A_PAGE + 1
            )
        )
        .unique()
        .all()
    )
    page = rows[:ON_A_PAGE]
    return {
        "items": _lines(db, actor, page),
        "next": page_mark(page[-1][0].created_at, page[-1][0].id)
        if len(rows) > ON_A_PAGE
        else None,
    }


# ---- lists ---------------------------------------------------------------------------


def mine(db: Session, employee: Employee, before: str | None) -> dict[str, Any]:
    """The employee's own requests: the open ones all at once, the settled ones a page at a time."""
    still_open = (
        db.execute(
            _query(employee)
            .where(HouseTaskRequest.state.in_(OPEN))
            .order_by(HouseTaskRequest.created_at.desc(), HouseTaskRequest.id.desc())
        )
        .unique()
        .all()
        if before is None
        else []
    )
    settled = _page(
        db, employee, _query(employee).where(HouseTaskRequest.state.in_(CLOSED)), before
    )
    trackable = {task.id for task, _house in workable(db, employee)} if still_open else set()
    open_lines = _lines(db, employee, still_open)
    for line, (_request, task, _house) in zip(open_lines, still_open, strict=True):
        line["track"] = task.id in trackable
    return {
        "open": open_lines,
        "closed": settled["items"],
        "next": settled["next"],
        "can_ask": bool(houses_to_ask(db, employee)),
    }


def listed(
    db: Session, admin: AdminUser, tab: Tab, house_id: UUID | None, before: str | None
) -> dict[str, Any]:
    query = _query(admin)
    count = (
        select(HouseTaskRequest.state, func.count())
        .select_from(HouseTaskRequest)
        .join(AuctionHouse, AuctionHouse.id == HouseTaskRequest.house_id)
        .where(visible(admin), HouseTaskRequest.state.in_(OPEN))
        .group_by(HouseTaskRequest.state)
    )
    if house_id is not None:
        get_managed_house(db, admin, house_id)
        query = query.where(HouseTaskRequest.house_id == house_id)
        count = count.where(HouseTaskRequest.house_id == house_id)
    counts = {state: number_ for state, number_ in db.execute(count)}
    page = _page(db, admin, query.where(HouseTaskRequest.state.in_(STATES[tab])), before)
    own = str(admin.employee_id) if admin.employee_id else None
    for item in page["items"]:
        item["own"] = own is not None and (item["person"] or {}).get("id") == own
    return {
        **page,
        "counts": {"waiting": counts.get(WAITING, 0), "offered": counts.get(OFFERED, 0)},
    }


def form(db: Session, employee: Employee) -> dict[str, Any]:
    houses = houses_to_ask(db, employee)
    badges = auction_houses.badges(db, [house for house, _values in houses])
    blocked = why_not_ask(db, employee, houses)
    return {
        "houses": sorted(
            (
                {
                    "house": badge(badges[house.id]),
                    "settings": {key: values[key] for key in FORM_KEYS},
                    "blocked": blocked.get(house.id),
                }
                for house, values in houses
            ),
            key=lambda one: (one["house"]["name"]["en"] or one["house"]["name"]["ar"]).casefold(),
        )
    }


# ---- one request ---------------------------------------------------------------------


def _rule_changes(
    db: Session, task: Task, house_values: Mapping[str, Any], own: Mapping[str, Any]
) -> list[dict[str, Any]]:
    keys = [key for key in terms.changed_rules(own, house_values) if key in BY_KEY]
    named = {
        str(one)
        for key in keys
        if BY_KEY[key].kind == "people"
        for one in [*own[key], *(house_values.get(key) or [])]
    }
    people = auction_houses.people(
        db,
        task.company_id,
        employee_ids={UUID(one.partition(":")[2]) for one in named if one.startswith("employee:")},
        admin_ids={UUID(one.partition(":")[2]) for one in named if one.startswith("admin:")},
    )
    names = {f"{kind}:{one_id}": found["name"] for (kind, one_id), found in people.items()}
    return [
        {
            "key": key,
            "label": {"en": BY_KEY[key].label.en, "ar": BY_KEY[key].label.ar},
            "before": terms.in_words(BY_KEY[key], house_values.get(key), names),
            "after": terms.in_words(BY_KEY[key], own[key], names),
        }
        for key in keys
    ]


def detail(db: Session, actor: Actor, task_id: UUID) -> dict[str, Any]:
    request, task, house = read_request(db, actor, task_id)
    values = task_values(db, task)
    house_values = auction_settings.values_for(db, task.company_id, house_id=house.id)
    is_open = request.state in OPEN
    # An agreed task goes on changing on the board; the request keeps what was agreed.
    now = request.agreed or terms_of(db, task, request.points)
    asked = request.asked
    if _veiled(db, actor, [(request, task, house)]):
        now, asked = {**now, "points": None}, {**asked, "points": None}
    own = own_rules(db, task)
    files = db.scalars(
        select(TaskAttachment)
        .where(TaskAttachment.task_id == task.id, TaskAttachment.company_id == task.company_id)
        .order_by(TaskAttachment.created_at)
        .limit(MAX_FILES)
    ).all() if request.state != AGREED else []
    line = _lines(db, actor, [(request, task, house)])[0]
    answered = request.decided_at is not None
    people = auction_houses.people(
        db,
        task.company_id,
        admin_ids={request.decided_by_admin_id} if request.decided_by_admin_id else (),
    )
    by = request.decided_by_admin_id
    decider = people.get(("admin", by)) if by else None
    shown = {
        **line,
        "asked": asked,
        "terms": now,
        "changes": terms.changed_fields(request.asked, now) if answered and is_open else [],
        "rule_changes": _rule_changes(db, task, house_values, own) if answered and is_open else [],
        # Names of the metrics scored on either side, also when the house stopped using one.
        "metrics": [
            {"id": metric["id"], "name": metric["name"]}
            for metric in values["metrics.list"]
            if metric["id"] in {*now["metrics"], *request.asked.get("metrics", {})}
        ],
        "files": [
            {
                "id": str(file.id),
                "file_name": file.file_name,
                "content_type": file.content_type,
                "size_bytes": file.size_bytes,
                "created_at": file.created_at.isoformat(),
            }
            for file in files
        ],
        "note": request.note,
        "reply": request.reply,
        "decided_by": person(decider),
        "tracked_seconds": tracked_seconds(
            db, task.company_id, [task.id], employee_id=request.employee_id
        )[task.id],
    }
    if isinstance(actor, Employee):
        return {
            **shown,
            "can": {
                "withdraw": request.state == WAITING,
                "answer": request.state == OFFERED,
                "track": is_open and bool(house_values[TRACK]),
            },
        }
    mine_too = own_request(actor, request)
    held = open_counts(db, house.id, except_task=task.id, employee_id=request.employee_id)
    return {
        **shown,
        "own": mine_too,
        "task_settings": own,
        "asker": {
            "open_tasks": held.get(request.employee_id, 0),
            "at_limit": at_limit(db, house, task, request.employee_id, values) is not None,
            "banned": bool(banned(db, [request.employee_id])),
        },
        "can": {"decide": is_open and not mine_too and house.status == "active",
                "decline": is_open and not mine_too},
    }
