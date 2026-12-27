"""Spec 023 section 2: who reaches which house and which house task. Everyone else gets 404."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select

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
from app.models import AdminUser, AuctionHouse, Employee, Task, TeamMember
from app.services.auction_scope import (
    holds_task,
    house_members,
    is_house_admin,
    managed_house,
    member_house,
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

    first = new(h, "Task 0", checklist=["One"])
    new(h, "Task 1", checklist=["One"], depends_on=[first["id"]])
    before = count(board), count(work)
    for number in range(2, 8):
        new(h, f"Task {number}", checklist=["One"], depends_on=[first["id"]])
    assert (count(board), count(work)) == before


def test_the_fixture_manager_is_not_a_company_admin(h):
    """The tests above mean little if "lead" could see every house anyway."""
    with h.factory() as db:
        assert is_house_admin(db.get(AdminUser, h.admins["lead"].id)) is False
        assert is_house_admin(db.get(AdminUser, h.admins["hr"].id)) is True
