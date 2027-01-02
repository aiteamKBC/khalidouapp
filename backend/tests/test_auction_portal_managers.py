"""Spec 023: what an employee who manages a house without a dashboard account opens with their portal
sign-in (contract-managers.md, "Accounts"): the managers' routes of their own houses, and nothing else
of the dashboard.

"mia" manages "Fixture house" together with "lead"; "empty" runs "Second house" of the same team. Both
houses hold the same kinds of work. The routes are taken from the app itself, so a new one cannot be
forgotten. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import re
from datetime import timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest

from auction_manager_world import account_of, from_portal, house_only, set_managers
from auction_request_world import request_of, wish
from auction_routine_world import NAME, start
from auction_strike_world import company_rule, second_house
from auction_world import (
    add_person,
    award,
    bid_of,
    close,
    fixture_team,
    hand_in,
    latest_id,
    link_account,
    lot,
    nobody,
    person_id,
    refused,
    send_bid,
    set_status,
    task_of,
)
from test_assessment_station import _api_routes
from test_assessment_survey import employee_headers
from test_auction_evidence import shot
from test_auction_sealed import MANAGED, REQUESTS, app_routes, plain
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    API,
    dash,
    h,
    portal,
    rows,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.api.auction_deps import house_account
from app.api.deps import get_current_admin
from app.core.config import settings
from app.main import app
from app.models import TaskAttachment, TaskComment, TaskNotification, TaskSubmissionFile

TEXT = "text/plain"

# Every GET route of the managers. With an id: of one house, so another house's is not found.
SCOPED = [
    "/work/options/{house_id}",
    "/{house_id}/board",
    "/{house_id}/columns/c2",
    "/{house_id}/form",
    "/{house_id}/form?task_id={task_id}",
    "/{house_id}/routines",
    "/{house_id}/strikes/people",
    "/settings?level=house&owner_id={house_id}",
    "/settings?level=task&owner_id={task_id}",
    "/settings/history?level=house&owner_id={house_id}",
    "/leaderboard?house_id={house_id}",
    "/requests?house_id={house_id}",
    "/requests/{request_id}",
    "/requests/{request_id}/files/{request_file}",
    "/statistics?house_id={house_id}",
    "/statistics/{employee_id}?house_id={house_id}",
    "/routines/{routine_id}",
    "/routines/{routine_id}/next",
    "/{house_id}/workday",
    "/tasks/{task_id}/comments/{comment_id}/history",
    "/tasks/{task_id}",
    "/tasks/{task_id}/bids",
    "/tasks/{task_id}/bids/{bid_id}/files/{bid_file}",
    "/tasks/{task_id}/attachments/{brief}/file",
    "/tasks/{task_id}/submissions/{submission_id}/files/{delivered}",
    "/reviews/{task_id}",
    "/reviews/{task_id}/files/{brief}",
    "/reviews/{task_id}/submissions/{submission_id}/files/{delivered}",
    "/reviews/{task_id}/screenshots",
    "/reviews/{task_id}/screenshots/{shot_id}/thumbnail",
    "/reviews/{task_id}/screenshots/{shot_id}/file",
]
LISTS = [
    "/work/houses", "/work/requests", "/work/submissions",
    "/status", "", "/directory", "/notices", "/requests", "/settings/catalogue", "/reviews", "/strikes",
    "/leaderboard", "/statistics", "/statistics/{employee_id}",
    "/task-brief", "/task-history", "/task-balance/{employee_id}",
]  # fmt: skip
ADMINS_ONLY = ["/accounts", "/settings?level=company", "/settings/history?level=company"]


# ---- the world -------------------------------------------------------------------------


def fill(h, house, runs, title):
    """Work of every kind in one house, handed in and waiting for its manager; the ids of it all."""
    view = SimpleNamespace(
        **{**vars(h), "house": house, "headers": {**h.headers, "lead": h.headers[runs]}}
    )
    task_id, routine_id = start(view, title, NAME, files=[("brief.txt", b"invented", TEXT)])
    sent = data(send_bid(view, task_id, files=[("plan.txt", b"invented", TEXT)]))
    bid_id = bid_of(view, task_id, "visible")["id"]
    close(view, task_id)
    data(award(view, task_id, "visible"))
    thread = data(portal(view, "POST", f"/tasks/{task_id}/comments", json={"body":"Invented"}))
    comment_id = thread["comments"][-1]["id"]
    data(hand_in(view, task_id, files=[("result.txt", b"invented", TEXT)]))
    submission_id = latest_id(view, task_id)
    (brief,) = rows(h, TaskAttachment, TaskAttachment.task_id == UUID(task_id))
    (result,) = rows(
        h, TaskSubmissionFile, TaskSubmissionFile.submission_id == UUID(submission_id)
    )
    request_id = wish(h, title=f"{title}: asked", house=house, files=[("photo.txt", b"invented", TEXT)])
    (photo,) = request_of(h, request_id, "visible")["files"]
    return {
        "comment_id": comment_id, "house_id": str(house), "task_id": task_id, "routine_id": routine_id, "bid_id": bid_id,
        "bid_file": sent["bid"]["files"][0]["id"], "brief": str(brief.id),
        "request_id": request_id, "request_file": photo["id"],
        "submission_id": submission_id, "delivered": str(result.id),
        "shot_id": shot(h, "visible", task_id, timedelta(0)),
        "employee_id": person_id(h, "visible"),
    }  # fmt: skip


@pytest.fixture()
def two(h):
    house_only(h, "mia")
    # Otherwise every house shows its leaderboard to everybody, managers of other houses included.
    company_rule(h, "leaderboard.visible_to", "managers")
    return SimpleNamespace(
        mine=fill(h, h.house, "lead", "Mine to manage"),
        other=fill(h, second_house(h), "empty", "Not mine to manage"),
    )


# ---- reading ---------------------------------------------------------------------------


def test_every_get_route_is_in_the_lists_above():
    listed = {
        ("GET", plain(path.partition("?")[0].replace("/columns/c2", "/columns/{column_id}")))
        for path in [*SCOPED, *LISTS, *ADMINS_ONLY]
    }
    assert {(method, path) for method, path in app_routes(API) if method == "GET"} == listed


@pytest.mark.parametrize("path", SCOPED)
def test_their_own_house_opens_and_another_is_not_found(h, two, path):
    opened = from_portal(h, "GET", path.format(**two.mine))
    assert opened.status_code == 200, opened.text
    closed = from_portal(h, "GET", path.format(**two.other))
    assert closed.status_code == 404, closed.text
    # It is there: whoever runs that house opens the same address.
    assert dash(h, "GET", path.format(**two.other), "empty").status_code == 200


@pytest.mark.parametrize("path", LISTS)
def test_the_lists_hold_only_their_own_houses(h, two, path):
    shown = from_portal(h, "GET", path.format(**two.mine))
    assert shown.status_code == 200, shown.text
    for secret in ("Second house", "Not mine to manage", two.other["house_id"], two.other["task_id"]):
        assert secret not in shown.text, secret


def test_the_status_says_who_they_are_and_what_they_run(h, two):
    account = account_of(h, "mia")
    shown = data(from_portal(h, "GET", "/status"))
    assert (shown["enabled"], shown["is_admin"], shown["house_count"], shown["review_count"]) == (
        True, False, 1, 1,
    )  # fmt: skip
    assert shown["account_id"] == str(account.id)
    (house,) = data(from_portal(h, "GET"))["houses"]
    assert (house["id"], house["can_manage"]) == (str(h.house), True)
    assert shown["account_id"] in {one["id"] for one in house["managers"]}


@pytest.mark.parametrize("path", ADMINS_ONLY)
def test_what_only_company_admins_read(h, path):
    house_only(h, "mia")
    refused(from_portal(h, "GET", path), "ADMINS_ONLY", 403)


# ---- writing ---------------------------------------------------------------------------


def test_they_run_their_house(h, two):
    task_id = data(send_task(h, lot("By Mia"), actor="mia"), 201)["id"]
    data(send_bid(h, task_id))
    shown = data(dash(h, "GET", f"/tasks/{task_id}/bids", "mia"))
    data(dash(h, "POST", f"/tasks/{task_id}/auction/close", "mia"))
    chosen = {"bid_id": shown["bids"][0]["id"]}
    assert data(dash(h, "POST", f"/tasks/{task_id}/award", "mia", json=chosen))["points"] == 20
    words = {"body": "Invented words", "for_worker": True}
    data(dash(h, "POST", f"/tasks/{task_id}/comments", "mia", json=words))
    (comment,) = rows(h, TaskComment, TaskComment.task_id == UUID(task_id))
    assert (comment.admin_user_id, comment.employee_id) == (account_of(h, "mia").id, None)
    body = {"level": "house", "owner_id": str(h.house), "set": {"work.max_open_tasks": 9}}
    data(dash(h, "PUT", "/settings", "mia", json=body))
    # The person doing the work reads their name, and not that the account is a special one.
    (said,) = task_of(h, task_id, "visible")["comments"]
    assert (said["author"]["name"], said["author"]["kind"]) == ("Fixture mia", "admin")


@pytest.mark.parametrize(
    ("method", "path", "request_"), MANAGED, ids=[f"{one[0]} {one[1]}" for one in MANAGED]
)
def test_nothing_is_done_to_the_work_of_another_house(h, two, method, path, request_):
    ids = {name: nobody() for name in re.findall(r"{(\w+)}", path)} | {
        "task_id": two.other["task_id"]
    }
    request = dict(request_ or {})
    if path.endswith("/award"):
        request = {"json": {"bid_id": two.other["bid_id"]}}
    before = task_of(h, two.other["task_id"], "admin empty")
    refused(from_portal(h, method, path.format(**ids), **request), "TASK_NOT_FOUND", 404)
    after = task_of(h, two.other["task_id"], "admin empty")
    assert after == before


@pytest.mark.parametrize(
    ("method", "path", "request_"), REQUESTS, ids=[f"{one[0]} {one[1]}" for one in REQUESTS]
)
def test_nor_to_what_was_asked_of_another_house(h, two, method, path, request_):
    ids = {"task_id": two.other["request_id"], "file_id": two.other["request_file"]}
    refused(
        from_portal(h, method, path.format(**ids), **(request_ or {})), "REQUEST_NOT_FOUND", 404
    )
    assert request_of(h, two.other["request_id"], "admin empty")["state"] == "waiting"


def test_nor_to_that_house_itself(h, two):
    other = two.other["house_id"]
    refused(
        from_portal(h, "PATCH", f"/{other}", json={"name": {"en": "Taken"}}), "HOUSE_NOT_FOUND", 404
    )
    refused(send_task(h, lot("Taken"), house=other, actor="mia"), "HOUSE_NOT_FOUND", 404)
    body = {"level": "house", "owner_id": other, "set": {"work.max_open_tasks": 1}}
    refused(from_portal(h, "PUT", "/settings", json=body), "HOUSE_NOT_FOUND", 404)
    stopped = from_portal(h, "PATCH", f"/routines/{two.other['routine_id']}", json={"active": False})
    assert stopped.status_code == 404


def test_what_only_company_admins_do(h):
    house_only(h, "mia")
    lead = person_id(h, "admin lead")
    create = {"name": {"en": "Taken"}, "everyone": True, "manager_ids": [person_id(h, "mia")]}
    crest = {"color": "blue", "shape": "cross"}
    company = {"level": "company", "set": {"work.max_open_tasks": 1}}
    for method, path, body in (
        ("POST", "", create),
        ("PATCH", f"/{h.house}", {"name": {"en": "Taken"}}),
        ("PATCH", f"/{h.house}", {"manager_ids": [person_id(h, "mia")]}),
        ("PUT", f"/teams/{fixture_team(h)}/arms", crest),
        ("PUT", "/settings", company),
        ("PUT", f"/accounts/{lead}/employee", {"employee_id": person_id(h, "visible")}),
        ("DELETE", f"/accounts/{lead}/employee", None),
    ):
        refused(from_portal(h, method, path, json=body), "ADMINS_ONLY", 403)


# ---- their notices ---------------------------------------------------------------------


def notice(h, account, task_id, name):
    with h.factory() as db:
        db.add(
            TaskNotification(
                company_id=h.company_id, admin_user_id=account.id, task_id=UUID(task_id),
                notification_type="house_comment", title=name, message=name, dedupe_key=name,
            )
        )
        db.commit()


def test_their_notices_and_the_numbers_in_the_portal(h, two):
    mia, task_id = account_of(h, "mia"), two.mine["task_id"]
    data(from_portal(h, "POST", "/notices/seen", json={"all": True}))
    for name in ("First", "Second"):
        notice(h, mia, task_id, name)
    notice(h, h.admins["lead"], task_id, "For lead")

    def unread():
        manages = data(portal(h, "GET", "/status", key="mia"))["manages"]
        assert (manages["house_count"], manages["review_count"]) == (1, 1)
        return manages["unread_count"]

    assert unread() == 2
    shown = data(from_portal(h, "GET", "/notices"))
    assert shown["unread_count"] == 2
    new = [one for one in shown["items"] if not one["read"]]
    assert {one["title"] for one in new} == {"First", "Second"}
    assert "For lead" not in {one["title"] for one in shown["items"]}
    one = {"notice_id": new[0]["id"]}
    assert data(from_portal(h, "POST", "/notices/seen", json=one)) == {"updated": 1}
    assert unread() == 1
    assert data(from_portal(h, "POST", "/notices/seen", json={"all": True})) == {"updated": 1}
    assert unread() == 0
    (kept,) = rows(h, TaskNotification, TaskNotification.title == "For lead")
    assert kept.read_at is None


# ---- who gets in -----------------------------------------------------------------------


def test_an_ordinary_employee_does_not(h, two):
    for path in ("/status", "", f"/tasks/{two.mine['task_id']}", "/accounts"):
        refused(from_portal(h, "GET", path, "visible"), "NOT_A_HOUSE_MANAGER", 403)
    assert data(portal(h, "GET", "/status"))["manages"] is None


def test_nor_a_manager_who_has_a_dashboard_account(h):
    """They use the dashboard, where the same person has the same houses."""
    link_account(h, "lead", "visible")
    assert data(dash(h, "GET", "/status"))["house_count"] == 1
    refused(from_portal(h, "GET", "/status", "visible"), "NOT_A_HOUSE_MANAGER", 403)
    assert data(portal(h, "GET", "/status"))["manages"] is None


def test_it_ends_with_their_last_house(h):
    house_only(h, "mia")
    house_only(h, "mia", house=second_house(h))
    data(set_managers(h, keep=["lead"]))
    assert data(from_portal(h, "GET", "/status"))["house_count"] == 1
    refused(from_portal(h, "GET", f"/{h.house}/board"), "HOUSE_NOT_FOUND", 404)
    (left,) = data(from_portal(h, "GET"))["houses"]
    data(set_managers(h, keep=["empty"], house=left["id"]))
    refused(from_portal(h, "GET", "/status"), "NOT_A_HOUSE_MANAGER", 403)
    assert data(portal(h, "GET", "/status", key="mia"))["manages"] is None
    # Chosen again, it is the same account as before.
    before = account_of(h, "mia").id
    house_only(h, "mia")
    assert account_of(h, "mia").id == before
    data(from_portal(h, "GET", "/status"))


@pytest.mark.parametrize("status", ["archived", "inactive"])
def test_it_ends_when_the_employee_leaves(h, status):
    house_only(h, "mia")
    set_status(h, "mia", status)
    assert from_portal(h, "GET", "/status").status_code == 401
    (house,) = data(dash(h, "GET", "", "owner"))["houses"]
    assert [one["name"] for one in house["managers"]] == ["Fixture lead"]


def test_it_ends_when_the_feature_is_switched_off(h, monkeypatch):
    house_only(h, "mia")
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    assert from_portal(h, "GET", "/status").status_code == 401
    for path in ("", f"/{h.house}/board", "/notices"):
        refused(from_portal(h, "GET", path), "NOT_FOUND", 404)


# ---- and nothing else of the dashboard -------------------------------------------------


def called(dependant):
    """Everything a route depends on, however deep."""
    for inner in dependant.dependencies:
        yield inner.call
        yield from called(inner)


def split_routes():
    """The managers' routes of auction houses, and every other route that asks for a dashboard
    sign-in: (path, methods, what it calls)."""
    ours, others = [], []
    for route in _api_routes(app.routes):
        uses = set(called(route.dependant))
        line = (route.path, sorted(route.methods), uses)
        if route.path.removeprefix("/api/v1").startswith("/auction-houses"):
            ours.append(line)
        else:
            others.append(line)
    return ours, others


def test_no_other_route_takes_the_portal_sign_in_for_an_admins():
    ours, others = split_routes()
    assert {
        (method, plain(path.removeprefix("/api/v1").removeprefix("/auction-houses")))
        for path, methods, _uses in ours
        for method in methods
    } == app_routes(API)
    for path, methods, uses in ours:
        assert house_account in uses, (path, methods)
    for path, methods, uses in others:
        assert house_account not in uses, (path, methods)
    asking = [path for path, _methods, uses in others if get_current_admin in uses]
    for part in ("/attendance", "/payroll", "/people", "/teams", "/users", "/reports"):
        assert any(path.removeprefix("/api/v1").startswith(part) for path in asking), part


def test_every_other_dashboard_route_refuses_it(h):
    """Asked for real, one by one."""
    house_only(h, "mia")
    headers = employee_headers(h, "mia")
    _ours, others = split_routes()
    asked = 0
    for path, methods, uses in others:
        if get_current_admin not in uses:
            continue
        url = "/api/v1" + re.sub(r"{[^}]*}", nobody(), path.removeprefix("/api/v1"))
        for method in methods:
            asked += 1
            response = h.client.request(method, url, headers=headers)
            if response.status_code == 404:  # a part that is switched off, whoever asks
                assert h.client.request(method, url).status_code == 404, (method, path)
            else:
                assert response.status_code == 401, (method, path, response.text)
    assert asked > 100


def test_for_example(h):
    house_only(h, "mia")
    headers = employee_headers(h, "mia")
    person, team = person_id(h, "visible"), fixture_team(h)
    for method, path, body in (
        ("GET", "/attendance/daily", None),
        ("GET", f"/attendance/employee/{person}", None),
        ("GET", "/payroll/settings", None),
        ("GET", "/payroll/sheet", None),
        ("GET", "/people/archived-employees", None),
        ("PATCH", f"/people/employee/{person}/role", {"role": "general_admin"}),
        ("GET", "/employees", None),
        ("GET", "/teams", None),
        ("GET", f"/teams/{team}/members", None),
        ("GET", "/users", None),
        ("GET", "/reports/summary", None),
        ("GET", "/notifications", None),
        ("GET", "/auth/me", None),
    ):
        response = h.client.request(method, "/api/v1" + path, headers=headers, json=body)
        assert response.status_code == 401, (path, response.text)


def test_a_colleague_who_manages_with_an_account_keeps_the_dashboard(h):
    """The new way in changes nothing for the old one."""
    add_person(h, "ana")
    link_account(h, "lead", "ana")
    house_only(h, "mia")
    assert data(dash(h, "GET", "/status"))["house_count"] == 1
    assert h.client.get("/api/v1/teams", headers=h.headers["lead"]).status_code == 200
