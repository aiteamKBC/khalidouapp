"""Spec 023, M1: houses, their teams and managers, crests and the directory.

Invented people only. Expected values are written by hand from contract-m1.md.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import event, select

from auction_world import employee_of, link_account, set_status
from test_assessment_survey import device_headers, employee_headers
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.domain.auction_houses.arms import COLORS, SHAPES, assign_arms
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseTeam,
    AuditLog,
    Employee,
    Task,
    Team,
    TeamArms,
    TeamMember,
)

API = "/api/v1/auction-houses"
NAME = {"en": "Design house", "ar": "دار التصميم"}
NO_WORK = {"auction": 0, "held": 0, "working": 0, "submitted": 0, "review": 0, "done": 0}


@pytest.fixture()
def h(hci_api, monkeypatch):  # noqa: F811 - the shared HCI fixture
    monkeypatch.setattr(settings, "auction_houses_enabled", True)
    with hci_api.factory() as db:
        hci_api.team_id = str(
            db.scalar(select(Team.id).where(Team.company_id == hci_api.company_id))
        )
    return hci_api


def call(h, method, path="", actor="owner", **kwargs):
    return h.client.request(method, API + path, headers=h.headers[actor], **kwargs)


def refused(response, status, code):
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code
    return response.json()["error"]


def house(h, *, name=None, managers=("lead",), **body):
    """``managers`` name dashboard accounts; the request names the employees behind them."""
    body = {
        "name": name or NAME,
        "manager_ids": [employee_of(h, key) for key in managers],
        **({} if body.get("everyone") else {"team_ids": [h.team_id]}),
        **body,
    }
    return data(call(h, "POST", json=body), 201)


def add_team(h, name, *, company_id=None, status="active", created_at=None):
    with h.factory() as db:
        team = Team(company_id=company_id or h.company_id, name=name, status=status)
        if created_at:
            team.created_at = created_at
        db.add(team)
        db.commit()
        return str(team.id)


# ---- flag and access -------------------------------------------------------------------


def test_flag_off_hides_every_route_except_status(h, monkeypatch):
    house_id = house(h)["id"]
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    off = data(call(h, "GET", "/status"))
    assert off == {
        "enabled": False, "is_admin": True, "house_count": 0, "review_count": 0, "request_count": 0,
        "reviews": False,
        "strikes": False, "account_id": str(h.admins["owner"].id),
    }  # fmt: skip
    for method, path in (
        ("GET", ""),
        ("POST", ""),
        ("GET", "/directory"),
        ("GET", "/accounts"),
        ("PUT", f"/accounts/{h.admins['lead'].id}/employee"),
        ("DELETE", f"/accounts/{h.admins['lead'].id}/employee"),
        ("GET", "/notices"),
        ("GET", "/requests"),
        ("POST", "/notices/seen"),
        ("PUT", f"/teams/{h.team_id}/arms"),
        ("GET", "/settings/catalogue"),
        ("GET", "/settings?level=company"),
        ("PUT", "/settings"),
        ("GET", "/settings/history?level=company"),
        ("PATCH", f"/{house_id}"),
    ):
        refused(call(h, method, path, json={}), 404, "NOT_FOUND")
        # Without a token too: the feature does not exist.
        assert h.client.request(method, API + path, json={}).status_code == 404, path


def test_status_counts_only_the_houses_the_account_runs(h):
    house(h)
    house(h, managers=("hr",))
    assert data(call(h, "GET", "/status")) == {
        "enabled": True, "is_admin": True, "house_count": 2, "review_count": 0, "request_count": 0,
        "reviews": True,
        "strikes": True, "account_id": str(h.admins["owner"].id),
    }  # fmt: skip
    assert data(call(h, "GET", "/status", "lead")) == {
        "enabled": True, "is_admin": False, "house_count": 1, "review_count": 0, "request_count": 0,
        "reviews": True,
        "strikes": True, "account_id": str(h.admins["lead"].id),
    }  # fmt: skip
    assert data(call(h, "GET", "/status", "foreign"))["house_count"] == 0


def test_employee_and_device_tokens_are_refused(h):
    """Only an employee who manages a house from the portal gets in with that sign-in
    (test_auction_portal_managers.py)."""
    for path in ("", "/status", "/directory", "/settings?level=company"):
        assert h.client.get(API + path, headers=device_headers(h)).status_code == 401, path
        answer = h.client.get(API + path, headers=employee_headers(h))
        refused(answer, 403, "NOT_A_HOUSE_MANAGER")


def test_a_manager_sees_only_their_houses_and_cannot_change_them(h):
    mine, other = house(h), house(h, managers=("hr",))
    listed = data(call(h, "GET", actor="lead"))["houses"]
    assert [row["id"] for row in listed] == [mine["id"]]
    assert listed[0]["can_manage"] is True
    assert data(call(h, "GET", actor="empty"))["houses"] == []

    body = {"name": {"en": "Renamed"}}
    refused(call(h, "PATCH", f"/{mine['id']}", "lead", json=body), 403, "ADMINS_ONLY")
    # Another house answers 404, so its existence is not given away.
    refused(call(h, "PATCH", f"/{other['id']}", "lead", json=body), 404, "HOUSE_NOT_FOUND")
    create = {"name": NAME, "everyone": True, "manager_ids": [employee_of(h, "lead")]}
    refused(call(h, "POST", actor="lead", json=create), 403, "ADMINS_ONLY")


def test_another_company_gets_404_and_an_empty_list(h):
    link_account(h, "foreign", "foreign")  # they share an email, so signing in has linked them
    house_id = house(h)["id"]
    assert data(call(h, "GET", actor="foreign"))["houses"] == []
    body = {"status": "archived"}
    refused(call(h, "PATCH", f"/{house_id}", "foreign", json=body), 404, "HOUSE_NOT_FOUND")
    crest = {"color": "blue", "shape": "bend"}
    refused(
        call(h, "PUT", f"/teams/{h.team_id}/arms", "foreign", json=crest), 404, "TEAM_NOT_FOUND"
    )


# ---- creating and changing -------------------------------------------------------------


def test_create_answers_the_full_card(h):
    card = house(h, managers=("lead", "hr", "lead"))
    """The managers are the employees' own dashboard accounts, now linked to them."""
    team_id, lead, hr = h.team_id, str(h.admins["lead"].id), str(h.admins["hr"].id)
    assert card == {
        "id": card["id"],
        "name": NAME,
        "everyone": False,
        "teams": [
            {
                "id": team_id,
                "name": "Fixture team",
                "arms": {"color": "violet", "shape": "chevron"},
                "member_count": 1,
            }
        ],
        "status": "active",
        "managers": [
            {"id": hr, "kind": "admin", "name": "Fixture hr",
             "avatar_url": None, "team_id": None, "arms": None,
             "employee_id": employee_of(h, "hr"), "has_account": True},
            {"id": lead, "kind": "admin", "name": "Fixture lead",
             "avatar_url": None, "team_id": None, "arms": None,
             "employee_id": employee_of(h, "lead"), "has_account": True},
        ],
        "can_manage": True,
        "counts": NO_WORK,
        "open_auctions": 0,
        "waiting_decisions": 0,
        "next_close": None,
        "closing_soon_hours": 6,
    }
    with h.factory() as db:
        log = db.scalar(select(AuditLog).where(AuditLog.entity_type == "auction_house"))
        assert (log.action, str(log.entity_id), log.entity_name) == (
            "created", card["id"], "Design house",
        )


def test_a_house_open_to_everyone_stores_no_teams(h):
    card = house(h, everyone=True, team_ids=[h.team_id], name={"ar": "الدار العامة"})
    assert card["everyone"] is True and card["teams"] == []
    assert card["name"] == {"en": "", "ar": "الدار العامة"}
    with h.factory() as db:
        assert db.scalars(select(AuctionHouseTeam)).all() == []

    path = f"/{card['id']}"
    refused(
        call(h, "PATCH", path, json={"team_ids": [h.team_id]}), 422, "HOUSE_OPEN_TO_EVERYONE"
    )
    refused(call(h, "PATCH", path, json={"everyone": False}), 422, "HOUSE_NEEDS_TEAM")
    closed = data(call(h, "PATCH", path, json={"everyone": False, "team_ids": [h.team_id]}))
    assert [team["id"] for team in closed["teams"]] == [h.team_id]


@pytest.mark.parametrize(
    "change",
    [
        {"name": {"en": " ", "ar": ""}},
        {"manager_ids": []},
        {"team_ids": []},
        {"colour": "red"},
    ],
)
def test_create_refuses_an_incomplete_house(h, change):
    body = {"name": NAME, "team_ids": [h.team_id], "manager_ids": [employee_of(h, "lead")]}
    assert call(h, "POST", json={**body, **change}).status_code == 422


def test_teams_and_managers_must_be_active_and_of_the_company(h):
    set_status(h, "hidden")
    deleted = add_team(h, "Old team", status="deleted")
    elsewhere = add_team(h, "Elsewhere", company_id=h.other_company_id)
    body = {"name": NAME, "team_ids": [h.team_id], "manager_ids": [employee_of(h, "lead")]}
    for team_id in (deleted, elsewhere, str(uuid4())):
        refused(call(h, "POST", json={**body, "team_ids": [team_id]}), 422, "INVALID_TEAM")
    # Managers are named by their employee record: the id of an account is nobody.
    away, foreign = h.employees["hidden"].id, h.employees["foreign"].id
    for manager_id in (away, foreign, h.admins["lead"].id, uuid4()):
        refused(
            call(h, "POST", json={**body, "manager_ids": [str(manager_id)]}),
            422, "INVALID_MANAGER",
        )
    with h.factory() as db:
        assert db.scalars(select(AuctionHouse)).all() == []


def test_update_replaces_lists_and_keeps_what_was_not_sent(h):
    card = house(h)
    second = add_team(h, "Another team")
    path = f"/{card['id']}"
    changed = data(
        call(h, "PATCH", path, json={
            "team_ids": [h.team_id, second],
            "manager_ids": [employee_of(h, "lead"), employee_of(h, "hr")],
        })
    )
    assert [team["name"] for team in changed["teams"]] == ["Another team", "Fixture team"]
    assert len(changed["managers"]) == 2 and changed["name"] == NAME

    changed = data(call(h, "PATCH", path, json={"manager_ids": [employee_of(h, "hr")]}))
    assert [person["name"] for person in changed["managers"]] == ["Fixture hr"]
    assert len(changed["teams"]) == 2
    assert data(call(h, "GET", actor="lead"))["houses"] == []

    # The last manager and the last team cannot be taken away.
    assert call(h, "PATCH", path, json={"manager_ids": []}).status_code == 422
    refused(call(h, "PATCH", path, json={"team_ids": []}), 422, "HOUSE_NEEDS_TEAM")

    assert data(call(h, "PATCH", path, json={"status": "archived"}))["status"] == "archived"
    assert data(call(h, "GET"))["houses"] == []
    archived = data(call(h, "GET", "?status=archived"))["houses"]
    assert [row["id"] for row in archived] == [card["id"]]


# ---- the list --------------------------------------------------------------------------


def test_counts_group_by_meaning_and_leave_out_archived_tasks(h):
    first, second = house(h), house(h)
    with h.factory() as db:
        ids = {str(row.id): row.id for row in db.scalars(select(AuctionHouse))}
        for index, (house_id, stage, status) in enumerate([
            (first["id"], "held", "active"),
            (first["id"], "held", "active"),
            (first["id"], "done", "active"),
            (first["id"], "working", "archived"),
            (second["id"], "review", "active"),
        ]):
            db.add(
                Task(
                    company_id=h.company_id, house_id=ids[house_id], name=f"Task {index}",
                    stage=stage, status=status,
                )
            )
        db.commit()
    listed = data(call(h, "GET"))
    assert listed["summary"] == {"open_auctions": 0, "closing_soon": 0, "points_this_month": 0}
    counts = {row["id"]: row["counts"] for row in listed["houses"]}
    assert counts[first["id"]] == {**NO_WORK, "held": 2, "done": 1}
    assert counts[second["id"]] == {**NO_WORK, "review": 1}


def test_list_uses_the_same_number_of_queries_for_one_house_and_many(h):
    def queries():
        seen = []

        def note(*args):
            seen.append(args[2])

        event.listen(h.engine, "before_cursor_execute", note)
        try:
            data(call(h, "GET"))
        finally:
            event.remove(h.engine, "before_cursor_execute", note)
        return len(seen)

    house(h)
    one = queries()
    for index in range(12):
        house(h, team_ids=[h.team_id, add_team(h, f"Team {index}")], managers=("lead", "hr"))
    assert queries() == one


# ---- crests ----------------------------------------------------------------------------


def test_defaults_differ_for_eighty_teams_and_then_repeat():
    crests = assign_arms(range(81), {})
    assert len({crests[index] for index in range(80)}) == len(COLORS) * len(SHAPES) == 80
    assert crests[80][0] in COLORS and crests[80][1] in SHAPES


def test_a_default_steps_aside_for_a_chosen_crest():
    crests = assign_arms(["old", "new"], {"new": ("violet", "chevron")})
    assert crests["new"] == ("violet", "chevron") != crests["old"]


def crests_shown(h):
    return {
        team["id"]: (team["arms"]["color"], team["arms"]["shape"])
        for team in data(call(h, "GET", "/directory"))["teams"]
    }


def test_a_crest_shown_by_another_team_is_refused_saved_or_default(h):
    second = add_team(h, "Second team")
    # The second oldest team shows this pair by default; nothing is saved yet.
    assert crests_shown(h)[second] == ("magenta", "bend")
    body = {"color": "magenta", "shape": "bend"}
    error = refused(call(h, "PUT", f"/teams/{h.team_id}/arms", json=body), 409, "CREST_TAKEN")
    assert error["details"] == {"team_name": "Second team"}
    assert "Second team" in error["message"]
    # Keeping one's own crest is allowed, and then it is taken as a saved one.
    saved = data(call(h, "PUT", f"/teams/{second}/arms", json=body))
    assert saved == {"id": second, "name": "Second team", "arms": body, "member_count": 0}
    refused(call(h, "PUT", f"/teams/{h.team_id}/arms", json=body), 409, "CREST_TAKEN")


def test_changing_one_crest_never_changes_another(h):
    start = datetime.now(UTC) + timedelta(minutes=1)
    teams = [add_team(h, f"Team {i:02}", created_at=start + timedelta(minutes=i)) for i in range(6)]
    # Saved before the older teams' turn, so their defaults had to step aside.
    with h.factory() as db:
        ids = {str(team.id): team.id for team in db.scalars(select(Team))}
        db.add(
            TeamArms(
                company_id=h.company_id, team_id=ids[teams[5]], color="violet", shape="chevron"
            )
        )
        db.commit()
    before = crests_shown(h)
    # Frees violet chevron, which the oldest team's default would otherwise take back.
    data(call(h, "PUT", f"/teams/{teams[5]}/arms", json={"color": "graphite", "shape": "roundel"}))
    after = crests_shown(h)
    assert after[teams[5]] == ("graphite", "roundel")
    assert {k: v for k, v in after.items() if k != teams[5]} == {
        k: v for k, v in before.items() if k != teams[5]
    }
    assert len(set(after.values())) == len(after)


def test_crest_rules(h):
    path = f"/teams/{h.team_id}/arms"
    body = {"color": "blue", "shape": "cross"}
    refused(call(h, "PUT", path, "lead", json=body), 403, "ADMINS_ONLY")
    refused(call(h, "PUT", path, json={**body, "color": "pink"}), 422, "INVALID_CREST")
    refused(call(h, "PUT", f"/teams/{uuid4()}/arms", json=body), 404, "TEAM_NOT_FOUND")


# ---- directory -------------------------------------------------------------------------


def test_directory_gives_a_manager_only_their_houses(h):
    outside = add_team(h, "Outside team")
    everyone = data(call(h, "GET", "/directory"))
    assert {team["id"] for team in everyone["teams"]} == {h.team_id, outside}
    assert {row["name"] for row in everyone["employees"]} == {"Fixture visible", "Fixture hidden"}
    assert {row["name"] for row in everyone["admins"]} == {
        "Fixture owner", "Fixture hr", "Fixture lead", "Fixture empty",
    }

    assert data(call(h, "GET", "/directory", "lead")) == {
        "teams": [], "admins": [], "employees": [], "leaders": [],
    }
    house(h)
    mine = data(call(h, "GET", "/directory", "lead"))
    assert [team["id"] for team in mine["teams"]] == [h.team_id]
    assert [row["name"] for row in mine["admins"]] == ["Fixture lead"]
    assert mine["employees"] == [
        {
            "id": str(h.employees["visible"].id),
            "kind": "employee",
            "name": "Fixture visible",
            "avatar_url": None,
            "team_id": h.team_id,
            "arms": {"color": "violet", "shape": "chevron"},
            "job_title": "Engineer",
            "has_account": False,
        }
    ]
    # Set in Khaliduo, whether or not they are in the team themselves.
    assert mine["leaders"] == [{"team_id": h.team_id, "employee_id": employee_of(h, "lead")}]
    # Everyone takes part in an open house, so its manager may choose anyone.
    house(h, everyone=True)
    assert {row["name"] for row in data(call(h, "GET", "/directory", "lead"))["employees"]} == {
        "Fixture visible", "Fixture hidden", "Fixture lead",
    }  # fmt: skip


def test_an_account_linked_to_an_employee_uses_their_picture_and_team(h):
    with h.factory() as db:
        person = db.get(Employee, h.employees["visible"].id)
        person.avatar_url = "https://example.invalid/face.png"
        db.get(AdminUser, h.admins["lead"].id).employee_id = person.id
        db.commit()
    manager = house(h)["managers"][0]
    assert manager["kind"] == "admin" and manager["team_id"] == h.team_id
    assert manager["avatar_url"] == "https://example.invalid/face.png"


def test_people_who_left_are_not_listed(h):
    house_id = house(h)["id"]
    with h.factory() as db:
        db.get(Employee, h.employees["visible"].id).status = "archived"
        db.get(AdminUser, h.admins["lead"].id).status = "archived"
        db.add(
            TeamMember(
                team_id=db.scalar(select(Team.id).where(Team.name == "Fixture team")),
                employee_id=h.employees["hidden"].id, status="removed", role="member",
            )
        )
        db.commit()
    card = next(row for row in data(call(h, "GET"))["houses"] if row["id"] == house_id)
    assert card["managers"] == [] and card["teams"][0]["member_count"] == 0
