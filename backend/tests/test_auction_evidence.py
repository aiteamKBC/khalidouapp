"""Spec 023 M3: the time and the screenshots an acceptor sees with the work (contract-m3.md, "Acceptance").

Both show this task and the people on it only. Every acceptor sees the time. Screenshots are on for a
dashboard account and off for an employee, who sees them where a house turns them on (the owner's
answer after M3, contract-m4.md). Invented people only.
"""

# ruff: noqa: F811 - ``h`` and ``tested`` are imported and used as fixtures
import io
from datetime import UTC, datetime, timedelta
from urllib.parse import quote
from uuid import UUID, uuid4

import pytest
from PIL import Image

from auction_world import (
    accept,
    acceptors,
    ask,
    award_row,
    give,
    hand_in,
    person_id,
    refused,
    review,
)
from test_auction_reviews import tested  # noqa: F401 - a fixture
from test_auction_tasks import dash, h, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import Device, Screenshot, TaskAward, WorkSession


def device(h, db, key):
    row = Device(
        company_id=h.company_id, employee_id=h.employees[key].id, device_name=f"Synthetic {key}",
        installation_id=str(uuid4()), operating_system="Windows", agent_version="test",
        status="active",
    )  # fmt: skip
    db.add(row)
    db.flush()
    return row.id


def award_began(h, task_id, ago):
    """Move the present award back, so that there is time after it."""
    with h.factory() as db:
        db.get(TaskAward, award_row(h, task_id).id).created_at = datetime.now(UTC) - ago
        db.commit()


def tracked(h, key, task_id, ago, active, deducted=0):
    """An hour of tracking that began ``ago``."""
    began = datetime.now(UTC) - ago
    with h.factory() as db:
        db.add(
            WorkSession(
                company_id=h.company_id, employee_id=h.employees[key].id,
                device_id=device(h, db, key), task_id=UUID(task_id), started_at=began,
                ended_at=began + timedelta(hours=1), status="ended", active_seconds=active,
                deducted_seconds=deducted,
            )
        )  # fmt: skip
        db.commit()


def shot(h, key, task_id, ago, *, deleted=False):
    """A stored picture; its id."""
    picture = io.BytesIO()
    Image.new("RGB", (64, 48), "navy").save(picture, "PNG")
    path = settings.screenshot_storage_path / f"{uuid4().hex}.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(picture.getvalue())
    with h.factory() as db:
        row = Screenshot(
            company_id=h.company_id, employee_id=h.employees[key].id, device_id=device(h, db, key),
            task_id=UUID(task_id) if task_id else None, captured_at=datetime.now(UTC) - ago,
            storage_path=path.name, mime_type="image/png", width=64, height=48,
            file_size=path.stat().st_size, checksum=uuid4().hex,
            deleted_at=datetime.now(UTC) if deleted else None,
        )  # fmt: skip
        db.add(row)
        db.commit()
        return str(row.id)


def shots(h, task_id, who="tester", before=None):
    path = f"/reviews/{task_id}/screenshots" + (f"?before={before}" if before else "")
    return data(ask(h, who, "GET", path))


HOUR, DAY = timedelta(hours=1), timedelta(days=1)


@pytest.fixture()
def employees_see(h):
    """This house lets an employee who accepts see the screenshots."""
    rule(h, "acceptance.employee_screenshots", True)


def closed_to(h, who, task_id, picture):
    """No count, no list and no picture; the time is there."""
    shown = review(h, task_id, who)
    assert shown["screenshots"] is None and shown["time"] is not None
    for path in ("", f"/{picture}/thumbnail", f"/{picture}/file"):
        response = ask(h, who, "GET", f"/reviews/{task_id}/screenshots{path}")
        assert response.status_code == 404, (who, path)


def open_to(h, who, task_id, picture):
    shown = review(h, task_id, who)
    assert shown["screenshots"] == 1 and shown["time"] is not None
    assert [item["id"] for item in shots(h, task_id, who)["items"]] == [picture]
    for size in ("thumbnail", "file"):
        response = ask(h, who, "GET", f"/reviews/{task_id}/screenshots/{picture}/{size}")
        assert response.status_code == 200, (who, size)


def test_time_is_all_of_this_task_and_only_of_these_people(h, tested):
    award_began(h, tested, 2 * DAY)
    other = give(h, title="Other")
    tracked(h, "visible", tested, 5 * HOUR, 600, deducted=60)
    tracked(h, "visible", tested, 3 * HOUR, 300)
    tracked(h, "ana", tested, 4 * HOUR, 120)
    tracked(h, "visible", tested, 3 * DAY, 100)  # before the present award: other points, say
    tracked(h, "ben", tested, 4 * HOUR, 1000)  # not on the task
    tracked(h, "visible", other, 7 * HOUR, 1000)
    time = review(h, tested, "tester")["time"]
    assert time["total_seconds"] == 1060
    assert {row["person"]["id"]: row["seconds"] for row in time["people"]} == {
        person_id(h, "visible"): 940, person_id(h, "ana"): 120,
    }  # fmt: skip


def test_screenshots_are_of_this_task_these_people_and_this_award(h, tested, employees_see):
    award_began(h, tested, 2 * DAY)
    other = give(h, title="Other")
    mine, helpers = shot(h, "visible", tested, 2 * HOUR), shot(h, "ana", tested, HOUR)
    hidden = [
        shot(h, "visible", tested, 3 * DAY),  # before this award
        shot(h, "ben", tested, HOUR),  # not on the task
        shot(h, "visible", other, HOUR),
        shot(h, "visible", None, HOUR),
        shot(h, "visible", tested, HOUR, deleted=True),
    ]
    shown = shots(h, tested)
    assert set(shown) == {"items", "next"}
    assert [item["id"] for item in shown["items"]] == [helpers, mine]  # newest first
    assert set(shown["items"][0]) == {"id", "person", "captured_at"}
    assert shown["items"][0]["person"]["id"] == person_id(h, "ana")
    assert review(h, tested, "tester")["screenshots"] == 2
    for size in ("thumbnail", "file"):
        opened = ask(h, "tester", "GET", f"/reviews/{tested}/screenshots/{mine}/{size}")
        assert opened.status_code == 200, opened.text
        assert opened.headers["content-type"].startswith("image/")
        assert "no-store" in opened.headers["cache-control"]
        for one in hidden:
            path = f"/reviews/{tested}/screenshots/{one}/{size}"
            assert ask(h, "tester", "GET", path).status_code == 404


def test_screenshots_come_twenty_four_at_a_time(h, tested, employees_see):
    award_began(h, tested, 2 * DAY)
    ids = [shot(h, "visible", tested, timedelta(minutes=minute)) for minute in range(1, 31)]
    first = shots(h, tested)
    assert [item["id"] for item in first["items"]] == ids[:24]
    assert first["next"]
    second = shots(h, tested, before=quote(first["next"], safe=""))
    assert [item["id"] for item in second["items"]] == ids[24:]
    assert second["next"] is None
    assert review(h, tested, "tester")["screenshots"] == 30


def test_a_house_may_hide_the_time_and_still_show_the_screenshots(h, tested, employees_see):
    award_began(h, tested, 2 * DAY)
    shot(h, "visible", tested, HOUR)
    rule(h, "acceptance.show_time", False)
    for who in ("tester", "admin lead"):
        shown = review(h, tested, who)
        assert (shown["time"], shown["screenshots"]) == (None, 1), who
        data(accept(h, tested, who))


def test_by_default_only_a_dashboard_account_sees_the_screenshots(h, tested):
    award_began(h, tested, 2 * DAY)
    picture = shot(h, "visible", tested, HOUR)
    closed_to(h, "tester", tested, picture)
    data(accept(h, tested, "tester"))
    open_to(h, "admin lead", tested, picture)


def test_a_named_dashboard_account_sees_them_too(h):
    """The account decides, not the place in the chain. This one manages no house."""
    acceptors(h, "admin empty")
    task_id = give(h)
    picture = shot(h, "visible", task_id, timedelta(0))
    data(hand_in(h, task_id))
    open_to(h, "admin empty", task_id, picture)


def test_each_kind_of_acceptor_follows_their_own_rule(h, tested, employees_see):
    award_began(h, tested, 2 * DAY)
    picture = shot(h, "visible", tested, HOUR)
    rule(h, "acceptance.show_screenshots", False)
    open_to(h, "tester", tested, picture)
    data(accept(h, tested, "tester"))
    closed_to(h, "admin lead", tested, picture)


def test_one_task_may_show_them_to_an_employee(h, tested):
    award_began(h, tested, 2 * DAY)
    picture = shot(h, "visible", tested, HOUR)
    rule(h, "acceptance.employee_screenshots", True, level="task", owner_id=UUID(tested))
    open_to(h, "tester", tested, picture)


def test_the_pictures_close_with_the_turn(h, tested, employees_see):
    picture = shot(h, "visible", tested, timedelta(0))
    base = f"/reviews/{tested}/screenshots"
    paths = [base, f"{base}/{picture}/thumbnail", f"{base}/{picture}/file"]

    def opened(who):
        return [ask(h, who, "GET", path).status_code for path in paths]

    assert (opened("tester"), opened("admin lead")) == ([200] * 3, [404] * 3)
    data(accept(h, tested, "tester"))
    for path in paths:
        refused(ask(h, "tester", "GET", path), "REVIEW_NOT_FOUND", 404)
    assert opened("admin lead") == [200] * 3
    data(accept(h, tested))
    assert opened("admin lead") == [404] * 3


def test_other_agreed_points_keep_the_pictures(h, tested, employees_see):
    """The same person goes on with the same work, though the points make a new award row."""
    award_began(h, tested, 2 * DAY)
    picture = shot(h, "visible", tested, HOUR)
    body = {"employee_id": person_id(h, "visible"), "points": 100, "reason": "Invented"}
    data(dash(h, "POST", f"/tasks/{tested}/assign", json=body))
    assert [item["id"] for item in shots(h, tested)["items"]] == [picture]
    assert review(h, tested, "tester")["screenshots"] == 1
