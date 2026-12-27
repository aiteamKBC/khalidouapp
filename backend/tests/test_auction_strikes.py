"""Spec 023 M6: strikes given by hand and the ban at the limit (contract-m6.md, "Strikes").

"lead" manages the house of "visible"; "hr" and "owner" are admins of the company; "empty" runs a second
house of the same team. The default limit is 3. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from uuid import UUID

import pytest
from sqlalchemy import select

from auction_routine_world import archive, dated
from auction_strike_world import (
    WHY,
    ban,
    bans,
    board,
    can_be_given,
    cancel_strike,
    company_rule,
    fail,
    give_to,
    heard,
    lift,
    on_strikes,
    second_house,
    standing,
    strike,
    strike_rows,
)
from auction_world import (
    add_person,
    add_team,
    award_row,
    everything,
    give,
    hand_in,
    held_by,
    link_account,
    minute,
    nobody,
    open_ticket,
    person_id,
    publish_new,
    refused,
    run,
    send_bid,
    share,
    task_of,
    tracker,
)
from test_auction_scope import leave_team
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    PERSON_KEYS,
    dash,
    h,
    make_house,
    portal,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuctionHouseTeam

STRIKE_KEYS = {"id", "house", "task", "reason", "reason_hidden", "by", "at"}
STANDING_KEYS = {"count", "ban_at", "banned_since", "strikes"}


def count(h, key="visible", actor="lead"):
    found = on_strikes(h, key, actor)
    return found[1]["count"] if found else 0


# ---- giving one ------------------------------------------------------------------------


def test_a_strike_with_its_reason_house_and_task(h):
    task_id = give(h, title="Invented work")
    shown = data(strike(h, "visible", task=task_id))
    assert set(shown) == {"rules", "give_in", "banned", "marked"}
    assert shown["rules"] == {"ban_at": 3, "reason_required": True}
    assert [house["id"] for house in shown["give_in"]] == [str(h.house)]
    assert shown["banned"] == []
    (row,) = shown["marked"]
    assert set(row) == {"person", "count", "banned_since", "strikes", "can"}
    assert set(row["person"]) == PERSON_KEYS
    assert (row["person"]["id"], row["count"], row["banned_since"]) == (
        person_id(h, "visible"), 1, None,
    )  # fmt: skip
    (one,) = row["strikes"]
    assert set(one) == STRIKE_KEYS
    assert (one["reason"], one["reason_hidden"], one["by"]) == (WHY, False, "Fixture lead")
    assert one["house"]["id"] == str(h.house)
    assert one["task"] == {"id": task_id, "title": "Invented work"}
    assert board(h) == shown

    (saved,) = strike_rows(h)
    assert (saved.state, saved.given_by_admin_id) == ("active", h.admins["lead"].id)
    assert (saved.house_id, saved.task_id) == (h.house, UUID(task_id))
    assert bans(h) == []


def test_what_each_account_may_do_about_it(h):
    data(strike(h, "visible"))
    assert on_strikes(h, "visible")[1]["can"] == {"strike": True, "lift": False, "cancel": False}
    for admin in ("hr", "owner"):
        assert on_strikes(h, "visible", admin)[1]["can"] == {
            "strike": True, "lift": False, "cancel": True,
        }  # fmt: skip


def test_the_third_one_bans(h):
    for number in (1, 2):
        data(strike(h, "visible"))
        assert (count(h), bans(h)) == (number, [])
    shown = data(strike(h, "visible"))
    assert shown["marked"] == []
    (row,) = shown["banned"]
    assert (row["count"], len(row["strikes"])) == (3, 3) and row["banned_since"]
    assert row["can"] == {"strike": False, "lift": False, "cancel": False}
    # A strike under a ban is not taken back alone: an admin lifts the ban instead.
    assert on_strikes(h, "visible", "hr")[1]["can"] == {
        "strike": False, "lift": True, "cancel": False,
    }  # fmt: skip
    (saved,) = bans(h)
    assert (saved.strikes, saved.lifted_at) == (3, None)
    assert saved.employee_id == h.employees["visible"].id


def test_one_is_enough_when_the_company_says_so(h):
    company_rule(h, "strikes.ban_at", 1)
    data(strike(h, "visible"))
    assert on_strikes(h, "visible")[0] == "banned"


@pytest.mark.parametrize("seen", [0, 2])
def test_someone_else_was_first(h, seen):
    data(strike(h, "visible", "hr"))
    refused(strike(h, "visible", seen=seen), "STRIKES_CHANGED", 409)
    assert len(strike_rows(h)) == 1
    data(strike(h, "visible", seen=1))


def test_two_managers_never_give_the_third_one_twice(h):
    """The second request is sent after the first one ended; at one moment is checked by hand."""
    data(strike(h, "visible"))
    data(strike(h, "visible"))
    data(strike(h, "visible", "hr", seen=2))
    # Ambiguous: the number changed and the person is banned. Either is true.
    late = strike(h, "visible", seen=2)
    assert late.status_code == 409
    assert late.json()["error"]["code"] in {"STRIKES_CHANGED", "ALREADY_BANNED"}
    refused(strike(h, "visible", seen=3), "ALREADY_BANNED", 409)
    assert (len(strike_rows(h)), len(bans(h))) == (3, 1)


@pytest.mark.parametrize("reason", [None, "", "  "])
def test_a_strike_needs_a_reason(h, reason):
    details = refused(strike(h, "visible", reason=reason), "FIELD_REQUIRED", 422)
    assert details["field"] == "reason"
    assert strike_rows(h) == []


def test_unless_the_company_asks_for_none(h):
    company_rule(h, "strikes.reason_required", False)
    shown = data(strike(h, "visible", reason=None))
    assert shown["rules"]["reason_required"] is False
    (one,) = shown["marked"][0]["strikes"]
    assert (one["reason"], one["reason_hidden"], one["by"]) == (None, False, "Fixture lead")


# ---- who gives, and to whom ------------------------------------------------------------


def test_a_manager_gives_only_in_their_own_houses(h):
    other = second_house(h)
    # Ambiguous: the contract names no code for a house that is not theirs.
    assert strike(h, "visible", "lead", house=other).status_code in {403, 404}
    assert strike(h, "visible", "empty").status_code in {403, 404}
    assert strike_rows(h) == []
    data(strike(h, "visible", "empty", house=other))
    for account, houses in (("lead", {h.house}), ("empty", {other}), ("hr", {h.house, other})):
        listed = {one["id"] for one in board(h, account)["give_in"]}
        assert listed == {str(one) for one in houses}, account


def test_only_to_someone_of_the_house_or_who_had_the_task(h):
    add_person(h, "ana")
    task_id = give(h, employee="ana")
    data(fail(h, task_id))
    for key in ("hidden", "foreign"):
        assert 400 <= strike(h, key).status_code < 500, key
        assert 400 <= strike(h, key, task=task_id).status_code < 500, key
    leave_team(h, "ana")
    assert 400 <= strike(h, "ana").status_code < 500
    assert strike_rows(h) == []
    data(strike(h, "ana", task=task_id))


def test_the_task_belongs_to_the_house(h):
    other = second_house(h)
    task_id = give(h, house=other, actor="empty")
    for wrong in (task_id, nobody()):
        assert 400 <= strike(h, "visible", task=wrong).status_code < 500
        assert 400 <= strike(h, "visible", "hr", task=wrong).status_code < 500
    assert strike_rows(h) == []


def test_a_company_may_leave_it_to_its_admins(h):
    task_id = give(h)
    assert task_of(h, task_id)["can"]["strike"] is True
    company_rule(h, "strikes.who_gives", "admins")
    assert strike(h, "visible").status_code == 403
    assert strike_rows(h) == []
    data(strike(h, "visible", "hr"))
    shown = board(h)
    assert shown["give_in"] == [] and shown["marked"][0]["can"]["strike"] is False
    assert task_of(h, task_id)["can"]["strike"] is False
    assert task_of(h, task_id, "admin hr")["can"]["strike"] is True


@pytest.mark.parametrize("account", ["lead", "hr"])
def test_nobody_gives_one_to_themselves(h, account):
    add_person(h, "ana")
    link_account(h, account, "visible")
    refused(strike(h, "visible", account), "OWN_STRIKE", 403)
    assert strike_rows(h) == []
    assert can_be_given(h, account) == {"ana": (0, False)}
    data(strike(h, "ana", account))
    data(strike(h, "visible", "owner"))


def test_the_people_of_the_form(h):
    for key in ("ana", "ben"):
        add_person(h, key)
    data(strike(h, "ana"))
    ban(h, "ben")
    assert can_be_given(h) == {"visible": (0, False), "ana": (1, False), "ben": (3, True)}
    for actor in ("empty", "foreign"):
        refused(dash(h, "GET", f"/{h.house}/strikes/people", actor), "HOUSE_NOT_FOUND", 404)


def test_the_task_offers_it_for_whoever_has_it_or_had_it_last(h):
    never_held = publish_new(h)
    assert never_held["can"]["strike"] is False
    task_id = give(h)
    assert task_of(h, task_id)["can"]["strike"] is True
    shown = data(fail(h, task_id))
    assert shown["can"]["strike"] is True
    data(strike(h, "visible", task=task_id))
    assert task_of(h, task_id)["returned"]["strikes"] == 1
    link_account(h, "hr", "visible")
    assert task_of(h, task_id, "admin hr")["can"]["strike"] is False


# ---- counting --------------------------------------------------------------------------


def test_strikes_count_over_all_houses(h):
    other = second_house(h)
    data(strike(h, "visible"))
    data(strike(h, "visible"))
    # The second house's manager sees the number, though not why.
    assert can_be_given(h, "empty", other) == {"visible": (2, False)}
    refused(strike(h, "visible", "empty", house=other, seen=0), "STRIKES_CHANGED", 409)
    shown = data(strike(h, "visible", "empty", house=other))
    assert [row["count"] for row in shown["banned"]] == [3]
    for account in ("lead", "hr"):
        assert on_strikes(h, "visible", account)[0] == "banned"


def test_another_person_is_not_counted(h):
    add_person(h, "ana")
    ban(h, "visible")
    data(strike(h, "ana"))
    assert (on_strikes(h, "ana")[0], count(h, "ana")) == ("marked", 1)


def test_a_manager_sees_only_people_of_their_houses(h):
    """"empty" runs a house of another team."""
    team = add_team(h, "Other team")
    theirs = make_house(h, "Other house", manager="empty")
    with h.factory() as db:
        db.scalar(
            select(AuctionHouseTeam).where(AuctionHouseTeam.house_id == theirs)
        ).team_id = team
        db.commit()
    add_person(h, "ana", team=team)
    data(strike(h, "visible"))
    data(strike(h, "ana", "empty", house=theirs))
    assert (on_strikes(h, "visible", "empty"), on_strikes(h, "ana", "lead")) == (None, None)
    assert {row["person"]["id"] for row in board(h, "hr")["marked"]} == {
        person_id(h, "visible"), person_id(h, "ana"),
    }  # fmt: skip


def test_another_company_sees_and_changes_nothing(h):
    data(strike(h, "visible"))
    (one,) = strike_rows(h)
    shown = board(h, "foreign")
    assert (shown["give_in"], shown["banned"], shown["marked"]) == ([], [], [])
    assert 400 <= strike(h, "visible", "foreign", seen=1).status_code < 500
    refused(cancel_strike(h, one.id, "foreign"), "STRIKE_NOT_FOUND", 404)
    ban(h, "ana")
    refused(lift(h, "ana", "foreign"), "NOT_BANNED", 409)
    assert [row.lifted_at for row in bans(h)] == [None]
    assert strike_rows(h, "visible", "active")[0].id == one.id


# ---- the number changes ----------------------------------------------------------------


def test_a_lower_limit_bans_nobody_until_the_next_strike(h):
    data(strike(h, "visible"))
    data(strike(h, "visible"))
    company_rule(h, "strikes.ban_at", 2)
    assert (on_strikes(h, "visible")[0], bans(h)) == ("marked", [])
    assert (standing(h)["ban_at"], standing(h)["banned_since"]) == (2, None)
    data(send_bid(h, publish_new(h)["id"]))
    data(strike(h, "visible"))
    assert on_strikes(h, "visible")[0] == "banned"


def test_a_higher_limit_frees_nobody(h):
    ban(h, "visible")
    company_rule(h, "strikes.ban_at", 5)
    assert on_strikes(h, "visible")[0] == "banned"
    refused(send_bid(h, publish_new(h)["id"]), "BANNED", 403)


# ---- one that was a mistake ------------------------------------------------------------


def test_an_admin_cancels_a_strike(h):
    data(strike(h, "visible"))
    data(strike(h, "visible", reason="The other one"))
    first, second = strike_rows(h)
    assert cancel_strike(h, first.id, "lead").status_code == 403
    for reason in ("", "  "):
        assert cancel_strike(h, first.id, reason=reason).status_code == 422
    shown = data(cancel_strike(h, first.id, "hr", reason="Invented mistake"))
    (row,) = shown["marked"]
    assert (row["count"], [one["id"] for one in row["strikes"]]) == (1, [str(second.id)])
    first = strike_rows(h, state="cancelled")[0]
    assert (first.end_reason, first.ended_by_admin_id) == ("Invented mistake", h.admins["hr"].id)
    assert first.ended_at is not None and first.reason == WHY
    refused(cancel_strike(h, first.id), "STRIKE_ENDED", 409)
    refused(cancel_strike(h, nobody()), "STRIKE_NOT_FOUND", 404)
    # It no longer counts: two more are needed.
    data(strike(h, "visible"))
    assert bans(h) == []


def test_with_the_last_one_cancelled_nothing_is_shown(h):
    data(strike(h, "visible"))
    shown = data(cancel_strike(h, strike_rows(h)[0].id))
    assert (shown["banned"], shown["marked"], standing(h)) == ([], [], None)


def test_a_strike_under_a_ban_is_not_cancelled_alone(h):
    ban(h, "visible")
    refused(cancel_strike(h, strike_rows(h)[0].id), "BANNED", 409)
    assert {row.state for row in strike_rows(h)} == {"active"}


def test_nobody_cancels_their_own_strike_or_lifts_their_own_ban(h):
    link_account(h, "hr", "visible")
    data(strike(h, "visible"))
    assert cancel_strike(h, strike_rows(h)[0].id, "hr").status_code == 403
    data(strike(h, "visible"))
    data(strike(h, "visible"))
    assert lift(h, "visible", "hr").status_code == 403
    assert on_strikes(h, "visible", "hr")[1]["can"] == {
        "strike": False, "lift": False, "cancel": False,
    }  # fmt: skip
    assert bans(h)[0].lifted_at is None
    data(lift(h, "visible", "owner"))


# ---- lifting ---------------------------------------------------------------------------


def test_an_admin_lifts_the_ban_and_the_count_starts_again(h):
    data(strike(h, "visible"))
    data(cancel_strike(h, strike_rows(h)[0].id))
    ban(h, "visible")
    assert lift(h, "visible", "lead").status_code == 403
    assert bans(h)[0].lifted_at is None
    shown = data(lift(h, "visible", "hr", note="Invented note"))
    assert (shown["banned"], shown["marked"], standing(h)) == ([], [], None)
    (saved,) = bans(h)
    assert (saved.lifted_by_admin_id, saved.lift_note) == (h.admins["hr"].id, "Invented note")
    assert saved.lifted_at is not None
    # They stay in the history; the one cancelled before stays cancelled.
    assert sorted(row.state for row in strike_rows(h)) == ["cancelled", "reset", "reset", "reset"]
    data(send_bid(h, publish_new(h)["id"]))

    data(strike(h, "visible", seen=0))
    assert (on_strikes(h, "visible")[0], count(h)) == ("marked", 1)
    data(strike(h, "visible"))
    data(strike(h, "visible"))
    assert len(bans(h)) == 2  # a new ban beside the old one


def test_there_is_no_ban_to_lift(h):
    data(strike(h, "visible"))
    refused(lift(h, "visible"), "NOT_BANNED", 409)
    assert count(h) == 1


# ---- who reads the reasons -------------------------------------------------------------


@pytest.fixture()
def two_houses(h):
    """"visible" takes part in both: one strike by "lead" for a task, one by "empty"."""
    other = second_house(h)
    task_id = give(h, title="Secret title")
    data(strike(h, "visible", task=task_id))
    data(strike(h, "visible", "empty", house=other, reason="Said by the other"))
    return other


def lines(h, actor):
    """(reason, hidden, by, has a task, names its house), in the order they were given."""
    row = on_strikes(h, "visible", actor)[1]
    assert row["count"] == 2
    return [
        (one["reason"], one["reason_hidden"], one["by"], one["task"] is not None,
         one["house"] is not None)
        for one in sorted(row["strikes"], key=lambda one: one["at"])
    ]


def test_a_reason_is_the_business_of_the_house_that_gave_it(h, two_houses):
    hidden = (None, True, None, False, False)
    first = (WHY, False, "Fixture lead", True, True)
    second = ("Said by the other", False, "Fixture empty", False, True)
    assert lines(h, "lead") == [first, hidden]
    assert lines(h, "empty") == [hidden, second]
    for secret in (WHY, "Secret title"):
        assert secret not in everything(board(h, "empty"))
    for admin in ("hr", "owner"):
        assert lines(h, admin) == [first, second]


def test_or_of_every_manager_of_the_person(h, two_houses):
    company_rule(h, "strikes.reasons_visible_to", "managers")
    assert lines(h, "lead") == lines(h, "empty") == lines(h, "hr")
    assert [line[0] for line in lines(h, "empty")] == [WHY, "Said by the other"]


def test_the_person_reads_all_of_them(h, two_houses):
    shown = standing(h)
    assert set(shown) == STANDING_KEYS
    assert (shown["count"], shown["ban_at"], shown["banned_since"]) == (2, 3, None)
    assert {one["reason"] for one in shown["strikes"]} == {WHY, "Said by the other"}
    assert not any(one["reason_hidden"] for one in shown["strikes"])
    assert data(tracker(h, "GET", "/status"))["standing"] == shown
    # And nobody else reads anything.
    add_person(h, "ana")
    assert standing(h, "ana") is None
    data(strike(h, "visible"))
    assert standing(h)["banned_since"]


def test_a_task_they_never_worked_on_is_not_named_to_them(h):
    """The manager named it; to the person it is somebody else's work."""
    add_person(h, "ana")
    mine, theirs = give(h, title="Mine"), give(h, title="Quillfeather", employee="ana")
    for task_id in (mine, theirs):
        data(strike(h, "visible", task=task_id))
    shown = standing(h)
    named = [one["task"] and one["task"]["title"] for one in shown["strikes"]]
    assert sorted(named, key=str) == ["Mine", None]
    assert "Quillfeather" not in everything(shown)
    assert "Quillfeather" in everything(board(h))


def test_employees_have_no_strike_page(h):
    data(strike(h, "visible"))
    for side in (portal, tracker):
        assert side(h, "GET", "/strikes").status_code == 404


# ---- notices ---------------------------------------------------------------------------


def test_the_person_and_the_admins_hear_of_a_strike(h):
    data(strike(h, "visible"))
    told = heard(h, "house_strike")
    assert sorted(told) == ["admin hr", "admin owner", "visible"]
    assert WHY in told["visible"][0]
    # Whoever gave it is not told.
    data(strike(h, "visible", "hr"))
    assert {key: len(said) for key, said in heard(h, "house_strike").items()} == {
        "visible": 2, "admin hr": 1, "admin owner": 2,
    }  # fmt: skip


def test_the_last_strike_and_its_ban_are_one_notice(h):
    for _ in range(3):
        data(strike(h, "visible"))
    before, ban_notices = heard(h, "house_strike"), heard(h, "house_ban")
    assert len(before["visible"]) == 2
    assert {key: len(said) for key, said in ban_notices.items()} == {
        "visible": 1, "admin hr": 1, "admin owner": 1,
    }  # fmt: skip
    assert WHY in ban_notices["visible"][0]


def test_everyone_concerned_hears_that_the_ban_was_lifted(h):
    ban(h, "visible")
    data(lift(h, "visible", "hr"))
    assert sorted(heard(h, "house_ban_lifted")) == ["admin owner", "visible"]


def test_who_hears_follows_the_house_that_gave_it(h):
    other = second_house(h)
    rule(h, "notifications.strike", ["managers"])
    rule(h, "notifications.strike", [], owner_id=other)
    data(strike(h, "visible", "hr"))
    data(strike(h, "visible", "empty", house=other))
    assert sorted(heard(h, "house_strike")) == ["admin lead"]


def test_no_notice_tells_a_manager_a_reason_they_may_not_read(h, two_houses):
    """Whoever is told, and however: "empty" may not read what "lead" wrote."""
    rule(h, "notifications.strike", ["holder", "managers", "admins"])
    rule(h, "notifications.strike", ["holder", "managers", "admins"], owner_id=two_houses)
    company_rule(h, "notifications.strike", ["holder", "managers", "admins"])
    data(strike(h, "visible"))  # the third
    data(lift(h, "visible"))
    for kind in ("house_strike", "house_ban", "house_ban_lifted"):
        for said in heard(h, kind).get("admin empty", []):
            assert WHY not in said, kind


def test_the_tracker_shows_a_strike_that_names_no_task(h):
    data(strike(h, "visible"))
    for path in ("/notices", "/notices/list"):
        items = data(tracker(h, "GET", path))["items"]
        assert [item["type"] for item in items] == ["house_strike"], path


# ---- switched off ----------------------------------------------------------------------


def test_while_strikes_are_off_nothing_of_them_is_there(h):
    task_id = give(h)
    ban(h, "visible")
    one = strike_rows(h)[0]
    company_rule(h, "strikes.enabled", False)
    for response in (
        dash(h, "GET", "/strikes", "hr"),
        dash(h, "GET", f"/{h.house}/strikes/people", "hr"),
        strike(h, "visible", "hr"),
        cancel_strike(h, one.id),
        lift(h, "visible"),
    ):
        refused(response, "STRIKES_OFF", 409)
    for account in ("lead", "hr"):
        assert data(dash(h, "GET", "/status", account))["strikes"] is False
    assert standing(h) is None
    assert task_of(h, task_id)["can"]["strike"] is False
    (member,) = data(dash(h, "GET", f"/{h.house}/form"))["members"]
    assert member["banned"] is False
    data(send_bid(h, publish_new(h)["id"]))


def test_switched_on_again_it_is_all_back(h):
    ban(h, "visible")
    lot = publish_new(h)["id"]
    since = standing(h)["banned_since"]
    company_rule(h, "strikes.enabled", False)
    company_rule(h, "strikes.enabled", True)
    assert data(dash(h, "GET", "/status"))["strikes"] is True
    assert (on_strikes(h, "visible")[0], count(h)) == ("banned", 3)
    assert standing(h)["banned_since"] == since
    refused(send_bid(h, lot), "BANNED", 403)


# ---- never by itself -------------------------------------------------------------------


def test_nothing_gives_a_strike_but_a_person(h):
    """A missed deadline, late work, a return, work taken back and an archived task."""
    late = give(h, title="Late")
    dated(h, late, deadline="2020-01-10")
    minute(h, times=3)
    data(hand_in(h, late))
    data(open_ticket(h, late))
    data(fail(h, late))
    failed = give(h, title="Failed twice")
    data(fail(h, failed))
    data(give_to(h, failed, "visible"))
    data(fail(h, failed))
    archive(h, give(h, title="Archived"))
    minute(h)
    assert strike_rows(h) == [] and bans(h) == []
    assert (standing(h), board(h, "hr")["marked"], heard(h, "house_strike")) == (None, [], {})


def test_a_strike_changes_nothing_about_the_work_they_hold(h):
    add_person(h, "ana")
    task_id = give(h)
    share(h, task_id, "ana", 30)
    before = task_of(h, task_id)
    data(strike(h, "visible", task=task_id))
    data(strike(h, "visible", task=task_id))
    data(strike(h, "visible", task=task_id))
    after = task_of(h, task_id)
    aside = {"can": None, "activity": None}
    assert {**after, **aside} == {**before, **aside}
    assert (held_by(h, task_id), award_row(h, task_id).agreed_points) == ("visible", 55)


def test_an_archived_task_leaves_its_strike(h):
    task_id = give(h)
    data(strike(h, "visible", task=task_id))
    data(run(h, task_id, "archive", reason="Invented"))
    assert count(h) == 1 and standing(h)["count"] == 1
