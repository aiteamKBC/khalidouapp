"""What every house-task service shares: who is asking, what they may do, and the log."""

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import (
    DONE,
    HELD,
    OWN_MOVES,
    SELECTABLE,
    WORKING,
    refusal,
)
from app.domain.auction_houses.catalogue import HOUSE, TASK
from app.domain.auction_houses.settings import resolve
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionSettingValue,
    Employee,
    Task,
    TaskDependency,
)
from app.services import auction_settings
from app.services.auction_scope import get_managed_task, get_own_work
from app.services.audit import record_audit_log
from app.services.task_records import record_task_activity

Actor = AdminUser | Employee
WAIT_RULE = "work.dependencies_block_start"


def read_task(db: Session, actor: Actor, task_id: UUID) -> tuple[Task, AuctionHouse]:
    if isinstance(actor, Employee):
        return get_own_work(db, actor, task_id)
    return get_managed_task(db, actor, task_id)


def lock_task(db: Session, actor: Actor, task_id: UUID) -> tuple[Task, AuctionHouse]:
    """The task for a change: task row locked, then house row. Archived work is read-only.

    A helper gets here too; ``permissions`` says what they may do.
    """
    if isinstance(actor, Employee):
        return get_own_work(db, actor, task_id, lock=True)
    task, house = get_managed_task(db, actor, task_id, lock=True)
    if task.status != "active":
        raise ApiError("TASK_ARCHIVED", "This task is archived, so it can no longer change.", 409)
    return task, house


def task_values(db: Session, task: Task) -> dict[str, Any]:
    return auction_settings.values_for(
        db, task.company_id, house_id=task.house_id, task_id=task.id
    )


def with_open_dependencies(db: Session, task_ids: Collection[UUID]) -> set[UUID]:
    """Which of these tasks depend on work that is not finished. An archived task holds nobody up."""
    if not task_ids:
        return set()
    needed = aliased(Task)
    return set(
        db.scalars(
            select(TaskDependency.task_id)
            .join(needed, needed.id == TaskDependency.depends_on_task_id)
            .where(
                TaskDependency.task_id.in_(task_ids),
                needed.status == "active",
                needed.stage != DONE,
            )
            .distinct()
        )
    )


def is_waiting(db: Session, task: Task, values: Mapping[str, Any]) -> bool:
    return bool(values[WAIT_RULE]) and bool(with_open_dependencies(db, [task.id]))


def waiting_among(
    db: Session, company_id: UUID, rows: Iterable[Any], house_values: Mapping[UUID, Mapping]
) -> set[UUID]:
    """``is_waiting`` for a list of cards, in two queries. One task may override its house's rule."""
    houses = {row.id: row.house_id for row in rows}
    unfinished = with_open_dependencies(db, houses)
    if not unfinished:
        return set()
    own = {
        owner_id: {WAIT_RULE: value}
        for owner_id, value in db.execute(
            select(AuctionSettingValue.owner_id, AuctionSettingValue.value).where(
                AuctionSettingValue.company_id == company_id,
                AuctionSettingValue.level == TASK,
                AuctionSettingValue.key == WAIT_RULE,
                AuctionSettingValue.owner_id.in_(unfinished),
            )
        )
    }
    return {
        task_id
        for task_id in unfinished
        if resolve(
            WAIT_RULE,
            {
                TASK: own.get(task_id, {}),
                HOUSE: {WAIT_RULE: house_values[houses[task_id]][WAIT_RULE]},
            },
        ).value
    }


def can_move(task: Any, *, waiting: bool) -> bool:
    """May its holder drag this card between "held" and "working"? ``task`` is a row or a Task."""
    return (
        refusal(
            meaning=task.stage,
            target=WORKING if task.stage == HELD else HELD,
            is_holder=True,
            blocked=task.blocked_reason is not None,
            waiting=waiting,
        )
        is None
    )


@dataclass(frozen=True)
class Cutting:
    """Where a bulk or split task stands: ``auction_lots.cutting``."""

    cut: bool
    left: int  # units or parts nobody decided about yet
    settled: bool


def permissions(
    actor: Actor,
    task: Task,
    values: Mapping[str, Any],
    *,
    waiting: bool,
    round_live: bool = False,
    handed_in: bool = False,
    own_work: bool = False,
    named_step: bool = False,
    bidder: bool = False,
    veiled: bool = False,
    can_repeat: bool = False,
    came_back: bool = False,
    can_strike: bool = False,
    cutting: Cutting | None = None,
) -> dict[str, bool]:
    """The one answer to "what may this person do", used by the screens and by every write.

    An employee only gets here for work they hold or help with. ``handed_in``: at least once under
    the present award, which locks its shares. The other facts are about a manager: ``own_work``,
    they hold the task or have a share in it; ``named_step``, a named person has to accept next;
    ``bidder``, they bid on it themselves; ``veiled``, its price is sealed for them; ``can_repeat``,
    it can become version 1 of a routine; ``came_back``, the last person did not finish it and nobody
    has it; ``can_strike``, whoever has or had it can get a strike from them; ``cutting``, a bulk or
    split task. Writes to the task's own checklist, files and block may leave them out.
    """
    live = task.status == "active"
    settled = cutting is not None and cutting.settled
    unfinished = live and task.stage != DONE and not settled
    files = values["task_form.attachments"] != "off"
    if isinstance(actor, Employee):
        # From handing in until it comes back, the work stays as the acceptors read it.
        in_hand = live and task.stage in OWN_MOVES
        holder = task.assignee_employee_id == actor.id
        return {
            "move": holder and in_hand and can_move(task, waiting=waiting),
            "tick_checklist": in_hand,
            "edit_checklist": in_hand and values["work.holder_edits_checklist"],
            "block": holder and in_hand and values["work.holder_can_block"],
            "comment": live,
            "attach": in_hand and files,
            "track": live and task.stage in SELECTABLE,
            "hand_in": holder and in_hand,
            "share": holder and in_hand and not handed_in and values["helpers.allowed"]
            and task.execution_mode is None,
            "edit_shares": False,
            "skip_step": False,
            "edit": False,
            "edit_terms": False,
            "assign": False,
            "archive": False,
            "publish": False,
            "run_auction": False,
            "rest": False,
            "make_routine": False,
            "take_back": False,
            "strike": False,
        }
    unheld = unfinished and task.assignee_employee_id is None
    decides = not round_live and not bidder
    return {
        "move": False,
        "tick_checklist": unfinished,
        "edit_checklist": unfinished,
        "block": unfinished,
        "comment": live,
        "attach": unfinished and files,
        "track": False,
        "hand_in": False,
        "share": False,
        "edit_shares": unfinished
        and task.execution_mode != "solo"
        and task.assignee_employee_id is not None
        and not own_work
        and not veiled,
        "skip_step": unfinished and named_step and not own_work,
        "edit": unfinished,
        # The deadline, the metrics and the task's own rules. The other fields stay open.
        "edit_terms": unfinished and not own_work,
        # What is left of a bulk or split task is given out with ``rest``, never in one step. One
        # that a single person had whole and that came back can go to the next person whole.
        "assign": unfinished
        and values["assignment.direct"]
        and decides
        and not own_work
        and not veiled
        and not (unheld and cutting is not None and not came_back),
        "archive": live and not settled,
        "publish": unheld and decides and not (cutting is not None and cutting.cut),
        "run_auction": live and round_live and not bidder,
        "rest": unheld and decides and not veiled and cutting is not None and cutting.left > 0,
        "make_routine": live and can_repeat,
        "take_back": unfinished
        and task.assignee_employee_id is not None
        and not own_work
        and not bidder
        and not veiled,
        "strike": can_strike,
    }


def require(allowed: bool, code: str, message: str, status: int = 403) -> None:
    if not allowed:
        raise ApiError(code, message, status)


def require_unfinished(task: Task) -> None:
    if task.stage == DONE:
        raise ApiError("TASK_FINISHED", "This task is finished, so it can no longer change.", 409)


def log(
    db: Session, actor: Actor, task: Task, action: str, details: dict[str, Any] | None = None
) -> None:
    if isinstance(actor, Employee):
        record_task_activity(db, task, action, employee=actor, details=details)
        return
    record_task_activity(db, task, action, admin=actor, details=details)
    record_audit_log(
        db, actor, action, "house_task", entity_id=task.id, entity_name=task.name, details=details
    )


def badge(value: Mapping[str, Any]) -> dict[str, Any]:
    """``HouseBadge``, written out so that nothing else of a house can reach an employee."""
    return {
        "id": value["id"],
        "name": value["name"],
        "everyone": value["everyone"],
        "teams": [
            {
                "id": team["id"],
                "name": team["name"],
                "arms": team["arms"],
                "member_count": team["member_count"],
            }
            for team in value["teams"]
        ],
    }


def person(value: Mapping[str, Any] | None) -> dict[str, Any] | None:
    if value is None:
        return None
    return {
        "id": value["id"],
        "kind": value["kind"],
        "name": value["name"],
        "avatar_url": value["avatar_url"],
        "team_id": value["team_id"],
        "arms": value["arms"],
    }


def number(value: Any) -> int | float | None:
    """Points as a plain JSON number: 50, not 50.0 or "50.00"."""
    if value is None:
        return None
    return int(value) if value == int(value) else float(value)
