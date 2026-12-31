"""What a person does to see a rule at work (spec 023, principle 1). Holds no tests; the table of
``auction_setting_checks.py`` says what must happen for each value of each rule.

A check is a probe and its cases. The probe does something a person would do and returns what happened;
a case is a value of the rule and what must happen then, written by hand from the contracts. ``own`` are
rules for the one task the probe makes: they reach the server with it, as "this task only" does.

People: "visible", "ana" and "ben" are in the house, "lead" manages it, "hr" and "owner" are admins.
Invented people only.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from auction_points_world import HR, MARCH, page, paid, row_of, statistics
from auction_request_world import answered, asked, chooses, says_yes, wish
from auction_routine_world import dated, follows, make_routine, start
from auction_strike_world import ban, bans, fail, heard, on_strikes, second_house, strike
from auction_world import (
    accept,
    acceptors,
    ask,
    auction,
    auctions,
    award,
    bid_of,
    bid_units,
    bulk,
    close,
    closes_in,
    comparison,
    finish_piece,
    fix,
    hand_in,
    in_days,
    in_force,
    link_account,
    lot,
    lot_of,
    minute,
    moment,
    offer,
    on_board,
    on_ticket,
    open_ticket,
    person_id,
    publish_new,
    review,
    run,
    send_bid,
    share,
    split,
    task_of,
    terms,
    told,
    withdraw,
)
from test_auction_tasks import dash, new, payload, portal, rule, send_task
from test_hci_foundation import data
from app.models import Employee
from app.services import auction_tracking

DUE = "2031-01-10"
TWO_FILES = [(f"{name}.txt", b"invented", "text/plain") for name in ("one", "two")]
TWO_MB = [("large.txt", b"x" * (2 * 1024 * 1024), "text/plain")]


@dataclass(frozen=True)
class Check:
    probe: Callable[[Any, dict[str, Any]], Any]
    # (value, what happens). The first two are also set against each other on every level.
    cases: tuple[tuple[Any, Any], ...]


def code(response):
    """ "ok", or why not."""
    return "ok" if response.status_code < 400 else response.json()["error"]["code"]


def work(h, own, **task):
    """Given to "visible" for 55 points; its id."""
    return new(h, points=55, task_settings=own, **task)["id"]


def published(h, own, **task):
    return publish_new(h, task_settings=own, **task)["id"]


def handed(h, own, **task):
    task_id = work(h, own, **task)
    data(hand_in(h, task_id))
    return task_id


# ---- the task form ---------------------------------------------------------------------


def form_field(**filled):
    """With the field, and without it."""

    def probe(h, own):
        files = filled.get("files", ())
        body = {name: value for name, value in filled.items() if name != "files"}
        return (
            code(send_task(h, payload(h, task_settings=own, **body), files=files)),
            code(send_task(h, payload(h, task_settings=own))),
        )

    return field(probe)


def field(probe):
    """The two ends of a rule about a field: hidden and required."""
    return Check(
        probe,
        (
            ("off", ("FIELD_HIDDEN", "ok")),
            ("required", ("ok", "FIELD_REQUIRED")),
            ("shown", ("ok", "ok")),
        ),
    )


def depends(h, own):
    """The task it waits for is made by the database: the rule is already in force."""
    from app.models import Task

    with h.factory() as db:
        first = Task(
            company_id=h.company_id, house_id=h.house, name="First", status="active", stage="held",
            assignee_employee_id=h.employees["ana"].id,
        )  # fmt: skip
        db.add(first)
        db.commit()
        needed = str(first.id)
    return (
        code(send_task(h, payload(h, task_settings=own, depends_on=[needed]))),
        code(send_task(h, payload(h, task_settings=own))),
    )


def metric(name, word):
    return [{"id": name, "name": {"en": word, "ar": ""}, "active": True}]


def scored(h, own):
    """A score for the first metric, then for the second."""
    return tuple(
        code(send_task(h, payload(h, task_settings=own, metrics=[{"metric_id": one, "score": 3}])))
        for one in ("walnut", "maple")
    )


# ---- publishing and bidding ------------------------------------------------------------


def limited(name, other):
    """Published with this limit, and with only the other one."""

    def probe(h, own):
        whole = terms()
        return tuple(
            code(send_task(h, lot(auction=sent, task_settings=own)))
            for sent in (whole, {other: whole[other]})
        )

    return Check(
        probe, ((True, ("ok", "FIELD_REQUIRED")), (False, ("FIELD_HIDDEN", "ok")))
    )


def half_points(h, own):
    return code(send_task(h, payload(h, points=12.5, task_settings=own)))


def hours_open(h, own):
    shown = comparison(h, published(h, own))["auction"]
    return (moment(shown["closes_at"]) - moment(shown["opens_at"])).total_seconds() / 3600


def ana_may_bid(h, own):
    """The manager names "visible" and leaves the audience to the rule."""
    terms_ = terms(employee_ids=[person_id(h, "visible")])
    published(h, own, auction=terms_)
    return len(auctions(h, "ana")["open"]) == 1


def manager_bids(h, own):
    link_account(h, "lead", "ana")
    return code(send_bid(h, published(h, own), "ana"))


def count_shown(h, own):
    task_id = published(h, own)
    data(send_bid(h, task_id, "ana"))
    return auction(h, task_id)["bidder_count"]


def withdrawn(h, own):
    task_id = published(h, own)
    data(send_bid(h, task_id))
    return withdraw(h, task_id).status_code < 400


def reminded(h, own):
    """Two hours before the end."""
    closes_in(h, published(h, own), timedelta(hours=2))
    minute(h)
    return told(h, "house_auction_closing") != []


def soon(h, own):
    """Five hours before the end: what the bidder's clock follows, and the count of the house."""
    task_id = published(h, own)
    closes_in(h, task_id, timedelta(hours=5))
    summary = data(dash(h, "GET", "", "lead"))["summary"]
    return auction(h, task_id)["closing_soon_hours"], summary["closing_soon"]


def bid_field(**filled):
    """A bid with the field, and one without it."""

    def probe(h, own):
        task_id = published(h, own, deadline=DUE)
        return code(send_bid(h, task_id, "visible", **filled)), code(send_bid(h, task_id, "ana"))

    return field(probe)


def bid_with(files):
    return lambda h, own: code(send_bid(h, published(h, own), files=files))


# ---- awarding --------------------------------------------------------------------------


def dearer_wins(h, own):
    task_id = published(h, own)
    data(send_bid(h, task_id, "ana", 20))
    data(send_bid(h, task_id, "visible", 30))
    close(h, task_id)
    return code(award(h, task_id, "visible"))


def open_tasks_shown(h, own):
    work(h, {})
    task_id = published(h, own)
    data(send_bid(h, task_id))
    return bid_of(h, task_id, "visible")["open_tasks"]


def second_task(h, own):
    work(h, {})
    return code(send_task(h, payload(h, task_settings=own)))


def over_the_limit(h, own):
    """With a reason written."""
    rule(h, "work.max_open_tasks", 1)
    work(h, {})
    return code(send_task(h, payload(h, task_settings=own, over_limit_reason="Invented")))


def follows_the_tracker(h, own):
    """Chosen in the tracker. The HTTP half is in ``test_auction_tracking.py``."""
    task_id = work(h, own)
    with h.factory() as db:
        person = db.get(Employee, h.employees["visible"].id)
        auction_tracking.task_selected(db, person, UUID(task_id))
        db.commit()
    return task_of(h, task_id)["meaning"]


def by_holder(path, body):
    return lambda h, own: (
        portal(h, "POST", f"/tasks/{work(h, own)}/{path}", json=body).status_code < 400
    )


def moved_to(column, **task):
    def probe(h, own):
        more = {name: value(h) for name, value in task.items()}
        path = f"/tasks/{work(h, own, **more)}/move"
        return code(portal(h, "POST", path, json={"column_id": column}))

    return probe


def one_unfinished(h):
    return [new(h, "First", "ana")["id"]]


# ---- helpers ---------------------------------------------------------------------------


def offered(h, own):
    task_id = work(h, own)
    data(offer(h, task_id, "ana", 30))
    return in_force(h, task_id)


def agreed(h, own):
    task_id = work(h, own)
    share(h, task_id, "ana", 30)
    return in_force(h, task_id)


def second_helper(h, own):
    task_id = work(h, own)
    share(h, task_id, "ana", 5)
    return code(offer(h, task_id, "ben", 5))


def half_offered(h, own):
    return code(offer(h, work(h, own), "ana", 50))


def others_hidden(h, own):
    task_id = work(h, own)
    for key in ("ana", "ben"):
        share(h, task_id, key, 10)
    return task_of(h, task_id, "ana")["shares"]["hidden"]


# ---- delivery and acceptance -----------------------------------------------------------


def ana_first(h):
    return [f"employee:{person_id(h, 'ana')}"]


def ana_is_asked(h, own):
    handed(h, own)
    return len(data(ask(h, "ana", "GET", "/reviews"))["items"])


def delivered(**filled):
    """Handed in with the field, and without it."""

    def probe(h, own):
        return tuple(code(hand_in(h, work(h, own), **sent)) for sent in (filled, {"note": None}))

    return field(probe)


def creative_text(h, own):
    return tuple(code(hand_in(h, work(h, own), creativity=text)) for text in ("Invented", None))


def hand_in_with(files):
    return lambda h, own: code(hand_in(h, work(h, own), files=files))


def reviewer_sees(what, who="admin lead"):
    def probe(h, own):
        if who == "ana":
            acceptors(h, "ana")
        return review(h, handed(h, own), who)[what] is not None

    return probe


def ticket_opened(h, own):
    return code(open_ticket(h, handed(h, own)))


def after_a_ticket(h, own):
    """"ana" accepts, the manager opens a ticket, it is fixed: may the manager accept at once?"""
    acceptors(h, "ana")
    task_id = handed(h, own)
    data(accept(h, task_id, "ana"))
    data(open_ticket(h, task_id))
    data(fix(h, task_id))
    data(on_ticket(h, task_id, "close"))
    data(hand_in(h, task_id))
    return accept(h, task_id).status_code < 400


def accepted(**bonus):
    return lambda h, own: code(accept(h, handed(h, own), **bonus))


# ---- bulk, split and routine -----------------------------------------------------------


def published_as(auction_):
    return lambda h, own: code(send_task(h, lot(auction=auction_(), task_settings=own)))


def on_the_form(key):
    """Only the screen uses it, to fill in the form. The server's part is to send it."""

    def probe(h, own):
        params = {"task_id": work(h, own)} if own else None
        return data(dash(h, "GET", f"/{h.house}/form", params=params))["settings"][key]

    return probe


def lot_size(h, own):
    """Only the screen uses it, to fill in the lot size. The server's part is to send it."""
    return lot_of(h, published(h, own, auction=bulk()))["rules"]["relist_lot"]


def silent_about_fewer(h, own):
    task_id = published(h, own, auction=bulk())
    return code(bid_units(h, task_id, "ana", 100, 0.4, take_fewer=None))


def bid_on_the_whole(h, own):
    return code(send_bid(h, published(h, own, auction=split()), "ana", 60))


def made_routine(h, own):
    return code(make_routine(h, work(h, own)))


def next_while_unfinished(h, own):
    _task_id, routine_id = start(h)
    body = lot("Photos", next_version=follows(routine_id, 2), task_settings=own)
    return code(send_task(h, body))


# ---- failure, strikes and bans ---------------------------------------------------------


def failed_silently(h, own):
    return code(fail(h, work(h, own), reason=None))


def struck(actor="hr", **sent):
    return lambda h, own: code(strike(h, "visible", actor, **sent))


def banned_after_one(h, own):
    data(strike(h, "visible", "hr"))
    return len(bans(h, "visible")) == 1


def banned_bidder_wins(h, own):
    task_id = published(h, own)
    data(send_bid(h, task_id, "visible", 20))
    close(h, task_id)
    ban(h, "visible")
    return code(award(h, task_id, "visible"))


def reason_from_another_house(h, own):
    data(strike(h, "visible", "empty", house=second_house(h)))
    (line,) = on_strikes(h, "visible")[1]["strikes"]
    return line["reason_hidden"]


# ---- requests for work ------------------------------------------------------------------


def request_sent(h, own):
    return code(asked(h))


def asks_twice(h, own):
    wish(h)
    return code(asked(h, title="Second invented wish"))


def asks_while_banned(h, own):
    ban(h, "visible")
    return code(asked(h))


def agreed_as_asked(h, own):
    return data(answered(h, wish(h)))["state"]


def worked_on_while_waiting(h, own):
    return code(chooses(h, wish(h)))


def request_heard(h, own):
    wish(h)
    return told(h, "house_requested")


def request_answers_heard(h, own):
    """The answer, by "hr", and then the employee's yes to it."""
    task_id = wish(h)
    data(answered(h, task_id, "hr", points=30))
    data(says_yes(h, task_id))
    return sorted(told(h, "house_request_offered") + told(h, "house_request_accepted"))


# ---- notices: "hr" or a colleague acts, so that the manager hears it -----------------------


EVERYONE = ["ana", "ben", "visible"]
LEAD, ADMINS = ["admin lead"], ["admin hr", "admin owner"]


def notice(probe, **groups):
    """Nobody chosen, then each group alone: exactly these people hear it."""
    return Check(probe, (([], []), *(([role], people) for role, people in groups.items())))


def hears(kind, act):
    def probe(h, own):
        act(h)
        return told(h, kind)

    return probe


def opened(h):
    data(send_task(h, lot(), actor="hr"), 201)


def about_to_close(h):
    closes_in(h, published(h, {}), timedelta(minutes=30))
    minute(h)


def time_is_up(h):
    closes_in(h, published(h, {}), -timedelta(minutes=1))
    minute(h)


def results(h, own):
    task_id = published(h, own)
    data(send_bid(h, task_id, "visible", 20))
    data(send_bid(h, task_id, "ana", 30))
    close(h, task_id)
    data(run(h, task_id, "award", "hr", bid_id=bid_of(h, task_id, "visible")["id"]))
    return sorted(told(h, "house_bid_won") + told(h, "house_bid_lost"))


def offered_to_ana(h):
    data(offer(h, work(h, {}), "ana", 30))


def answered_by_ana(h):
    share(h, work(h, {}), "ana", 30)


def waits_for_ana(h):
    acceptors(h, "ana")
    handed(h, {})


def helped(h):
    task_id = work(h, {})
    share(h, task_id, "ana", 30)
    return task_id


def ticket_by_hr(h):
    task_id = helped(h)
    data(hand_in(h, task_id))
    data(open_ticket(h, task_id, "admin hr"))


def accepted_by_hr(h):
    task_id = helped(h)
    data(hand_in(h, task_id))
    data(accept(h, task_id, "admin hr"))


def taken_back_by_hr(h):
    data(fail(h, helped(h), "hr"))


def comment_by_hr(h):
    data(dash(h, "POST", f"/tasks/{helped(h)}/comments", "hr", json={"body": "Invented"}))


def blocked_by_hr(h):
    data(dash(h, "POST", f"/tasks/{work(h, {})}/block", "hr", json={"reason": "Invented"}))


def strike_heard(h, own):
    data(strike(h, "visible", "hr"))
    return sorted(heard(h, "house_strike"))


# ---- the board -------------------------------------------------------------------------


def columns(*extra):
    names = ("auction", "held", "working", "submitted", "review", "done")
    listed = [
        {"id": f"c{number}", "name": {"en": meaning, "ar": ""}, "meaning": meaning}
        for number, meaning in enumerate(names, start=1)
    ]
    return [*listed, *({"id": one, "name": {"en": one, "ar": ""}, "meaning": "working"} for one in extra)]


def cards_drawn_of_seven(h, own):
    for _ in range(7):
        work(h, own)
    return len(on_board(h))


def finished_five_days_ago(h, own):
    task_id = work(h, own)
    finish_piece(h, task_id, "visible")
    dated(h, task_id, posted=moment(in_days(-5)).strftime("%Y-%m-%d %H:%M"))
    return task_id in on_board(h)


# ---- leaderboard and statistics --------------------------------------------------------


def opens(path):
    def probe(h, own):
        paid(h, "ana", 5)
        return page(h, path, "visible", MARCH, h.house).status_code == 200

    return probe


def reads_everyone(h, own):
    return data(portal(h, "GET", "/status"))["statistics_all"]


def compared_with(h, own):
    """Here visible 50 and ana 150, there visible 5 and ben 15. The average beside "visible"."""
    other = second_house(h)
    for key, points, house in (
        ("visible", 50, h.house), ("ana", 150, h.house), ("visible", 5, other), ("ben", 15, other),
    ):  # fmt: skip
        paid(h, key, points, house=house)
    return row_of(h, statistics(h, HR), "visible")["average"]


def average_of_three(h, own):
    """60 and 30, and "ben" with nothing."""
    paid(h, "visible", 60)
    paid(h, "ana", 30)
    return statistics(h, house=h.house)["totals"]["average"]


def band_at(mine):
    """The two make 200, so the average is 100 and the points are the percent."""

    def probe(h, own):
        paid(h, "visible", mine)
        paid(h, "ana", 200 - mine)
        return row_of(h, statistics(h, house=h.house), "visible")["band"]

    return probe
