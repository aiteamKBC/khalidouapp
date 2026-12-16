"""Version states and the page state of a job description (pure).

draft (HR only) -> sent -> approved | changes_requested. HR can withdraw
sent -> draft. Approving supersedes the previously approved version. In force
is the latest approved version. At most one draft and one sent version exist
per job description at a time.
"""

from __future__ import annotations

from dataclasses import dataclass

DRAFT = "draft"
SENT = "sent"
APPROVED = "approved"
CHANGES_REQUESTED = "changes_requested"
SUPERSEDED = "superseded"

# States from which "Edit" copies into a new draft.
EDITABLE_BY_COPY = (SENT, APPROVED, CHANGES_REQUESTED)
# Versions the employee has been shown (for "compare with the last version he saw").
SEEN_STATES = (SENT, APPROVED, CHANGES_REQUESTED, SUPERSEDED)

PAGE_STATES = ("none", "draft", "waiting", "changes_requested", "approved", "edit_requested", "unassigned")

TRANSITIONS = {
    (DRAFT, "send"): SENT,
    (SENT, "withdraw"): DRAFT,
    (SENT, "approve"): APPROVED,
    (SENT, "request_changes"): CHANGES_REQUESTED,
    (APPROVED, "supersede"): SUPERSEDED,
}


class TransitionError(ValueError):
    def __init__(self, state: str, action: str) -> None:
        self.state = state
        self.action = action
        super().__init__(f"cannot {action} a {state} version")


def next_state(state: str, action: str) -> str:
    target = TRANSITIONS.get((state, action))
    if target is None:
        raise TransitionError(state, action)
    return target


@dataclass(frozen=True)
class VersionFacts:
    """What the page state needs from one version."""

    number: int
    state: str


def in_force(versions: list[VersionFacts]) -> VersionFacts | None:
    approved = [version for version in versions if version.state == APPROVED]
    return max(approved, key=lambda version: version.number) if approved else None


def latest(versions: list[VersionFacts]) -> VersionFacts | None:
    return max(versions, key=lambda version: version.number) if versions else None


def page_state(*, assigned: bool, versions: list[VersionFacts], open_edit_request: bool) -> str:
    """The HR page filter state of one job description.

    The newest version decides: sent -> waiting, changes_requested,
    draft, approved (edit_requested while an edit request is open).
    """
    if not assigned:
        return "unassigned"
    newest = latest(versions)
    if newest is None:
        return "none"
    if newest.state == SENT:
        return "waiting"
    if newest.state == CHANGES_REQUESTED:
        return "changes_requested"
    if newest.state == DRAFT:
        return "draft"
    if in_force(versions) is not None:
        return "edit_requested" if open_edit_request else "approved"
    return "draft"


def needs_what_changed(*, earlier_states: list[str], open_request: bool) -> bool:
    """A version that follows a sent/approved one, or answers a request, needs a note."""
    return open_request or any(state in SEEN_STATES for state in earlier_states)


def days_waiting(sent_on_ordinal: int | None, today_ordinal: int) -> int | None:
    if sent_on_ordinal is None:
        return None
    return max(0, today_ordinal - sent_on_ordinal)
