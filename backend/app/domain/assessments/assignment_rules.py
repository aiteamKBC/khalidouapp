"""Pure rules for "Who is this for?" assignment rules (owner request 13 Dec, part C).

Confirmation threshold, repeat cycles, due dates, reminders, approval steps and
per-test limits. No I/O: the services in ``assessment_rules`` and
``assessment_delivery`` load the facts and call these functions.
"""

from datetime import UTC, datetime, timedelta

# A rule reaching more people than this (or everyone) needs the count confirmed.
CONFIRM_THRESHOLD = 50
# A web save delivers an assigned rule in the same request up to this many people.
INLINE_DELIVERY_LIMIT = 200
# How often the worker looks again at rules that keep matching new people.
REEVALUATE_EVERY = timedelta(hours=1)
# The longest a delivered open-track paper stays open when the rule sets no end.
OPEN_HORIZON = timedelta(days=365)
# A team leader may not drop the HR step on an exam-device test.
LEADER_FORBIDDEN_EXAM_APPROVALS = frozenset({"none", "leader"})
FOLLOW_UP_REPEATS = frozenset({"on_join_company", "on_team_change", "after_pass"})
OPEN_REQUEST_STATUSES = ("pending_leader", "pending_hr", "approved")
OPEN_ATTEMPT_STATUSES = ("assigned", "in_progress")


def utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def needs_confirmation(count: int, is_everyone: bool, confirm_count: int | None) -> bool:
    """True when the screen must show the count and ask before saving."""
    return (count > CONFIRM_THRESHOLD or is_everyone) and confirm_count != count


def within_window(
    current: datetime, available_from: datetime | None, available_until: datetime | None
) -> bool:
    if available_from is not None and utc(available_from) > current:
        return False
    return available_until is None or utc(available_until) > current


def _month_index(value: datetime) -> int:
    return value.year * 12 + value.month - 1


def _month_start(index: int) -> datetime:
    return datetime(index // 12, index % 12 + 1, 1, tzinfo=UTC)


def month_cycle(anchor: datetime, current: datetime, months: int) -> tuple[str, datetime]:
    """(cycle key ``YYYY-MM``, start of the next cycle) for an every-N-months rule.

    Cycles start in the anchor's month (the rule's creation) and every
    ``months`` after it; the key names the cycle's first month.
    """
    if months < 1:
        raise ValueError("A repeating rule needs at least one month.")
    first = _month_index(utc(anchor))
    steps = max(0, (_month_index(current) - first) // months)
    index = first + steps * months
    return f"{index // 12:04d}-{index % 12 + 1:02d}", _month_start(index + months)


def due_for(granted_at: datetime, due_at: datetime | None, due_days: int | None) -> datetime | None:
    if due_at is not None:
        return utc(due_at)
    if due_days is not None:
        return utc(granted_at) + timedelta(days=due_days)
    return None


def reminder_due(
    due: datetime | None, current: datetime, days_before: int | None, reminded: bool
) -> bool:
    """One reminder ``days_before`` days before the due date (never after it)."""
    if due is None or days_before is None or reminded:
        return False
    due = utc(due)
    return due - timedelta(days=days_before) <= current < due


def overdue_due(due: datetime | None, current: datetime, enabled: bool, notified: bool) -> bool:
    return bool(enabled and due is not None and not notified and utc(due) <= current)


def first_request_status(approval_mode: str, has_leader: bool) -> str:
    """Where a request made by a person starts, by the test's approval mode.

    A team with no leader (or a leader asking for himself) skips the leader step.
    """
    if approval_mode == "none":
        return "approved"
    if approval_mode == "hr":
        return "pending_hr"
    if approval_mode == "leader":
        return "pending_leader" if has_leader else "approved"
    return "pending_leader" if has_leader else "pending_hr"


def after_leader_approval(approval_mode: str) -> str:
    return "approved" if approval_mode == "leader" else "pending_hr"


def leader_may_set_approval(approval_mode: str, track: str) -> bool:
    return not (track == "exam" and approval_mode in LEADER_FORBIDDEN_EXAM_APPROVALS)


def limit_problem(
    *,
    max_attempts: int | None,
    used_attempts: int,
    retake_wait_days: int | None,
    last_submitted_at: datetime | None,
    current: datetime,
    prerequisite_required: bool,
    prerequisite_passed: bool,
) -> str | None:
    """The first per-test limit that stops a person taking the test now, or None.

    Codes: ``prerequisite`` | ``attempts`` | ``wait``.
    """
    if prerequisite_required and not prerequisite_passed:
        return "prerequisite"
    if max_attempts is not None and used_attempts >= max_attempts:
        return "attempts"
    if (
        retake_wait_days
        and last_submitted_at is not None
        and utc(last_submitted_at) + timedelta(days=retake_wait_days) > current
    ):
        return "wait"
    return None


LIMIT_MESSAGES = {
    "prerequisite": "Pass the required test first.",
    "attempts": "You have used every attempt allowed for this test.",
    "wait": "You can take this test again after the waiting time.",
}


def next_run(
    *,
    status: str,
    delivery: str,
    repeat: str,
    include_future: bool,
    available_from: datetime | None,
    available_until: datetime | None,
    current: datetime,
    next_cycle_at: datetime | None = None,
) -> datetime | None:
    """When the worker should look at this rule again (None: not needed)."""
    if status != "active" or delivery != "assigned":
        return None
    if available_until is not None and utc(available_until) <= current:
        return None
    if available_from is not None and utc(available_from) > current:
        return utc(available_from)
    candidates = []
    if include_future or repeat in FOLLOW_UP_REPEATS:
        candidates.append(current + REEVALUATE_EVERY)
    if repeat == "every_months" and next_cycle_at is not None:
        candidates.append(next_cycle_at)
    if not candidates:
        return None
    chosen = min(candidates)
    if available_until is not None and chosen >= utc(available_until):
        return None
    return chosen
