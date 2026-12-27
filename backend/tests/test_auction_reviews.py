"""Spec 023 M3: accepting work and posting its points (contract-m3.md, "Acceptance").

"visible" holds the work, "tester" is a named acceptor and house manager "lead" accepts last.
Expected answers are written by hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import io
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from urllib.parse import quote
from uuid import UUID, uuid4

import pytest
from PIL import Image
from sqlalchemy.exc import IntegrityError

from auction_world import (
    accept,
    acceptors,
    add_manager,
    add_person,
    ask,
    award_row,
    fix,
    give,
    hand_in,
    handed_in,
    ledger,
    link_account,
    nobody,
    on_ticket,
    open_ticket,
    person_id,
    queue,
    refused,
    review,
    said,
    set_shares,
    share,
    submissions,
    task_of,
    task_row,
    told,
    tracker,
)
from test_assessment_survey import employee_headers
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    make_house,
    new,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    AuctionHouse,
    AuditLog,
    Device,
    Screenshot,
    Task,
    TaskAward,
    TaskPointEntry,
    TaskSubmission,
    WorkSession,
)

PLAN = ("plan.txt", b"invented plan", "text/plain")
ITEM_KEYS = {
    "task_id", "title", "house", "by", "points", "revision", "submitted_at", "state",
    "open_tickets",
}  # fmt: skip
DETAIL_KEYS = ITEM_KEYS | {
    "description", "deadline", "metrics", "checklist", "attachments", "submissions", "chain",
    "tickets", "shares", "time", "screenshots", "bonus", "creativity", "can",
}  # fmt: skip
POSTED_KEYS = {"total", "bonus_percent", "bonus_reason", "creative", "payouts", "posted_at"}


@pytest.fixture()
def tested(h):
    """Handed in with a file; first "tester" accepts, then the managers. "ana" helps for 30%."""
    for key in ("ana", "tester", "ben"):
        add_person(h, key)
    acceptors(h, "tester")
    task_id = give(h, checklist=["Step"], description="Invented description")
    share(h, task_id, "ana", 30)
    data(hand_in(h, task_id, files=[PLAN]))
    return task_id


def unread(h, who, task_id):
    refused(ask(h, who, "GET", f"/reviews/{task_id}"), "REVIEW_NOT_FOUND", 404)


# ---- what an acceptor reads ------------------------------------------------------------


def test_the_review_is_exactly_this(h, tested):
    shown = review(h, tested, "tester")
    assert set(shown) == DETAIL_KEYS
    assert (shown["points"], shown["revision"], shown["state"]) == (55, 1, "review")
    assert (shown["by"]["id"], shown["description"]) == (
        person_id(h, "visible"), "Invented description",
    )  # fmt: skip
    assert shown["checklist"] == [{"title": "Step", "completed": False}]
    assert shown["can"] == {"accept": True, "open_ticket": True}
    # The bonus belongs to the last step.
    assert (shown["bonus"], shown["creativity"]) == (None, "optional")
    assert [step["state"] for step in shown["chain"]] == ["now", "next"]
    assert data(tracker(h, "GET", f"/reviews/{tested}", "tester")) == shown

    data(accept(h, tested, "tester"))
    last = review(h, tested)
    assert set(last) == DETAIL_KEYS
    assert last["bonus"] == {"max_percent": 20, "reason_required": True}


def test_the_queue_is_the_readers_own_oldest_first(h, tested):
    second = handed_in(h, title="Second")
    shown = queue(h, "tester")
    assert set(shown) == {"waiting", "points_pending", "items"}
    assert (shown["waiting"], shown["points_pending"]) == (2, 110)
    assert [item["task_id"] for item in shown["items"]] == [tested, second]
    assert set(shown["items"][0]) == ITEM_KEYS
    # Returned work comes after what is waiting.
    data(open_ticket(h, tested, "tester"))
    items = queue(h, "tester")["items"]
    assert [(item["task_id"], item["state"]) for item in items] == [
        (second, "review"), (tested, "returned"),
    ]  # fmt: skip
    assert items[1]["open_tickets"] == 1
    for who in ("visible", "ana", "ben", "admin lead", "admin hr", "admin empty"):
        assert queue(h, who)["items"] == [], who


def test_the_counts_follow_the_turn(h, tested):
    def counts():
        employee = data(portal(h, "GET", "/status", key="tester"))["review_count"]
        work = data(portal(h, "GET", "/work", key="tester"))["review_count"]
        return employee, work, data(dash(h, "GET", "/status"))["review_count"]

    assert counts() == (1, 1, 0)
    data(accept(h, tested, "tester"))
    assert counts() == (0, 0, 1)
    data(accept(h, tested))
    assert counts() == (0, 0, 0)


def test_a_named_account_that_manages_no_house_has_a_queue(h):
    status = data(dash(h, "GET", "/status", "empty"))
    assert (status["house_count"], status["reviews"], status["review_count"]) == (0, False, 0)
    acceptors(h, "admin empty")
    task_id = handed_in(h)
    status = data(dash(h, "GET", "/status", "empty"))
    assert (status["house_count"], status["reviews"], status["review_count"]) == (0, True, 1)
    assert [item["task_id"] for item in queue(h, "admin empty")["items"]] == [task_id]
    # The review, and nothing else of the house.
    refused(dash(h, "GET", f"/tasks/{task_id}", "empty"), "TASK_NOT_FOUND", 404)
    data(accept(h, task_id, "admin empty"))
    status = data(dash(h, "GET", "/status", "empty"))
    assert (status["reviews"], status["review_count"]) == (True, 0)  # was named


# ---- whose turn it is ------------------------------------------------------------------


STRANGERS = ["ben", "hidden", "foreign", "admin empty", "admin foreign"]


@pytest.mark.parametrize("who", [*STRANGERS, "admin lead", "admin hr"])
def test_everyone_but_the_present_acceptor_finds_nothing(h, tested, who):
    """Managers too: their own step comes later, and ``TaskDetail`` shows them the rest."""
    sent = submissions(h, tested)[0]
    file = review(h, tested, "tester")["submissions"][0]["files"][0]["id"]
    for method, path, body in (
        ("GET", "", None),
        ("POST", "/accept", {"submission_id": str(sent.id)}),
        ("POST", "/tickets", {"title": "Taken", "body": "Taken"}),
        ("POST", f"/tickets/{nobody()}/reply", {"body": "Taken"}),
        ("GET", "/screenshots", None),
        ("GET", f"/screenshots/{nobody()}/thumbnail", None),
        ("GET", f"/screenshots/{nobody()}/file", None),
        ("GET", f"/files/{nobody()}", None),
        ("GET", f"/submissions/{sent.id}/files/{file}", None),
    ):
        response = ask(h, who, method, f"/reviews/{tested}{path}", json=body)
        refused(response, "REVIEW_NOT_FOUND", 404)
    # The same answer as for work that does not exist.
    unread(h, who, nobody())
    assert task_of(h, tested)["delivery"]["chain"][0]["state"] == "now"


def test_after_accepting_it_is_no_longer_theirs(h, tested):
    unread(h, "admin lead", tested)
    answer = data(accept(h, tested, "tester"))
    assert (answer["posted"], answer["next"]) == (None, None)  # next is any manager
    unread(h, "tester", tested)
    refused(accept(h, tested, "tester"), "REVIEW_NOT_FOUND", 404)
    unread(h, "admin empty", tested)
    # Any manager of the house, or an admin of the company.
    assert review(h, tested, "admin hr")["task_id"] == tested
    data(accept(h, tested, "admin hr"))
    for who in ("admin lead", "admin hr", "tester"):
        unread(h, who, tested)
    assert ledger(h, tested) == {"visible": 38.5, "ana": 16.5}


def test_the_next_named_person_is_named(h):
    add_person(h, "tester")
    acceptors(h, "tester", "admin empty")
    task_id = handed_in(h)
    answer = data(accept(h, task_id, "tester"))
    assert (answer["posted"], answer["next"]["id"]) == (None, person_id(h, "admin empty"))
    assert ledger(h, task_id) == {}


# ---- never one's own work --------------------------------------------------------------


@pytest.mark.parametrize("who", ["visible", "ana"])
def test_nobody_on_the_task_accepts_it(h, tested, who):
    refused(accept(h, tested, who), "OWN_WORK", 403)
    refused(open_ticket(h, tested, who), "OWN_WORK", 403)
    data(accept(h, tested, "tester"))
    refused(accept(h, tested, who), "OWN_WORK", 403)
    assert ledger(h, tested) == {}


@pytest.mark.parametrize("key", ["visible", "ana"])
@pytest.mark.parametrize("account", ["lead", "hr"])
def test_nor_through_their_dashboard_account(h, tested, account, key):
    data(accept(h, tested, "tester"))
    link_account(h, account, key)
    refused(accept(h, tested, f"admin {account}"), "OWN_WORK", 403)
    refused(open_ticket(h, tested, f"admin {account}"), "OWN_WORK", 403)
    assert queue(h, f"admin {account}")["waiting"] == 0
    assert ledger(h, tested) == {}
    other = "hr" if account == "lead" else "lead"
    data(accept(h, tested, f"admin {other}"))


def test_an_acceptor_who_becomes_a_helper_can_no_longer_accept(h, tested):
    data(set_shares(h, tested, {"ana": 30, "tester": 10}))
    refused(accept(h, tested, "tester"), "OWN_WORK", 403)
    data(dash(h, "POST", f"/tasks/{tested}/skip-step", json={"reason": "Invented"}))
    data(accept(h, tested))
    assert ledger(h, tested) == {"visible": 33, "ana": 16.5, "tester": 5.5}


# ---- accepting what was seen -----------------------------------------------------------


def test_only_the_delivery_on_the_screen_is_accepted(h):
    task_id = handed_in(h)
    first = str(submissions(h, task_id)[0].id)
    refused(accept(h, task_id, submission_id=nobody()), "DELIVERY_CHANGED", 409)
    data(open_ticket(h, task_id))
    data(on_ticket(h, task_id, "close"))
    data(hand_in(h, task_id, note="Second note"))
    refused(accept(h, task_id, submission_id=first), "DELIVERY_CHANGED", 409)
    assert ledger(h, task_id) == {}
    data(accept(h, task_id))
    assert sorted(row.state for row in submissions(h, task_id)) == ["accepted", "returned"]


def test_returned_work_is_not_accepted_before_it_is_handed_in_again(h):
    task_id = handed_in(h)
    data(open_ticket(h, task_id))
    data(on_ticket(h, task_id, "close"))
    assert review(h, task_id)["can"]["accept"] is False
    assert accept(h, task_id).status_code == 409
    assert ledger(h, task_id) == {}


def test_every_ticket_must_be_closed(h):
    task_id = handed_in(h)
    data(open_ticket(h, task_id))
    data(fix(h, task_id))
    data(hand_in(h, task_id))
    assert review(h, task_id)["can"]["accept"] is False
    refused(accept(h, task_id), "TICKETS_OPEN", 409)
    data(on_ticket(h, task_id, "close"))
    assert review(h, task_id)["can"]["accept"] is True
    data(accept(h, task_id))


# ---- bonus and creativity --------------------------------------------------------------


def test_a_bonus_is_shared_by_the_same_percentages(h, tested):
    data(accept(h, tested, "tester"))
    posted = data(accept(h, tested, bonus_percent=20, bonus_reason="Invented reason", creative=True))[
        "posted"
    ]
    assert set(posted) == POSTED_KEYS
    assert (posted["total"], posted["bonus_percent"], posted["bonus_reason"], posted["creative"]) == (
        66, 20, "Invented reason", True,
    )  # fmt: skip
    assert {row["person"]["name"]: row["points"] for row in posted["payouts"]} == {
        "Fixture visible": 46.2, "Fixture ana": 19.8,
    }  # fmt: skip
    assert ledger(h, tested) == {"visible": 46.2, "ana": 19.8}
    row = award_row(h, tested)
    assert (row.bonus_percent, row.bonus_reason, row.creative) == (20, "Invented reason", True)
    assert row.posted_by_admin_id == h.admins["lead"].id and row.posted_at is not None
    assert row.agreed_points == Decimal(55)
    assert task_of(h, tested)["delivery"]["posted"] == posted


def test_a_named_step_gives_no_bonus(h, tested):
    refused(
        accept(h, tested, "tester", bonus_percent=5, bonus_reason="Invented"),
        "NOT_LAST_STEP", 422,
    )  # fmt: skip
    assert review(h, tested, "tester")["state"] == "review"


def test_the_bonus_has_limits_and_a_reason(h):
    task_id = handed_in(h)
    assert refused(
        accept(h, task_id, bonus_percent=21, bonus_reason="Invented"), "BONUS_TOO_LARGE", 422
    )["most"] == 20
    for reason in (None, "", "  "):
        refused(
            accept(h, task_id, bonus_percent=20, bonus_reason=reason), "BONUS_REASON_REQUIRED", 422
        )
    rule(h, "bonus.reason_required", False)
    rule(h, "bonus.enabled", False)
    assert review(h, task_id)["bonus"] is None
    refused(accept(h, task_id, bonus_percent=1), "BONUS_TOO_LARGE", 422)
    assert ledger(h, task_id) == {}
    data(accept(h, task_id))
    assert ledger(h, task_id) == {"visible": 55}


def test_a_house_may_ask_for_no_reason(h):
    rule(h, "bonus.reason_required", False)
    rule(h, "bonus.max_percent", 100)
    task_id = handed_in(h)
    assert data(accept(h, task_id, bonus_percent=100))["posted"]["total"] == 110


def test_required_creativity_must_be_confirmed_on_the_last_step(h, tested):
    rule(h, "creativity.mode", "required")
    data(accept(h, tested, "tester"))  # not the tester's to judge
    refused(accept(h, tested), "CREATIVITY_REQUIRED", 409)
    data(open_ticket(h, tested))  # the way out the contract names
    data(fix(h, tested))
    data(on_ticket(h, tested, "close"))
    data(hand_in(h, tested, creativity="Invented idea"))
    data(accept(h, tested, creative=True))
    assert award_row(h, tested).creative is True


# ---- posting ---------------------------------------------------------------------------


def test_everything_closes_with_the_last_acceptance(h, tested):
    data(accept(h, tested, "tester"))
    assert ledger(h, tested) == {}
    answer = data(accept(h, tested))
    assert answer["next"] is None and set(answer["posted"]) == POSTED_KEYS
    entries = rows(h, TaskPointEntry)
    assert {row.house_id for row in entries} == {h.house}
    assert {row.entry_key for row in entries} == {"award"}
    assert {row.admin_user_id for row in entries} == {h.admins["lead"].id}
    assert {row.company_id for row in entries} == {h.company_id}
    assert sum(row.amount for row in entries) == Decimal(55)
    assert [row.state for row in submissions(h, tested)] == ["accepted"]
    assert task_row(h, tested).stage == "done"
    for key in ("visible", "ana"):
        shown = task_of(h, tested, key)
        assert shown["delivery"]["state"] == "accepted" and shown["meaning"] == "done"
        assert (shown["can"]["tick_checklist"], shown["can"]["track"]) == (False, False)
    assert told(h, "house_work_accepted") == ["ana", "visible"]
    assert rows(h, AuditLog, AuditLog.entity_id == UUID(tested), AuditLog.action == "accepted")


def test_a_second_acceptance_posts_nothing(h):
    task_id = handed_in(h)
    seen = str(submissions(h, task_id)[0].id)
    data(accept(h, task_id, submission_id=seen))
    for who in ("admin lead", "admin hr"):
        response = accept(h, task_id, who, submission_id=seen)
        # Ambiguous: finished work is 404 for its acceptors, and posting twice is 409.
        assert response.status_code in {404, 409}, response.text
        assert response.json()["error"]["code"] in {"REVIEW_NOT_FOUND", "POINTS_POSTED"}
    assert ledger(h, task_id) == {"visible": 55}
    assert len(rows(h, TaskPointEntry)) == 1


@pytest.mark.parametrize("forgotten", [False, True])
def test_the_ledger_itself_refuses_a_second_posting(h, forgotten):
    """Past the route: once by ``posted_at``, and once by the unique key when that was lost."""
    from app.services import auction_points

    task_id = handed_in(h)
    data(accept(h, task_id))
    with h.factory() as db:
        award = db.get(TaskAward, award_row(h, task_id).id)
        if forgotten:
            award.posted_at = None
            db.commit()
        with pytest.raises((ApiError, IntegrityError)) as caught:
            auction_points.post(
                db, db.get(AdminUser, h.admins["lead"].id), db.get(Task, UUID(task_id)),
                db.get(AuctionHouse, h.house), award,
                bonus_percent=20, bonus_reason="Invented", creative=False,
            )  # fmt: skip
            db.flush()
        if isinstance(caught.value, ApiError):
            assert (caught.value.code, caught.value.status_code) == ("POINTS_POSTED", 409)
        db.rollback()
    assert ledger(h, task_id) == {"visible": 55}


def test_nothing_is_written_for_an_amount_of_nought(h):
    add_person(h, "ana")
    rule(h, "points.precision", "half")
    task_id = give(h, points=0.5)
    share(h, task_id, "ana", 1)  # half a cent, cut to nothing
    data(hand_in(h, task_id))
    data(accept(h, task_id))
    assert ledger(h, task_id) == {"visible": 0.5}
    assert data(portal(h, "GET", "/points", key="ana"))["balance"] == 0


def test_my_points_come_from_the_houses(h, tested):
    before = data(portal(h, "GET", "/points"))
    assert set(before) == {"balance", "pending", "houses"}
    assert (before["balance"], before["pending"]) == (0, 38.5)
    data(accept(h, tested, "tester"))
    data(accept(h, tested, bonus_percent=20, bonus_reason="Invented"))
    after = data(portal(h, "GET", "/points"))
    assert (after["balance"], after["pending"]) == (46.2, 0)
    (house,) = after["houses"]
    assert set(house) == {"house", "points", "pending"}
    assert (house["house"]["id"], house["points"], house["pending"]) == (str(h.house), 46.2, 0)
    assert data(tracker(h, "GET", "/points")) == after


def test_the_old_balance_never_counts_house_points(h, monkeypatch):
    monkeypatch.setattr(settings, "task_points_enabled", True)
    history = "/api/v1/employee-portal/task-history"

    def old():
        return data(h.client.get(history, headers=employee_headers(h)))

    before = old()
    task_id = handed_in(h)
    data(accept(h, task_id))
    assert old() == before
    with h.factory() as db:  # an entry of the old feature has no house
        db.add(
            TaskPointEntry(
                company_id=h.company_id, task_id=UUID(task_id), employee_id=h.employees["visible"].id,
                amount=Decimal(7), entry_key="old", reason="Invented", admin_user_id=h.admins["lead"].id,
            )
        )  # fmt: skip
        db.commit()
    assert old()["balance"] == 7
    assert data(portal(h, "GET", "/points"))["balance"] == 55


def test_points_of_this_month_are_counted_in_the_houses_listed(h):
    def month(actor="lead"):
        return data(dash(h, "GET", "", actor))["summary"]["points_this_month"]

    other = make_house(h, "Not for lead", manager="empty")
    data(accept(h, handed_in(h), bonus_percent=20, bonus_reason="Invented"))
    elsewhere = new(h, "Elsewhere", points=10, house=other, actor="hr")["id"]
    data(hand_in(h, elsewhere))
    data(accept(h, elsewhere, "admin hr"))
    assert (month(), month("empty"), month("hr")) == (66, 10, 76)
    long_ago = datetime.now(UTC) - timedelta(days=40)
    with h.factory() as db:
        for row in [*db.query(TaskPointEntry), *db.query(TaskAward)]:
            row.created_at = long_ago
            if isinstance(row, TaskAward):
                row.posted_at = long_ago
        db.commit()
    assert month("hr") == 0


# ---- time and screenshots --------------------------------------------------------------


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


def test_time_is_of_this_task_these_people_and_this_award(h, tested):
    award_began(h, tested, 2 * DAY)
    other = give(h, title="Other")
    tracked(h, "visible", tested, 5 * HOUR, 600, deducted=60)
    tracked(h, "visible", tested, 3 * HOUR, 300)
    tracked(h, "ana", tested, 4 * HOUR, 120)
    tracked(h, "visible", tested, 3 * DAY, 1000)  # before this award
    tracked(h, "ben", tested, 4 * HOUR, 1000)  # not on the task
    tracked(h, "visible", other, 7 * HOUR, 1000)
    time = review(h, tested, "tester")["time"]
    assert time["total_seconds"] == 960
    assert {row["person"]["id"]: row["seconds"] for row in time["people"]} == {
        person_id(h, "visible"): 840, person_id(h, "ana"): 120,
    }  # fmt: skip


def test_screenshots_are_of_this_task_these_people_and_this_award(h, tested):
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
        for one in hidden:
            path = f"/reviews/{tested}/screenshots/{one}/{size}"
            assert ask(h, "tester", "GET", path).status_code == 404


def test_screenshots_come_twenty_four_at_a_time(h, tested):
    award_began(h, tested, 2 * DAY)
    ids = [shot(h, "visible", tested, timedelta(minutes=minute)) for minute in range(1, 31)]
    first = shots(h, tested)
    assert [item["id"] for item in first["items"]] == ids[:24]
    assert first["next"]
    second = shots(h, tested, before=quote(first["next"], safe=""))
    assert [item["id"] for item in second["items"]] == ids[24:]
    assert second["next"] is None
    assert review(h, tested, "tester")["screenshots"] == 30


def test_a_house_may_hide_time_and_screenshots(h, tested):
    award_began(h, tested, 2 * DAY)
    picture = shot(h, "visible", tested, HOUR)
    rule(h, "acceptance.show_time", False)
    shown = review(h, tested, "tester")
    assert (shown["time"], shown["screenshots"]) == (None, 1)
    rule(h, "acceptance.show_screenshots", False)
    assert review(h, tested, "tester")["screenshots"] is None
    for path in ("", f"/{picture}/thumbnail", f"/{picture}/file"):
        response = ask(h, "tester", "GET", f"/reviews/{tested}/screenshots{path}")
        assert response.status_code == 404, path


def test_the_pictures_close_with_the_turn(h, tested):
    picture = shot(h, "visible", tested, timedelta(0))
    path = f"/reviews/{tested}/screenshots/{picture}/file"
    assert ask(h, "tester", "GET", path).status_code == 200
    data(accept(h, tested, "tester"))
    refused(ask(h, "tester", "GET", path), "REVIEW_NOT_FOUND", 404)
    assert ask(h, "admin lead", "GET", path).status_code == 200


# ---- files -----------------------------------------------------------------------------


def test_an_acceptor_opens_the_files_of_this_task_only(h, tested):
    upload = {"file": ("brief.txt", b"invented brief", "text/plain")}
    data(dash(h, "POST", f"/tasks/{tested}/attachments", files=upload))
    other = give(h, title="Other")
    foreign = data(dash(h, "POST", f"/tasks/{other}/attachments", files=upload))["attachments"][0]
    shown = review(h, tested, "tester")
    (brief,) = shown["attachments"]
    assert set(brief) == {"id", "file_name", "content_type", "size_bytes"}
    path = f"/reviews/{tested}"
    assert ask(h, "tester", "GET", f"{path}/files/{brief['id']}").content == b"invented brief"
    assert ask(h, "tester", "GET", f"{path}/files/{foreign['id']}").status_code == 404
    (sent,) = shown["submissions"]
    file = f"{path}/submissions/{sent['id']}/files/{sent['files'][0]['id']}"
    assert ask(h, "tester", "GET", file).content == b"invented plan"
    assert data(tracker(h, "GET", "/reviews", "tester"))["waiting"] == 1
    # The task itself stays closed to them.
    refused(portal(h, "GET", f"/tasks/{tested}", key="tester"), "TASK_NOT_FOUND", 404)


# ---- notices and places ----------------------------------------------------------------


def test_a_review_opens_from_a_notice_while_it_is_their_turn(h, tested):
    def place(key):
        return data(portal(h, "GET", f"/place/{tested}", key=key))["view"]

    assert [place(key) for key in ("tester", "visible", "ana", "ben")] == [
        "review", "work", "work", None,
    ]  # fmt: skip
    data(accept(h, tested, "tester"))
    assert place("tester") is None


def test_who_hears_that_work_was_accepted(h, tested):
    add_manager(h, "hr")
    rule(h, "notifications.accepted", ["holder", "managers"])
    data(accept(h, tested, "tester"))
    assert told(h, "house_work_accepted") == []  # only the last acceptance is one
    data(accept(h, tested, bonus_percent=20, bonus_reason="Invented"))
    assert told(h, "house_work_accepted") == ["admin hr", "visible"]
    assert "46.2" in said(h, "house_work_accepted", "visible")[0]


def test_a_delivery_belongs_to_its_company(h, tested):
    assert {row.company_id for row in rows(h, TaskSubmission)} == {h.company_id}
    unread(h, "admin foreign", tested)
    assert queue(h, "admin foreign") == {"waiting": 0, "points_pending": 0, "items": []}
