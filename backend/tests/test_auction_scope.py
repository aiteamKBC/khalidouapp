"""Spec 023 section 2: who reaches which house and which house task. Everyone else gets 404."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select

from auction_world import (
    accept,
    add_person,
    answer_share,
    ask,
    give,
    hand_in,
    handed_in,
    in_force,
    link_account,
    offer,
    on_ticket,
    open_ticket,
    present_step,
    queue,
    set_shares,
    share,
    submissions,
    task_of,
    ticket_row,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    AGENT,
    dash,
    h,
    join_team,
    make_house,
    new,
    payload,
    portal,
    refused,
    send_task,
)
from test_assessment_survey import device_headers
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAwardShare,
    TaskPointEntry,
    TeamMember,
)
from app.services.auction_scope import (
    helps_with,
    holds_task,
    house_members,
    is_house_admin,
    managed_house,
    member_house,
    works_on,
)


def names(h, condition):
    with h.factory() as db:
        return set(db.scalars(select(AuctionHouse.name_en).where(condition)))


def managed(h, key):
    with h.factory() as db:
        condition = managed_house(db.get(AdminUser, h.admins[key].id))
        return set(db.scalars(select(AuctionHouse.name_en).where(condition)))


def leave_team(h, key="visible"):
    with h.factory() as db:
        db.scalar(
            select(TeamMember).where(TeamMember.employee_id == h.employees[key].id)
        ).status = "inactive"
        db.commit()


def test_admins_reach_every_house_and_managers_only_theirs(h):
    make_house(h, "Not for lead", manager="empty")
    make_house(h, "Foreign", everyone=True, manager="foreign", company=h.other_company_id)
    assert managed(h, "owner") == {"Fixture house", "Not for lead"}
    assert managed(h, "hr") == {"Fixture house", "Not for lead"}
    assert managed(h, "lead") == {"Fixture house"}
    assert managed(h, "empty") == {"Not for lead"}
    assert managed(h, "foreign") == {"Foreign"}


def test_employees_take_part_through_a_team_or_an_open_house(h):
    make_house(h, "Everyone", everyone=True)
    make_house(h, "Foreign", everyone=True, manager="foreign", company=h.other_company_id)
    assert names(h, member_house(h.employees["visible"])) == {"Fixture house", "Everyone"}
    assert names(h, member_house(h.employees["hidden"])) == {"Everyone"}
    leave_team(h)
    assert names(h, member_house(h.employees["visible"])) == {"Everyone"}


def test_house_members_are_active_people_of_its_teams(h):
    with h.factory() as db:
        house = db.get(AuctionHouse, h.house)
        inside = select(Employee.id).where(house_members(house))
        assert set(db.scalars(inside)) == {h.employees["visible"].id}
        db.get(Employee, h.employees["visible"].id).status = "archived"
        db.flush()
        assert set(db.scalars(inside)) == set()


@pytest.mark.parametrize("actor", ["empty", "foreign"])
def test_another_manager_gets_404_everywhere(h, actor):
    task = new(h, checklist=["One"])
    needed = new(h, "Needed")
    item = task["checklist_items"][0]["id"]
    one = f"/tasks/{task['id']}"
    person = {"employee_id": str(h.employees["visible"].id), "points": 5}
    for method, path, body in (
        ("GET", one, None),
        ("PATCH", one, {"title": "Taken"}),
        ("POST", f"{one}/assign", person),
        ("POST", f"{one}/archive", {"reason": "Taken"}),
        ("POST", f"{one}/checklist", {"title": "Taken"}),
        ("PATCH", f"{one}/checklist/{item}", {"completed": True}),
        ("DELETE", f"{one}/checklist/{item}", None),
        ("POST", f"{one}/comments", {"body": "Taken"}),
        ("POST", f"{one}/block", {"reason": "Taken"}),
        ("POST", f"{one}/unblock", {}),
        ("POST", f"{one}/dependencies", {"depends_on_task_id": needed["id"]}),
        ("DELETE", f"{one}/dependencies/{uuid4()}", None),
        ("GET", f"{one}/attachments/{uuid4()}/file", None),
    ):
        refused(dash(h, method, path, actor, json=body), 404, "TASK_NOT_FOUND")
    upload = {"file": ("note.txt", b"invented", "text/plain")}
    refused(dash(h, "POST", f"{one}/attachments", actor, files=upload), 404, "TASK_NOT_FOUND")
    for method, path, body in (
        ("GET", f"/{h.house}/board", None),
        ("GET", f"/{h.house}/columns/c2", None),
        ("GET", f"/{h.house}/form", None),
    ):
        refused(dash(h, method, path, actor, json=body), 404, "HOUSE_NOT_FOUND")
    refused(send_task(h, payload(h), actor=actor), 404, "HOUSE_NOT_FOUND")
    unchanged = data(dash(h, "GET", one))
    assert (unchanged["title"], unchanged["comments"]) == ("Invented task", [])


def test_a_teammate_reaches_nothing_of_the_holders_work(h):
    join_team(h)
    task = new(h, checklist=["One"])
    one = f"/tasks/{task['id']}"
    item = task["checklist_items"][0]["id"]
    for method, path, body in (
        ("GET", one, None),
        ("POST", f"{one}/move", {"column_id": "c3"}),
        ("POST", f"{one}/checklist", {"title": "Taken"}),
        ("PATCH", f"{one}/checklist/{item}", {"completed": True}),
        ("DELETE", f"{one}/checklist/{item}", None),
        ("POST", f"{one}/comments", {"body": "Taken"}),
        ("POST", f"{one}/block", {"reason": "Taken"}),
        ("POST", f"{one}/unblock", {}),
    ):
        refused(portal(h, method, path, key="hidden", json=body), 404, "TASK_NOT_FOUND")
        refused(
            h.client.request(method, AGENT + path, headers=device_headers(h, "hidden"), json=body),
            404,
            "TASK_NOT_FOUND",
        )
    work = data(portal(h, "GET", "/work", key="hidden"))
    assert work["cards"] == [] and len(work["houses"]) == 1


def test_leaving_the_team_keeps_the_work_already_held(h):
    task = new(h)
    leave_team(h)
    assert data(portal(h, "GET", f"/tasks/{task['id']}"))["id"] == task["id"]
    work = data(portal(h, "GET", f"/work?house_id={h.house}"))
    assert [card["id"] for card in work["cards"]] == [task["id"]]
    # But no new work comes from that house.
    refused(send_task(h, payload(h)), 422, "NOT_IN_HOUSE")


def test_a_house_without_a_part_in_it_is_not_found(h):
    refused(portal(h, "GET", f"/work?house_id={h.house}", key="hidden"), 404, "HOUSE_NOT_FOUND")
    refused(portal(h, "GET", f"/work?house_id={uuid4()}"), 404, "HOUSE_NOT_FOUND")


def test_a_form_does_not_open_with_a_task_of_another_house(h):
    other = make_house(h, "Second house")
    task = new(h, house=other)
    refused(dash(h, "GET", f"/{h.house}/form?task_id={task['id']}"), 404, "TASK_NOT_FOUND")


def test_an_old_project_task_is_never_house_work(h):
    """``holds_task`` needs a house, so a project task cannot be opened through these routes."""
    task_id = UUID(new(h)["id"])
    with h.factory() as db:
        held = select(Task.id).where(holds_task(h.employees["visible"]))
        assert list(db.scalars(held)) == [task_id]
        statement = str(held)
    assert "tasks.house_id IS NOT NULL" in statement


def test_lists_do_not_ask_the_database_once_per_card(h):
    def count(call):
        seen = []

        def note(*_args):
            seen.append(1)

        event.listen(h.engine, "before_cursor_execute", note)
        try:
            data(call())
        finally:
            event.remove(h.engine, "before_cursor_execute", note)
        return len(seen)

    def board():
        return dash(h, "GET", f"/{h.house}/board")

    def work():
        return portal(h, "GET", "/work")

    def column():
        return dash(h, "GET", f"/{h.house}/columns/c2")

    def own_column():
        return portal(h, "GET", f"/houses/{h.house}/columns/c2")

    first = new(h, "Task 0", checklist=["One"])
    new(h, "Task 1", checklist=["One"], depends_on=[first["id"]])
    before = count(board), count(work), count(column), count(own_column)
    for number in range(2, 8):
        new(h, f"Task {number}", checklist=["One"], depends_on=[first["id"]])
    assert (count(board), count(work), count(column), count(own_column)) == before


def test_the_fixture_manager_is_not_a_company_admin(h):
    """The tests above mean little if "lead" could see every house anyway."""
    with h.factory() as db:
        assert is_house_admin(db.get(AdminUser, h.admins["lead"].id)) is False
        assert is_house_admin(db.get(AdminUser, h.admins["hr"].id)) is True


# ---- helpers, delivery and reviews (M3) ------------------------------------------------


def test_helping_is_one_definition(h):
    for key in ("ana", "ben"):
        add_person(h, key)
    held, other = give(h), give(h, title="Other")
    share(h, held, "ana", 30)
    data(offer(h, other, "ana", 30))  # not answered

    def found(condition):
        with h.factory() as db:
            return {str(one) for one in db.scalars(select(Task.id).where(condition))}

    ana, holder = h.employees["ana"], h.employees["visible"]
    assert (found(helps_with(ana)), found(holds_task(ana)), found(works_on(ana))) == (
        {held}, set(), {held},
    )  # fmt: skip
    assert (found(helps_with(holder)), found(works_on(holder))) == (set(), {held, other})
    assert found(works_on(h.employees["ben"])) == set()
    # Archived work is nobody's to help with.
    data(dash(h, "POST", f"/tasks/{held}/archive", json={"reason": "Invented"}))
    assert found(works_on(ana)) == set()


def test_a_helper_who_leaves_the_team_keeps_helping(h):
    # Ambiguous: written for the holder in M1; a share already accepted is read the same way.
    add_person(h, "ana")
    task_id = give(h)
    share(h, task_id, "ana", 30)
    leave_team(h, "ana")
    assert task_of(h, task_id, "ana")["mine"]["points"] == 16.5


def test_a_helper_who_left_the_house_accepts_no_more_of_it(h):
    add_person(h, "ana")
    first, second = give(h), give(h, title="Second")
    data(offer(h, first, "ana", 30))
    share(h, second, "ana", 30)
    data(offer(h, second, "ana", 0))
    leave_team(h, "ana")
    refused(answer_share(h, first, "ana"), 409, "NOT_IN_HOUSE")
    assert (in_force(h, first), in_force(h, second)) == ({}, {"ana": 30})
    # Ambiguous: only taking part more needs membership, so they may still agree to leave.
    data(answer_share(h, second, "ana"))
    assert in_force(h, second) == {}


@pytest.mark.parametrize("actor", ["empty", "foreign"])
def test_another_house_or_company_reaches_no_part_of_the_delivery(h, actor):
    """Account "empty" runs another house of this company; "foreign" is an admin of another one."""
    company = h.other_company_id if actor == "foreign" else None
    make_house(h, "Another house", everyone=True, manager=actor, company=company)
    add_person(h, "ana")
    task_id = give(h)
    share(h, task_id, "ana", 30)
    sent = data(hand_in(h, task_id, files=[("plan.txt", b"invented", "text/plain")]))["delivery"]
    submission = sent["submissions"][0]
    data(open_ticket(h, task_id))
    with h.factory() as db:
        share_id = db.scalar(select(TaskAwardShare.id))
    file = f"submissions/{submission['id']}/files/{submission['files'][0]['id']}"
    for method, path, body in (
        ("PUT", "shares", {"shares": [], "reason": "Taken"}),
        ("POST", f"shares/{share_id}/decide", {"approve": True}),
        ("POST", "skip-step", {"step_id": present_step(h, task_id), "reason": "Taken"}),
        ("POST", "bids/read", None),
        ("GET", file, None),
    ):
        response = dash(h, method, f"/tasks/{task_id}/{path}", actor, json=body)
        refused(response, 404, "TASK_NOT_FOUND")
    who = f"admin {actor}"
    for response in (
        ask(h, who, "GET", f"/reviews/{task_id}"),
        ask(h, who, "GET", f"/reviews/{task_id}/{file}"),
        ask(h, who, "GET", f"/reviews/{task_id}/screenshots"),
        accept(h, task_id, who),
        open_ticket(h, task_id, who),
        on_ticket(h, task_id, "close", who),
    ):
        refused(response, 404, "REVIEW_NOT_FOUND")
    assert queue(h, who)["items"] == []
    assert in_force(h, task_id) == {"ana": 30}
    assert ticket_row(h, task_id).state == "open"
    assert len(submissions(h, task_id)) == 1


def test_an_employee_of_another_company_or_house_reaches_nothing(h):
    add_person(h, "ana")
    task_id = give(h)
    data(offer(h, task_id, "ana", 30))
    for key in ("foreign", "hidden"):
        own = {"offers": [{"employee_id": str(h.employees[key].id), "percent": 5}]}
        for method, path, body in (
            ("GET", f"/shares/{task_id}", None),
            ("POST", f"/shares/{task_id}/plan", {"version": "0" * 64, "points": 40, "crew": None}),
            ("POST", f"/shares/{task_id}/offers", own),
            ("DELETE", f"/shares/{task_id}/offers/{h.employees['ana'].id}", None),
        ):
            assert portal(h, method, path, key=key, json=body).status_code == 404, (key, path)
        refused(hand_in(h, task_id, key), 404, "TASK_NOT_FOUND")
        assert data(portal(h, "GET", "/offers", key=key)) == {"waiting": 0, "items": []}
        assert data(portal(h, "GET", "/points", key=key))["balance"] == 0
        assert data(portal(h, "GET", f"/place/{task_id}", key=key)) == {"view": None}
    assert in_force(h, task_id) == {}


def test_a_helper_comes_from_the_house_of_the_task(h):
    """Someone in an open house of the company is still a stranger to this one."""
    make_house(h, "Everyone", everyone=True)
    task_id = give(h)
    refused(offer(h, task_id, "hidden", 10), 422, "NOT_IN_HOUSE")
    refused(set_shares(h, task_id, {"hidden": 10}), 422, "NOT_IN_HOUSE")


def test_points_stay_with_the_house_that_gave_them(h):
    other = make_house(h, "Second house")
    for house, points in ((h.house, 55), (other, 20)):
        task_id = new(h, house=house, points=points)["id"]
        data(hand_in(h, task_id))
        data(accept(h, task_id))
    with h.factory() as db:
        kept = {row.house_id: float(row.amount) for row in db.scalars(select(TaskPointEntry))}
    assert kept == {h.house: 55, other: 20}
    mine = data(portal(h, "GET", "/points"))
    assert mine["balance"] == 75
    assert {row["house"]["id"]: row["points"] for row in mine["houses"]} == {
        str(h.house): 55, str(other): 20,
    }  # fmt: skip


def test_being_linked_to_an_employee_of_the_house_opens_no_review(h):
    """An account without a house gains nothing from the person behind it."""
    link_account(h, "empty", "visible")
    task_id = handed_in(h)
    assert dash(h, "GET", f"/tasks/{task_id}", "empty").status_code == 404
    # Ambiguous: they are on the task and also nobody here, so 403 and 404 are both true.
    assert accept(h, task_id, "admin empty").status_code in {403, 404}


def test_the_new_lists_do_not_ask_the_database_once_per_task(h):
    add_person(h, "ana")

    def count(call):
        seen = []

        def note(*_args):
            seen.append(1)

        event.listen(h.engine, "before_cursor_execute", note)
        try:
            data(call())
        finally:
            event.remove(h.engine, "before_cursor_execute", note)
        return len(seen)

    def add(number):
        task_id = give(h, title=f"Task {number}")
        share(h, task_id, "ana", 30)
        data(hand_in(h, task_id))

    calls = [
        lambda: dash(h, "GET", "/reviews"),
        lambda: portal(h, "GET", "/offers", key="ana"),
        lambda: portal(h, "GET", "/work", key="ana"),
        lambda: portal(h, "GET", "/points"),
        lambda: dash(h, "GET", f"/{h.house}/board"),
    ]
    for number in (1, 2):
        add(number)
    before = [count(call) for call in calls]
    for number in range(3, 7):
        add(number)
    assert [count(call) for call in calls] == before


def test_a_ticket_is_answered_only_by_the_holder_of_its_own_task(h):
    add_person(h, "ben")
    task_id = handed_in(h)
    data(open_ticket(h, task_id))
    theirs = new(h, "Theirs", employee="ben")["id"]
    path = f"/tasks/{theirs}/tickets/{ticket_row(h, task_id).id}/reply"
    assert portal(h, "POST", path, key="ben", json={"action": "fixed"}).status_code == 404
    assert ticket_row(h, task_id).state == "open"
