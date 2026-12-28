"""Spec 023: notices of auction houses sent before the feature was switched off lead nowhere, so the old
notice lists leave them out, and before the limit of 100 is applied (contract-managers.md). Invented
people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import UTC, datetime, timedelta

import pytest

from test_assessment_survey import employee_headers
from test_auction_tasks import h, rows  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import TaskNotification

LIMIT = 100
MANY = 120
SIDES = pytest.mark.parametrize("side", ["portal", "dashboard"])


def read(h, side):
    """The titles of the list, newest first."""
    return [one["title"] for one in data(ask(h, side, "GET"))]


def ask(h, side, method, action=""):
    path, headers = {
        "portal": ("/api/v1/employee-portal/notifications", employee_headers(h)),
        "dashboard": ("/api/v1/notifications", h.headers["lead"]),
    }[side]
    return h.client.request(method, path + action, headers=headers)


def unread(h):
    return {row.title for row in rows(h, TaskNotification, TaskNotification.read_at.is_(None))}


def write(h, side, *kinds, start):
    """One notice of each kind, a minute apart; their titles."""
    to = (
        {"employee_id": h.employees["visible"].id}
        if side == "portal"
        else {"admin_user_id": h.admins["lead"].id}
    )
    titles = [f"{kind} {number}" for number, kind in enumerate(kinds)]
    with h.factory() as db:
        for number, (kind, title) in enumerate(zip(kinds, titles, strict=True)):
            db.add(
                TaskNotification(
                    company_id=h.company_id, notification_type=kind, title=title, message=title,
                    dedupe_key=f"{side}:{title}", created_at=start + timedelta(minutes=number), **to,
                )
            )  # fmt: skip
        db.commit()
    return titles


@pytest.fixture()
def crowded(h):
    """Three old notices, and then more of auction houses than the list can hold, for each side."""

    def fill(side):
        now = datetime.now(UTC)
        # "housekeeping" only begins like the kinds that are left out.
        old = write(
            h, side, "task_assigned", "deadline_soon", "housekeeping", start=now - timedelta(days=9)
        )
        new = write(h, side, *["house_comment"] * MANY, start=now - timedelta(days=1))
        return old[::-1], new[::-1]

    return fill


@SIDES
def test_while_off_the_old_notices_are_not_pushed_out(h, crowded, monkeypatch, side):
    old, _new = crowded(side)
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    assert read(h, side) == old


@SIDES
def test_while_on_they_are_in_the_same_list(h, crowded, side):
    _old, new = crowded(side)
    assert read(h, side) == new[:LIMIT]


@SIDES
def test_while_on_both_kinds_are_shown_in_order(h, side):
    now = datetime.now(UTC)
    kinds = ("task_assigned", "house_assigned", "deadline_soon", "house_strike")
    written = write(h, side, *kinds, start=now - timedelta(hours=1))
    assert read(h, side) == written[::-1]


@SIDES
def test_read_all_leaves_what_is_not_shown_unread(h, crowded, monkeypatch, side):
    old, new = crowded(side)
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    assert data(ask(h, side, "POST", "/read-all")) == {"updated": len(old)}
    assert unread(h) == set(new)
    assert data(ask(h, side, "POST", "/read-all")) == {"updated": 0}
    # Switched on again, they are there, unread.
    monkeypatch.setattr(settings, "auction_houses_enabled", True)
    assert read(h, side) == new[:LIMIT]
    assert data(ask(h, side, "POST", "/read-all")) == {"updated": MANY}
    assert unread(h) == set()
