"""Spec 023 M3: a house where a helper sees only their own share (contract-m3.md, "Shares").

Every answer "ana" can read is searched for the id and the name of the other helper, "ben".
"""

# ruff: noqa: F811 - ``h`` and ``work`` are imported and used as fixtures
from auction_world import (
    accept,
    answer_share,
    change_rule,
    everything,
    fix,
    hand_in,
    offer,
    offer_on,
    on_ticket,
    open_ticket,
    person_id,
    review,
    set_shares,
    share,
    task_of,
    tracker,
)
from test_auction_shares import board, work  # noqa: F401 - ``work`` is a fixture
from test_auction_tasks import h, portal, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401


def everything_ana_reads(h, task_id):
    """Every employee answer that could hold a share, on both sides, notices included."""
    paths = ["/offers", "/work", f"/work?house_id={h.house}", "/status", "/points", "/reviews",
             "/auctions", f"/tasks/{task_id}", f"/place/{task_id}"]  # fmt: skip
    answers = {path: portal(h, "GET", path, key="ana").json() for path in paths}
    for path in (*paths, "/notices", "/notices/list"):
        answers[f"tracker {path}"] = tracker(h, "GET", path, "ana").json()
    return answers


def assert_hidden(h, task_id):
    for path, answer in everything_ana_reads(h, task_id).items():
        text = everything(answer)
        assert person_id(h, "ben") not in text, path
        assert "Barnaby Oxtail" not in text, path


def assert_only_own(h, shares):
    assert (shares["hidden"], shares["owner"]) == (True, None)
    assert [one["person"]["id"] for one in shares["helpers"]] == [person_id(h, "ana")]


def test_a_hidden_share_of_another_helper_is_never_sent(h, work):
    rule(h, "helpers.see_all_shares", False)
    data(offer(h, work, "ben", 20))
    data(offer(h, work, "ana", 30))
    assert_only_own(h, offer_on(h, work, "ana")["shares"])
    assert_hidden(h, work)  # both offered
    data(answer_share(h, work, "ben"))
    answered = data(answer_share(h, work, "ana"))
    assert person_id(h, "ben") not in everything(answered)
    assert_only_own(h, task_of(h, work, "ana")["shares"])
    assert_hidden(h, work)  # both in force
    path = f"/tasks/{work}/comments"
    tag = {"body": "Question", "mention": "e:" + person_id(h, "ben")}
    assert portal(h, "POST", path, key="ana", json=tag).status_code == 422
    data(portal(h, "POST", path, key="visible", json=tag))
    assert_hidden(h, work)  # even a lead's mention cannot expose a hidden helper
    data(set_shares(h, work, {"ana": 25, "ben": 21}))
    assert_hidden(h, work)  # changed by a manager
    data(hand_in(h, work))
    assert_hidden(h, work)  # in review
    data(open_ticket(h, work))
    assert_hidden(h, work)  # returned
    data(fix(h, work))
    data(hand_in(h, work))
    data(on_ticket(h, work, "close"))
    data(accept(h, work))
    # Ambiguous: ``Posted.payouts`` is not named by the rule, but it holds the same shares.
    assert_hidden(h, work)
    assert_only_own(h, task_of(h, work, "ana")["shares"])


def test_the_holder_and_the_managers_always_see_every_share(h, work):
    rule(h, "helpers.see_all_shares", False)
    for key, percent in (("ana", 30), ("ben", 20)):
        share(h, work, key, percent)
    data(hand_in(h, work))
    for shares in (
        board(h, work)["shares"], task_of(h, work, "visible")["shares"],
        task_of(h, work)["shares"], review(h, work)["shares"],
    ):  # fmt: skip
        assert (shares["hidden"], shares["owner"]["percent"]) == (False, 50)
        assert {one["person"]["id"] for one in shares["helpers"]} == {
            person_id(h, "ana"), person_id(h, "ben"),
        }  # fmt: skip


def test_the_rule_follows_the_house_at_the_moment_of_reading(h, work):
    rule(h, "helpers.see_all_shares", False)
    for key in ("ana", "ben"):
        share(h, work, key, 10)
    assert_only_own(h, task_of(h, work, "ana")["shares"])
    change_rule(h, "helpers.see_all_shares", True)
    shares = task_of(h, work, "ana")["shares"]
    assert (shares["hidden"], len(shares["helpers"])) == (False, 2)
