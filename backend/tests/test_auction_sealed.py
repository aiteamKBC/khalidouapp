"""Spec 023 section 4: bids are sealed. The most important test of M2.

Two people bid with values that appear nowhere else. Then every employee route, on the portal and
on the tracker, and every notice feed is read as each kind of person, and no answer may contain
anything of someone else's bid. The routes are taken from the app itself: a new route under the
auction prefixes fails ``test_every_route_is_listed_here`` until it is added to the walk.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import logging
import re
from types import SimpleNamespace

import pytest

from auction_world import (
    add_manager,
    add_person,
    auction,
    auctions,
    award,
    bid_of,
    bid_parts,
    bids,
    cancel,
    close,
    comparison,
    in_days,
    link_account,
    nobody,
    publish_new,
    refused,
    rounds,
    run,
    send_bid,
    told,
    withdraw,
)
from test_assessment_survey import device_headers, employee_headers
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    AGENT,
    API,
    PORTAL,
    dash,
    h,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.main import app
from app.models import AuditLog, HouseBidFile, TaskActivity, TaskNotification

NOTE = {"file": ("note.txt", b"invented", "text/plain")}

# The two bids. Every value is unlike anything else in the world of the test.
SECRETS = {
    "ana": {
        "name": "Zephyrina Quillfeather",
        "points": 43217,
        "proposal": "ANA-PROPOSAL walnut lantern",
        "link": "https://ana-link.invalid/portfolio",
        "date": "2033-04-17",
        "reason": "ANA-REASON copper harbour",
        "file": "ana-plan.txt",
        "content": b"ANA-FILE-CONTENT",
    },
    "ben": {
        "name": "Barnaby Oxtail",
        "points": 38653,
        "proposal": "BEN-PROPOSAL velvet compass",
        "link": "https://ben-link.invalid/portfolio",
        "date": "2034-09-23",
        "reason": "BEN-REASON silver orchard",
        "file": "ben-plan.txt",
        "content": b"BEN-FILE-CONTENT",
    },
}
CHOICE = "MANAGER-CHOICE amber staircase"


# ---- what counts as a leak -------------------------------------------------------------


def leaves(value):
    if isinstance(value, dict):
        for key, inner in value.items():
            yield key
            yield from leaves(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from leaves(inner)
    else:
        yield value


def leaks(answer, secret):
    """Which parts of ``secret`` appear anywhere in ``answer`` (decoded JSON, or a text)."""
    points = secret["points"]
    # Not as part of a longer number or of an id.
    spelled = re.compile(rf"(?<![0-9A-Za-z-])({points}|{points:,})(?![0-9A-Za-z])")
    texts = {
        key: value.casefold()
        for key, value in secret.items()
        if isinstance(value, str)
    }
    found = set()
    for leaf in leaves(answer):
        if isinstance(leaf, (int, float)) and not isinstance(leaf, bool):
            if leaf == points:
                found.add("points")
        elif isinstance(leaf, str):
            if spelled.search(leaf):
                found.add("points")
            found |= {key for key, text in texts.items() if text in leaf.casefold()}
    return found


def body_of(response):
    if "application/json" in response.headers.get("content-type", ""):
        return response.json()
    return response.text


def assert_sealed(world, response, viewer, where):
    assert response.status_code < 500, (where, response.text)
    # The winner may ask any member of the house to help, so that list names every member.
    allowed = {"name", "person_id"} if "/shares/" in str(where[1]) else set()
    for owner, secret in world.secrets.items():
        if owner == viewer:
            continue
        assert leaks(body_of(response), secret) <= allowed, (viewer, where, response.text)
        assert secret["content"] not in response.content, (viewer, where)
    assert CHOICE not in response.text, (viewer, where)


# ---- the world -------------------------------------------------------------------------


@pytest.fixture()
def world(h):
    """Bidders "ana" and "ben"; "watcher" may bid and has not; "hidden" is outside the audience."""
    for key, secret in SECRETS.items():
        add_person(h, key, name=secret["name"])
    add_person(h, "watcher")
    task = publish_new(
        h, "Sealed lot", deadline="2031-01-10", checklist=["Step"],
        auction={"min_points": 10, "max_points": 90000},
        files=[("brief.txt", b"invented brief", "text/plain")],
    )  # fmt: skip
    task_id = task["id"]
    secrets = {}
    for key, secret in SECRETS.items():
        sent = data(
            send_bid(
                h, task_id, key, secret["points"], proposal=secret["proposal"],
                link=secret["link"], proposed_deadline=secret["date"],
                deadline_reason=secret["reason"],
                files=[(secret["file"], secret["content"], "text/plain")],
            )
        )  # fmt: skip
        secrets[key] = {
            **secret,
            "person_id": str(h.employees[key].id),
            "bid_id": bid_of(h, task_id, key)["id"],
            "file_id": sent["bid"]["files"][0]["id"],
        }
    return SimpleNamespace(
        h=h, task_id=task_id, secrets=secrets,
        item_id=task["checklist_items"][0]["id"], brief_id=task["attachments"][0]["id"],
        devices={},
    )


def close_round(world):
    close(world.h, world.task_id)


def give_to_ana(world):
    """The dearer bid wins, so the manager's reason exists and must stay with the managers."""
    close(world.h, world.task_id)
    data(award(world.h, world.task_id, "ana", choice_reason=CHOICE))


def give_to_ben(world):
    close(world.h, world.task_id)
    data(award(world.h, world.task_id, "ben"))


def cancel_round(world):
    cancel(world.h, world.task_id)


PHASES = {
    "open": lambda _world: None,
    "closed": close_round,
    "ana won": give_to_ana,
    "ben won": give_to_ben,
    "cancelled": cancel_round,
}


# ---- the walk --------------------------------------------------------------------------


SOME_ID = nobody()
SHARE = {"employee_id": SOME_ID, "percent": 5}
# The same routes for an employee and for a dashboard account.
REVIEWS = [
    ("GET", "/reviews", None),
    ("GET", "/reviews/{task_id}", None),
    ("POST", "/reviews/{task_id}/accept", {"json": {"submission_id": SOME_ID, "step_id": SOME_ID}}),
    (
        "POST", "/reviews/{task_id}/tickets",
        {"json": {"submission_id": SOME_ID, "title": "Taken", "body": "Taken"}},
    ),
    ("POST", "/reviews/{task_id}/tickets/{ticket_id}/reply", {"json": {"action": "close"}}),
    ("GET", "/reviews/{task_id}/screenshots", None),
    ("GET", "/reviews/{task_id}/screenshots/{shot_id}/thumbnail", None),
    ("GET", "/reviews/{task_id}/screenshots/{shot_id}/file", None),
    ("GET", "/reviews/{task_id}/files/{file_id}", None),
    ("GET", "/reviews/{task_id}/submissions/{submission_id}/files/{file_id}", None),
]
# Every employee route: method, path, the body it takes, and where it exists if not on both.
# "own" and "others" files are both tried. Withdrawing changes the answers, so it comes last.
PORTAL_ONLY, AGENT_ONLY = "portal", "agent"
WALK = [
    ("GET", "/work/houses", None, PORTAL_ONLY),
    ("GET", "/work/requests", None, PORTAL_ONLY),
    ("POST", "/work/requests", {"json": {}}, PORTAL_ONLY),
    ("GET", "/work/tests", None, PORTAL_ONLY),
    ("GET", "/work/tests/{submission_id}/files/{file_id}", None, PORTAL_ONLY),
    ("POST", "/work/tests/{submission_id}", {"json": {"result":"pass","note":"Check"}}, PORTAL_ONLY),
    ("GET", "/status", None, None),
    ("GET", "/work", None, None),
    ("GET", "/houses/{house_id}/columns/{column_id}", None, None),
    ("GET", "/focus", None, None),
    ("PUT", "/focus", {"json": {"task_id": None}}, PORTAL_ONLY),
    ("GET", "/notices", None, AGENT_ONLY),
    ("GET", "/place/{task_id}", None, None),
    ("GET", "/task-balance", None, None),
    ("GET", "/task-history", None, None),
    ("GET", "/auctions", None, None),
    ("GET", "/auctions/{task_id}", None, None),
    ("GET", "/auctions/{task_id}/teammates", None, None),
    ("POST", "/auctions/{task_id}/invitations/{invitation_id}/replace",
     {"json": {"replacement": None}}, None),
    ("POST", "/auctions/{task_id}/invitations/{invitation_id}", {"json":{"accept":True}}, None),
    ("GET", "/auctions/{task_id}/attachments/{attachment_id}/file", None, None),
    ("GET", "/auctions/{task_id}/bid/files/{file_id}", None, None),
    ("GET", "/tasks/{task_id}", None, None),
    ("GET", "/tasks/{task_id}/attachments/{attachment_id}/file", None, None),
    ("POST", "/tasks/{task_id}/move", {"json": {"column_id": "c3"}}, None),
    ("POST", "/tasks/{task_id}/checklist", {"json": {"title": "Added"}}, None),
    ("PATCH", "/tasks/{task_id}/checklist/{item_id}", {"json": {"completed": True}}, None),
    ("DELETE", "/tasks/{task_id}/checklist/{item_id}", None, None),
    ("POST", "/tasks/{task_id}/comments", {"json": {"body": "Invented"}}, None),
    ("GET", "/tasks/{task_id}/comments/{item_id}/history", None, None),
    ("PATCH", "/tasks/{task_id}/comments/{item_id}", {"json": {"body": "Edit", "revision": 0}}, None),
    ("POST", "/tasks/{task_id}/extension", {"json": {"date_requested": "2029-01-01", "reason": "test"}}, None),
    ("POST", "/tasks/{task_id}/attachments", {"files": NOTE}, None),
    ("POST", "/tasks/{task_id}/block", {"json": {"reason": "Invented"}}, None),
    ("POST", "/tasks/{task_id}/unblock", {"json": {}}, None),
    # Under the minimum, so a person who may still bid is refused and stays without one.
    ("POST", "/auctions/{task_id}/bid", {"files": bid_parts(1)}, None),
    # Shares, delivery, reviews and points (M3). Nobody bids through these, and refusals talk too.
    ("GET", "/shares/{task_id}", None, None),
    ("POST", "/shares/{task_id}/plan",
     {"json": {"version": "0" * 64, "points": 40, "crew": None}}, None),
    ("POST", "/shares/{task_id}/offers", {"json": {"offers": [SHARE]}}, None),
    ("DELETE", "/shares/{task_id}/offers/{employee_id}", None, None),
    ("GET", "/offers", None, None),
    ("POST", "/offers/{task_id}/accept", {"json": {"share_id": SOME_ID, "points": 5}}, None),
    ("POST", "/offers/{task_id}/decline", {"json": {"share_id": SOME_ID}}, None),
    # Without the documentation the house asks for, so the winner keeps the work.
    ("POST", "/tasks/{task_id}/hand-in", {"files": [("delivery", (None, "{}"))]}, None),
    ("GET", "/tasks/{task_id}/submissions/{submission_id}/files/{file_id}", None, None),
    ("POST", "/tasks/{task_id}/tickets/{ticket_id}/reply", {"json": {"action": "fixed"}}, None),
    *((method, path, body, None) for method, path, body in REVIEWS),
    ("GET", "/points", None, None),
    ("GET", "/points/history", None, None),
    ("GET", "/leaderboard", None, None),
    ("GET", "/statistics", None, None),
    ("GET", "/statistics/{employee_id}", None, None),
    # Work asked for without an auction. This task is none, and the refusals are read as well.
    ("GET", "/requests", None, None),
    ("GET", "/requests/form", None, None),
    ("POST", "/requests", {"files": [("request", (None, "{}"))]}, None),
    ("GET", "/requests/{task_id}", None, None),
    ("POST", "/requests/{task_id}/withdraw", None, None),
    ("POST", "/requests/{task_id}/accept", {"json": {"version": 1}}, None),
    ("POST", "/requests/{task_id}/refuse", {"json": {"version": 1}}, None),
    ("GET", "/requests/{task_id}/files/{file_id}", None, None),
    ("GET", "/notices/list", None, AGENT_ONLY),
    ("POST", "/notices/seen", {"json": {"all": True}}, None),
    ("POST", "/auctions/{task_id}/withdraw", None, None),
]
# Read by the same people outside the auction prefixes.
FEEDS = {
    PORTAL_ONLY: ["/api/v1/employee-portal/notifications", "/api/v1/employee-portal/tasks"],
    AGENT_ONLY: ["/api/v1/agent/task-notifications", "/api/v1/agent/tasks"],
}
SIDES = {PORTAL_ONLY: PORTAL, AGENT_ONLY: AGENT}


def plain(path):
    """Two spellings of one route are equal whatever its parameters are called."""
    return re.sub(r"\{[^}]*\}", "{}", path)


def app_routes(prefix):
    return {
        (method.upper(), plain(path.removeprefix(prefix)))
        for path, operations in app.openapi()["paths"].items()
        if path == prefix or path.startswith(prefix + "/")
        for method in operations
    }


def headers_for(world, side, viewer):
    if side == PORTAL_ONLY:
        return employee_headers(world.h, viewer)
    if viewer not in world.devices:
        world.devices[viewer] = device_headers(world.h, viewer)
    return world.devices[viewer]


def addresses(world, path):
    """The path with real ids: for a bid's file, every bidder's file in turn."""
    file_ids = [secret["file_id"] for secret in world.secrets.values()]
    for file_id in file_ids if "{file_id}" in path else [""]:
        yield path.format(
            task_id=world.task_id, item_id=world.item_id, attachment_id=world.brief_id,
            file_id=file_id, employee_id=SOME_ID, ticket_id=SOME_ID, submission_id=SOME_ID,
            shot_id=SOME_ID, invitation_id=SOME_ID, house_id=world.h.house, column_id="c2",
        )  # fmt: skip


def walk(world, side, viewer, check=assert_sealed):
    """Every answer this person can get on one side, checked. How each request ended, by address."""
    ended = {}

    def ask(method, url, **request):
        response = world.h.client.request(
            method, url, headers=headers_for(world, side, viewer), **request
        )
        check(world, response, viewer, (method, url))
        ended[method, url.removeprefix(SIDES[side])] = response.status_code

    for method, path, request, only in WALK:
        if only not in (None, side):
            continue
        for address in addresses(world, path):
            ask(method, SIDES[side] + address, **(request or {}))
    # Again after everything they did, with whatever that added.
    for path in ("/auctions", f"/auctions/{world.task_id}", f"/tasks/{world.task_id}", "/work"):
        ask("GET", SIDES[side] + path)
    for url in FEEDS[side]:
        ask("GET", url)
    return ended


def test_every_route_is_listed_here():
    """A new employee route must join the walk, and a new dashboard route the scope checks."""
    for side, prefix in SIDES.items():
        listed = {(method, plain(path)) for method, path, _body, only in WALK if only in (None, side)}
        assert app_routes(prefix) == listed, side
    listed = {(method, plain(path)) for method, path, _body in [*DASHBOARD, *MANAGED, *REQUESTS, *REVIEWS]}
    assert app_routes(API) == listed


@pytest.mark.parametrize("phase", PHASES)
@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("viewer", ["ana", "ben", "watcher", "hidden"])
def test_nobody_reads_anything_of_another_bid(world, phase, side, viewer):
    PHASES[phase](world)
    ended = walk(world, side, viewer)

    # The walk must really open what this person may open, or it proves nothing.
    page = ended["GET", f"/auctions/{world.task_id}"]
    bidder = viewer in world.secrets
    may_open = bidder or (phase == "open" and viewer == "watcher")
    assert page == (200 if may_open else 404)
    for owner, secret in world.secrets.items():
        file = ended["GET", f"/auctions/{world.task_id}/bid/files/{secret['file_id']}"]
        assert file == (200 if owner == viewer else 404), owner
    holds = phase == f"{viewer} won"
    assert ended["GET", f"/tasks/{world.task_id}"] == (200 if holds else 404)
    assert ended["GET", "/auctions"] == ended["GET", "/work"] == 200


def test_the_leak_check_finds_every_part_of_a_bid(world):
    """If this fails, the tests above pass for the wrong reason."""
    shown = comparison(world.h, world.task_id)
    parts = {
        "name", "points", "proposal", "link", "date", "reason", "file", "person_id", "bid_id",
        "file_id",
    }  # fmt: skip
    for secret in world.secrets.values():
        assert leaks(shown, secret) == parts
        assert leaks({"note": f"for {secret['points']:,} points"}, secret) == {"points"}
        assert leaks({"id": f"a{secret['points']}-0"}, secret) == set()
    # A bidder does read their own.
    own = auction(world.h, world.task_id, "ana")
    assert leaks(own, world.secrets["ana"]) >= {"points", "proposal", "link", "date", "reason"}


# ---- what bidders learn from each other ------------------------------------------------


def test_each_bidder_sees_the_same_page_but_for_their_own_bid(world):
    mine, theirs = (auction(world.h, world.task_id, key) for key in ("ana", "ben"))
    assert mine["bidder_count"] == theirs["bidder_count"] == 2
    for page in (mine, theirs):
        for own in ("bid", "my_bid", "me", "server_time"):
            page.pop(own)
    assert mine == theirs


def test_a_loser_learns_only_that_it_ended_without_them(world):
    give_to_ana(world)
    lost = auction(world.h, world.task_id, "ben")
    assert (lost["state"], lost["bid"]["state"]) == ("awarded", "lost")
    # Ana's date is the task's deadline now; a loser still sees the one that was published.
    assert lost["deadline"] == "2031-01-10"
    told = [
        row
        for row in rows(world.h, TaskNotification)
        if row.employee_id == world.h.employees["ben"].id
        and row.notification_type == "house_bid_lost"
    ]
    assert len(told) == 1
    words = {name: getattr(told[0], name) for name in ("title", "message", "title_ar", "message_ar")}
    assert leaks(words, world.secrets["ana"]) == set()


def test_a_refusal_never_mentions_another_bidder(world):
    h = world.h
    for key, points in (("ben", 20), ("watcher", 5), ("watcher", 90001), ("hidden", 20)):
        response = send_bid(h, world.task_id, key, points)
        assert 400 <= response.status_code < 500
        assert_sealed(world, response, key, ("bid", points))


def test_the_winners_history_does_not_tell_of_the_round(world):
    give_to_ana(world)
    page = data(portal(world.h, "GET", f"/tasks/{world.task_id}", key="ana"))
    actions = {entry["action"] for entry in page["activity"]}
    assert actions.isdisjoint(
        {"published", "auction_closed", "auction_extended", "auction_cancelled", "awarded"}
    )
    assert leaks(page, world.secrets["ben"]) == set()


def test_a_hidden_count_is_hidden_on_every_page(world):
    rule(world.h, "auction.show_bidder_count", False)
    for key in ("ana", "watcher"):
        listed = data(portal(world.h, "GET", "/auctions", key=key))["open"]
        assert [item["bidder_count"] for item in listed] == [None]
        assert auction(world.h, world.task_id, key)["bidder_count"] is None


# ---- records ---------------------------------------------------------------------------


def written(h):
    """Everything kept outside the bid itself: history, audit log and notices."""
    return [
        *({"action": row.action, "details": row.details} for row in rows(h, TaskActivity)),
        *(
            {"action": row.action, "name": row.entity_name, "details": row.details}
            for row in rows(h, AuditLog)
        ),
        *(
            {"title": row.title, "message": row.message, "ar": [row.title_ar, row.message_ar]}
            for row in rows(h, TaskNotification)
        ),
    ]


def test_receiving_and_withdrawing_bids_is_written_nowhere(world, caplog):
    h = world.h
    with caplog.at_level(logging.DEBUG, logger="app"):
        data(withdraw(h, world.task_id, "ben"))
        send_bid(h, world.task_id, "ana")
        close_round(world)
    for secret in world.secrets.values():
        assert leaks(written(h), secret) == set()
        logged = [record.getMessage() for record in caplog.records if record.name.startswith("app")]
        assert leaks(logged, secret) == set()
    bidders = {h.employees[key].id for key in SECRETS}
    assert not [row for row in rows(h, TaskActivity) if row.employee_id in bidders]


def test_after_an_award_only_the_winners_points_are_written(world):
    add_manager(world.h, "hr")
    rule(world.h, "notifications.result", ["entrants", "managers"])
    give_to_ana(world)
    content = {"points", "proposal", "link", "date", "reason", "file", "bid_id", "file_id"}
    kept = written(world.h)
    assert leaks(kept, world.secrets["ben"]) & content == set()
    # The id of the winning bid says nothing by itself.
    assert leaks(kept, world.secrets["ana"]) & content <= {"points", "bid_id"}


def test_the_boards_own_card_shows_a_manager_only_the_number(world):
    """The board is often on a shared screen. Bids are read in the comparison."""
    board = dash(world.h, "GET", f"/{world.h.house}/board")
    (card,) = data(board)["cards"]
    assert card["auction"]["bid_count"] == 2
    for page in (board, dash(world.h, "GET", f"/tasks/{world.task_id}")):
        for secret in world.secrets.values():
            assert leaks(page.json(), secret) == set()


# ---- managers --------------------------------------------------------------------------


# Routes about one task: a manager of another house finds nothing there.
MANAGED = [
    ("GET", "/tasks/{task_id}", None),
    ("PATCH", "/tasks/{task_id}", {"json": {"title": "Taken"}}),
    ("POST", "/tasks/{task_id}/assign", {"json": {"employee_id": nobody(), "points": 5}}),
    ("POST", "/tasks/{task_id}/archive", {"json": {"reason": "Taken"}}),
    ("POST", "/tasks/{task_id}/checklist", {"json": {"title": "Taken"}}),
    ("PATCH", "/tasks/{task_id}/checklist/{item_id}", {"json": {"completed": True}}),
    ("DELETE", "/tasks/{task_id}/checklist/{item_id}", None),
    ("POST", "/tasks/{task_id}/comments", {"json": {"body": "Taken"}}),
    ("GET", "/tasks/{task_id}/comments/{item_id}/history", None),
    ("PATCH", "/tasks/{task_id}/comments/{item_id}", {"json": {"body": "Edit", "revision": 0}}),
    ("POST", "/tasks/{task_id}/extension", {"json": {"request_id": nobody(), "approve": True}}),
    ("POST", "/tasks/{task_id}/attachments", {"files": NOTE}),
    ("GET", "/tasks/{task_id}/attachments/{attachment_id}/file", None),
    ("POST", "/tasks/{task_id}/block", {"json": {"reason": "Taken"}}),
    ("POST", "/tasks/{task_id}/unblock", {"json": {}}),
    ("POST", "/tasks/{task_id}/dependencies", {"json": {"depends_on_task_id": nobody()}}),
    ("DELETE", "/tasks/{task_id}/dependencies/{dependency_id}", None),
    ("POST", "/tasks/{task_id}/publish", {"json": {"min_points": 1, "max_points": 2}}),
    ("GET", "/tasks/{task_id}/bids", None),
    ("GET", "/tasks/{task_id}/bids/{bid_id}/files/{file_id}", None),
    ("POST", "/tasks/{task_id}/auction/close", None),
    ("POST", "/tasks/{task_id}/auction/extend", {"json": {"closes_at": in_days(5)}}),
    ("POST", "/tasks/{task_id}/auction/cancel", {"json": {"reason": "Taken"}}),
    ("POST", "/tasks/{task_id}/award", {"json": {"bid_id": "{bid_id}"}}),
    ("POST", "/tasks/{task_id}/bids/read", None),
    ("POST", "/tasks/{task_id}/award-units", {"json": {"picks": [{"bid_id": nobody(), "units": 1}]}}),
    (
        "POST", "/tasks/{task_id}/award-parts",
        {"json": {"picks": [{"part_id": nobody(), "bid_id": nobody()}]}},
    ),
    ("POST", "/tasks/{task_id}/rest/relist", {"json": {"left": 1, "min_points": 1, "max_points": 2}}),
    (
        "POST", "/tasks/{task_id}/rest/assign",
        {"json": {"left": 1, "employee_id": nobody(), "units": 1, "unit_points": 1}},
    ),
    ("POST", "/tasks/{task_id}/rest/drop", {"json": {"left": 1}}),
    ("PUT", "/tasks/{task_id}/shares", {"json": {"shares": [], "reason": "Taken"}}),
    ("POST", "/tasks/{task_id}/shares/{share_id}/decide", {"json": {"approve": True}}),
    ("POST", "/tasks/{task_id}/skip-step", {"json": {"step_id": nobody(), "reason": "Taken"}}),
    ("GET", "/tasks/{task_id}/submissions/{submission_id}/files/{file_id}", None),
    ("POST", "/tasks/{task_id}/routine", {"json": {"name": {"en": "Taken"}}}),
    ("POST", "/tasks/{task_id}/fail", {"json": {"reason": "Taken"}}),
    ("POST", "/tasks/{task_id}/returned/open", None),
]
TERMS = {"version": 1, "title": "Taken", "points": 5}
# Work somebody asked for: a manager of another house finds no request there.
REQUESTS = [
    ("GET", "/requests/{task_id}", None),
    ("POST", "/requests/{task_id}/answer", {"json": TERMS}),
    ("POST", "/requests/{task_id}/decline", {"json": {"version": 1, "reason": "Taken"}}),
    ("GET", "/requests/{task_id}/files/{file_id}", None),
]
# The other dashboard routes. Their own scope is tested with houses, settings and boards.
DASHBOARD = [
    ("GET", "/work/houses", None),
    ("GET", "/work/options/{house_id}", None),
    ("GET", "/work/requests", None),
    ("POST", "/work/requests/{account_id}/publish", None),
    ("POST", "/work/requests/{account_id}/reject", None),
    ("GET", "/work/submissions", None),
    ("POST", "/work/testers", None),
    ("GET", "/task-balance/{employee_id}", None),
    ("GET", "/task-history", None),
    ("GET", "/task-brief", None),
    ("GET", "/status", None),
    ("GET", "", None),
    ("POST", "", None),
    ("GET", "/directory", None),
    ("GET", "/accounts", None),
    ("PUT", "/accounts/{account_id}/employee", None),
    ("DELETE", "/accounts/{account_id}/employee", None),
    ("GET", "/notices", None),
    ("GET", "/requests", None),
    ("POST", "/notices/seen", None),
    ("PUT", "/teams/{team_id}/arms", None),
    ("GET", "/settings/catalogue", None),
    ("GET", "/settings", None),
    ("PUT", "/settings", None),
    ("GET", "/settings/history", None),
    ("PATCH", "/{house_id}", None),
    ("GET", "/{house_id}/board", None),
    ("GET", "/{house_id}/columns/{column_id}", None),
    ("GET", "/{house_id}/form", None),
    ("GET", "/{house_id}/workday", None),
    ("POST", "/{house_id}/work-question", None),
    ("POST", "/{house_id}/task-draft", None),
    ("POST", "/{house_id}/task-batch", None),
    ("POST", "/{house_id}/tasks", None),
    ("GET", "/{house_id}/routines", None),
    ("GET", "/routines/{routine_id}", None),
    ("GET", "/routines/{routine_id}/next", None),
    ("PATCH", "/routines/{routine_id}", None),
    ("GET", "/strikes", None),
    ("POST", "/strikes", None),
    ("GET", "/{house_id}/strikes/people", None),
    ("POST", "/strikes/{strike_id}/cancel", None),
    ("POST", "/bans/{employee_id}/lift", None),
    ("GET", "/leaderboard", None),
    ("GET", "/statistics", None),
    ("GET", "/statistics/{employee_id}", None),
]


def managed_requests(world):
    """Each managed route with real ids of ben's bid, ready to send."""
    ids = {
        "task_id": world.task_id,
        "item_id": world.item_id,
        "attachment_id": world.brief_id,
        "dependency_id": nobody(),
        "share_id": nobody(),
        "submission_id": nobody(),
        "bid_id": world.secrets["ben"]["bid_id"],
        "file_id": world.secrets["ben"]["file_id"],
    }
    for method, path, request in MANAGED:
        request = dict(request or {})
        if path.endswith("/award"):
            request = {"json": {"bid_id": ids["bid_id"]}}
        yield method, path.format(**ids), request


@pytest.mark.parametrize("actor", ["empty", "foreign"])
def test_a_manager_of_another_house_finds_nothing(world, actor):
    """Account "empty" runs no house of this company; "foreign" is a full admin of another company."""
    close_round(world)
    for method, path, request in managed_requests(world):
        response = dash(world.h, method, path, actor, **request)
        refused(response, "TASK_NOT_FOUND", 404)
        for secret in world.secrets.values():
            assert leaks(response.json(), secret) == set(), path
    assert {row.state for row in bids(world.h, world.task_id)} == {"sent"}
    assert [row.state for row in rounds(world.h)] == ["closed"]


@pytest.mark.parametrize("side", SIDES)
def test_an_employee_token_opens_no_dashboard_route(world, side):
    """Not even the winner's: the comparison is for managers."""
    headers = headers_for(world, side, "ana")
    names = ("team_id", "routine_id", "strike_id", "employee_id", "account_id")
    ids = dict.fromkeys(names, nobody())
    ids |= {"house_id": world.h.house, "column_id": "c2"}
    requests = [
        *managed_requests(world),
        *(
            (method, path.format(**ids), {})
            for method, path, _body in DASHBOARD
        ),
        *(
            (method, address, body or {})
            for method, path, body in [*REQUESTS, *REVIEWS]
            for address in addresses(world, path)
        ),
    ]
    for method, path, request in requests:
        response = world.h.client.request(method, API + path, headers=headers, **request)
        assert response.status_code in {401, 403}, (method, path, response.text)
        assert_sealed(world, response, "ana", (method, path))


def test_the_two_employee_sides_do_not_take_each_others_token(world):
    sides = {PORTAL: device_headers(world.h, "ana"), AGENT: employee_headers(world.h, "ana")}
    for base, headers in sides.items():
        for path in ("/auctions", f"/auctions/{world.task_id}", f"/place/{world.task_id}"):
            assert world.h.client.get(base + path, headers=headers).status_code == 401, path


def test_a_bids_file_is_no_attachment_of_the_task(world):
    """Task files are open to every bidder, so a bidder's file must never be reachable as one."""
    h = world.h
    assert len(rows(h, HouseBidFile)) == 2
    file_id = world.secrets["ben"]["file_id"]
    for path in (
        f"/auctions/{world.task_id}/attachments/{file_id}/file",
        f"/tasks/{world.task_id}/attachments/{file_id}/file",
    ):
        for key in ("ana", "watcher", "ben"):
            assert portal(h, "GET", path, key=key).status_code == 404, (key, path)
    assert dash(h, "GET", f"/tasks/{world.task_id}/attachments/{file_id}/file").status_code == 404
    page = auction(h, world.task_id, "watcher")
    assert [file["file_name"] for file in page["attachments"]] == ["brief.txt"]


def test_a_bid_id_of_another_task_opens_no_file(world):
    """The address names task, bid and file, and all three must belong together."""
    h = world.h
    other = publish_new(h, "Other lot")["id"]
    ben = world.secrets["ben"]
    path = f"/tasks/{other}/bids/{ben['bid_id']}/files/{ben['file_id']}"
    assert dash(h, "GET", path).status_code == 404
    data(send_bid(h, other, "ana", 20))
    assert portal(h, "GET", f"/auctions/{other}/bid/files/{ben['file_id']}", key="ana").status_code == 404


# ---- people who can read the bids -----------------------------------------------------


def test_a_manager_of_the_house_is_not_among_the_bidders(h):
    link_account(h, "lead", "visible")
    task_id = publish_new(h)["id"]
    assert portal(h, "GET", f"/auctions/{task_id}", key="visible").status_code == 404
    refused(send_bid(h, task_id), "AUCTION_NOT_FOUND", 404)
    assert auctions(h)["open"] == []
    assert comparison(h, task_id)["auction"]["invited_count"] == 0
    assert told(h, "house_auction_opened") == []


def test_a_house_may_let_its_managers_bid(h):
    link_account(h, "lead", "visible")
    rule(h, "auction.managers_may_bid", True)
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    assert comparison(h, task_id)["auction"]["invited_count"] == 1


def test_a_winner_never_reads_what_managers_wrote_during_the_auction(h):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    data(run(h, task_id, "comments", body="Invented talk about the bids"))
    close(h, task_id)
    data(award(h, task_id, "visible"))
    data(run(h, task_id, "comments", body="Invented welcome"))
    seen = data(portal(h, "GET", f"/tasks/{task_id}", key="visible"))["comments"]
    assert [comment["body"] for comment in seen] == ["Invented welcome"]
