"""The table of the rules: one check for each key of the catalogue (spec 023, principle 1). Holds no tests;
``test_auction_settings_effect.py`` runs every check at every level the key allows. How to read a check
is in ``auction_setting_probes.py``. Expected results are written by hand from the contracts.
"""

from auction_setting_probes import (
    ADMINS,
    DUE,
    EVERYONE,
    LEAD,
    TWO_FILES,
    TWO_MB,
    Check,
    about_to_close,
    accepted,
    accepted_by_hr,
    after_a_ticket,
    agreed_as_asked,
    agreed,
    ana_first,
    ana_is_asked,
    asks_twice,
    asks_while_banned,
    ana_may_bid,
    answered_by_ana,
    average_of_three,
    band_at,
    banned_after_one,
    banned_bidder_wins,
    bid_field,
    bid_on_the_whole,
    bid_with,
    blocked_by_hr,
    by_holder,
    code,
    columns,
    comment_by_hr,
    compared_with,
    count_shown,
    creative_text,
    dearer_wins,
    delivered,
    depends,
    failed_silently,
    field,
    finished_five_days_ago,
    follows_the_tracker,
    cards_drawn_of_seven,
    form_field,
    half_offered,
    half_points,
    hand_in_with,
    hears,
    hours_open,
    limited,
    lot_size,
    made_routine,
    manager_bids,
    metric,
    moved_to,
    next_while_unfinished,
    notice,
    offered,
    offered_to_ana,
    on_the_form,
    one_unfinished,
    open_tasks_shown,
    opened,
    opens,
    others_hidden,
    over_the_limit,
    published,
    published_as,
    reads_everyone,
    reason_from_another_house,
    reminded,
    results,
    reviewer_sees,
    scored,
    second_helper,
    second_task,
    silent_about_fewer,
    soon,
    strike_heard,
    struck,
    taken_back_by_hr,
    ticket_by_hr,
    ticket_opened,
    time_is_up,
    waits_for_ana,
    withdrawn,
    work,
    request_answers_heard,
    request_heard,
    request_sent,
    worked_on_while_waiting,
)
from auction_world import auction, bulk, offer, split
from test_auction_tasks import new, payload, send_task

# ---- one check for each key ------------------------------------------------------------


YES, NO = (True, True), (False, False)

CHECKS: dict[str, Check] = {
    "task_form.description": form_field(description="Invented"),
    "task_form.attachments": form_field(files=TWO_FILES),
    "task_form.metrics": form_field(metrics=[{"metric_id": "m1", "score": 3}]),
    "task_form.deadline": form_field(deadline=DUE),
    "task_form.priority": form_field(priority="high"),
    "task_form.labels": form_field(labels=["invented"]),
    "task_form.estimate": form_field(estimated_minutes=30),
    "task_form.checklist": form_field(checklist=["Step"]),
    "task_form.dependencies": field(depends),
    "metrics.list": Check(
        scored,
        (
            (metric("walnut", "Walnut"), ("ok", "UNKNOWN_METRIC")),
            (metric("maple", "Maple"), ("UNKNOWN_METRIC", "ok")),
        ),
    ),
    "points.use_minimum": limited("min_points", "max_points"),
    "points.use_maximum": limited("max_points", "min_points"),
    "points.precision": Check(half_points, (("whole", "POINTS_PRECISION"), ("half", "ok"))),
    "deadline.negotiable": Check(
        lambda h, own: auction(h, published(h, own, deadline=DUE))["negotiable"], (YES, NO)
    ),
    "auction.length_hours": Check(hours_open, ((5, 5), (7, 7))),
    "auction.audience": Check(ana_may_bid, (("house", True), ("people", False))),
    "auction.managers_may_bid": Check(
        manager_bids, ((False, "AUCTION_NOT_FOUND"), (True, "ok"))
    ),
    "auction.show_bidder_count": Check(count_shown, ((True, 1), (False, None))),
    "auction.allow_withdrawal": Check(withdrawn, (YES, NO)),
    "auction.close_reminder_hours": Check(reminded, ((None, False), (3, True), (1, False))),
    "auction.closing_soon_hours": Check(soon, ((3, (3, 0)), (9, (9, 1)))),
    "bid_form.deadline": bid_field(proposed_deadline="2031-01-08", deadline_reason="Invented"),
    "bid_form.text": bid_field(proposal="Invented"),
    "bid_form.link": bid_field(link="https://example.invalid/a"),
    "bid_form.files": bid_field(files=TWO_FILES),
    "bid_form.max_files": Check(bid_with(TWO_FILES), ((1, "TOO_MANY_FILES"), (2, "ok"))),
    "bid_form.max_file_mb": Check(bid_with(TWO_MB), ((1, "ATTACHMENT_TOO_LARGE"), (2, "ok"))),
    "award.reason_for_non_lowest": Check(
        dearer_wins, ((True, "CHOICE_REASON_REQUIRED"), (False, "ok"))
    ),
    "award.show_open_tasks": Check(open_tasks_shown, ((True, 1), (False, None))),
    "work.max_open_tasks": Check(
        second_task, ((1, "LIMIT_REASON_REQUIRED"), (2, "ok"), (None, "ok"))
    ),
    "work.limit_action": Check(over_the_limit, (("warn", "ok"), ("block", "OPEN_TASK_LIMIT"))),
    "assignment.direct": Check(
        lambda h, own: code(send_task(h, payload(h, task_settings=own))),
        ((True, "ok"), (False, "DIRECT_ASSIGNMENT_OFF")),
    ),
    "work.holder_edits_checklist": Check(by_holder("checklist", {"title": "Added"}), (YES, NO)),
    "work.holder_can_block": Check(by_holder("block", {"reason": "Invented"}), (YES, NO)),
    "work.dependencies_block_start": Check(
        moved_to("c3", depends_on=one_unfinished),
        ((False, "ok"), (True, "WAITING_FOR_DEPENDENCIES")),
    ),
    "helpers.allowed": Check(
        lambda h, own: code(offer(h, work(h, own), "ana", 30)),
        ((True, "ok"), (False, "HELPERS_OFF")),
    ),
    "helpers.must_accept": Check(offered, ((True, {}), (False, {"ana": 30}))),
    "helpers.manager_approves": Check(agreed, ((False, {"ana": 30}), (True, {}))),
    "helpers.max_people": Check(second_helper, ((1, "TOO_MANY_HELPERS"), (2, "ok"), (None, "ok"))),
    "helpers.keep_percent": Check(half_offered, ((10, "ok"), (60, "SHARES_TOO_LARGE"))),
    "helpers.see_all_shares": Check(others_hidden, ((True, False), (False, True))),
    "acceptance.steps": Check(ana_is_asked, (([], 0), (ana_first, 1))),
    "acceptance.documentation": delivered(note="Invented"),
    "acceptance.max_files": Check(hand_in_with(TWO_FILES), ((1, "TOO_MANY_FILES"), (2, "ok"))),
    "acceptance.max_file_mb": Check(hand_in_with(TWO_MB), ((1, "ATTACHMENT_TOO_LARGE"), (2, "ok"))),
    "acceptance.show_time": Check(reviewer_sees("time"), (YES, NO)),
    "acceptance.show_screenshots": Check(reviewer_sees("screenshots"), (YES, NO)),
    "acceptance.employee_screenshots": Check(reviewer_sees("screenshots", "ana"), (NO, YES)),
    "tickets.enabled": Check(ticket_opened, ((True, "ok"), (False, "TICKETS_OFF"))),
    "acceptance.after_ticket": Check(after_a_ticket, (("resume", True), ("restart", False))),
    "bonus.enabled": Check(
        accepted(bonus_percent=10, bonus_reason="Invented"),
        ((True, "ok"), (False, "BONUS_TOO_LARGE")),
    ),
    "bonus.max_percent": Check(
        accepted(bonus_percent=10, bonus_reason="Invented"), ((9, "BONUS_TOO_LARGE"), (10, "ok"))
    ),
    "bonus.reason_required": Check(
        accepted(bonus_percent=10), ((True, "BONUS_REASON_REQUIRED"), (False, "ok"))
    ),
    "creativity.mode": Check(
        creative_text,
        (
            ("off", ("FIELD_HIDDEN", "ok")),
            ("required", ("ok", "FIELD_REQUIRED")),
            ("optional", ("ok", "ok")),
        ),
    ),
    "bulk.allowed": Check(published_as(bulk), ((True, "ok"), (False, "KIND_OFF"))),
    "bulk.unit_name": Check(
        on_the_form("bulk.unit_name"),
        (({"en": "maps", "ar": ""},) * 2, ({"en": "songs", "ar": ""},) * 2),
    ),
    "bulk.min_quantity": Check(on_the_form("bulk.min_quantity"), ((5, 5), (20, 20))),
    "bulk.max_quantity": Check(on_the_form("bulk.max_quantity"), ((500, 500), (800, 800))),
    "bulk.award_fewer": Check(
        silent_about_fewer, (("asked", "FIELD_REQUIRED"), ("never", "ok"), ("always", "ok"))
    ),
    "bulk.relist_lot": Check(lot_size, ((None, None), (100, 100))),
    "split.allowed": Check(published_as(split), ((True, "ok"), (False, "KIND_OFF"))),
    "split.whole_bids": Check(bid_on_the_whole, ((True, "ok"), (False, "BID_KIND"))),
    "routine.allowed": Check(made_routine, ((True, "ok"), (False, "KIND_OFF"))),
    "routine.overlap": Check(
        next_while_unfinished, (("warn", "ok"), ("block", "VERSION_UNFINISHED"))
    ),
    "strikes.enabled": Check(struck(), ((True, "ok"), (False, "STRIKES_OFF"))),
    "strikes.ban_at": Check(banned_after_one, ((1, True), (2, False))),
    "strikes.who_gives": Check(struck("lead"), (("managers", "ok"), ("admins", "ADMINS_ONLY"))),
    "strikes.reason_required": Check(
        struck(reason=None), ((True, "FIELD_REQUIRED"), (False, "ok"))
    ),
    "strikes.open_bids": Check(
        banned_bidder_wins, (("set_aside", "BIDDER_BANNED"), ("count", "ok"))
    ),
    "strikes.reasons_visible_to": Check(
        reason_from_another_house, (("house", True), ("managers", False))
    ),
    "failure.reason_required": Check(failed_silently, ((True, "FIELD_REQUIRED"), (False, "ok"))),
    "notifications.auction_opened": notice(
        hears("house_auction_opened", opened), bidders=EVERYONE, managers=LEAD
    ),
    "notifications.auction_closing": notice(
        hears("house_auction_closing", about_to_close), bidders=EVERYONE, managers=LEAD
    ),
    "notifications.auction_closed": notice(
        hears("house_auction_closed", time_is_up), managers=LEAD, admins=ADMINS
    ),
    "notifications.result": notice(results, entrants=["ana", "visible"], managers=LEAD),
    "notifications.assigned": notice(
        hears("house_assigned", lambda h: new(h, actor="hr")), holder=["visible"], managers=LEAD
    ),
    "notifications.share_offered": notice(
        hears("house_share_offered", offered_to_ana), helpers=["ana"], managers=LEAD
    ),
    "notifications.share_answered": notice(
        hears("house_share_answered", answered_by_ana), holder=["visible"], managers=LEAD
    ),
    "notifications.review_waiting": notice(
        hears("house_review_waiting", waits_for_ana), acceptors=["ana"], managers=LEAD
    ),
    # Nobody is named to accept, so the acceptors are the managers of the house.
    "notifications.ticket": notice(
        hears("house_ticket", ticket_by_hr),
        holder=["visible"], helpers=["ana"], acceptors=LEAD, managers=LEAD,
    ),  # fmt: skip
    "notifications.accepted": notice(
        hears("house_work_accepted", accepted_by_hr),
        holder=["visible"], helpers=["ana"], managers=LEAD,
    ),  # fmt: skip
    "notifications.returned": notice(
        hears("house_work_returned", taken_back_by_hr),
        holder=["visible"], helpers=["ana"], managers=LEAD,
    ),  # fmt: skip
    "notifications.strike": notice(
        strike_heard, holder=["visible"], managers=LEAD, admins=["admin owner"]
    ),
    "notifications.comment": notice(
        hears("house_comment", comment_by_hr), holder=["visible"], helpers=["ana"], managers=LEAD
    ),
    "notifications.blocked": notice(
        hears("house_blocked", blocked_by_hr),
        holder=["visible"], managers=LEAD, admins=["admin owner"],
    ),  # fmt: skip
    "notifications.requested": notice(request_heard, managers=LEAD, admins=ADMINS),
    "notifications.request_answered": notice(
        request_answers_heard, holder=["visible"], managers=LEAD
    ),
    "requests.allowed": Check(request_sent, ((True, "ok"), (False, "REQUESTS_OFF"))),
    "requests.employee_accepts": Check(
        agreed_as_asked, (("changed", "agreed"), ("always", "offered"))
    ),
    "requests.track_while_waiting": Check(
        worked_on_while_waiting, ((True, "ok"), (False, "TASK_NOT_FOUND"))
    ),
    "requests.max_waiting": Check(asks_twice, ((None, "ok"), (1, "REQUEST_LIMIT"), (2, "ok"))),
    "requests.banned_may_request": Check(
        asks_while_banned, ((True, "ok"), (False, "BANNED_FROM_ASKING"))
    ),
    "board.columns": Check(
        moved_to("testing"), ((columns(), "COLUMN_NOT_FOUND"), (columns("testing"), "ok"))
    ),
    "board.follow_working_on": Check(follows_the_tracker, ((True, "working"), (False, "held"))),
    "board.column_cards": Check(cards_drawn_of_seven, ((5, 5), (6, 6), (10, 7))),
    "board.done_days": Check(finished_five_days_ago, ((2, False), (10, True), (None, True))),
    "leaderboard.visible_to": Check(opens("/leaderboard"), (("everyone", True), ("managers", False))),
    "statistics.visible_to": Check(reads_everyone, (("managers", False), ("everyone", True))),
    "statistics.own": Check(opens("/statistics"), (YES, NO)),
    # 50/55 of 100 and 5/55 of 10, or 220 over the three with points.
    "statistics.average": Check(compared_with, (("house", 91.82), ("company", 73.33))),
    "statistics.average_over": Check(average_of_three, (("with_points", 45), ("everyone", 30))),
    "statistics.far_above": Check(band_at(150), ((130, "far_above"), (160, "above"))),
    "statistics.above": Check(band_at(120), ((110, "above"), (140, "on"))),
    "statistics.below": Check(band_at(80), ((50, "on"), (90, "below"))),
}

# The server checks nothing about these: it stores them and the screen fills in a form with them. What
# the manager then sends is what counts (contract-m4.md, "Publishing"), so only a screen can fail them.
SCREEN_ONLY = frozenset(
    {"bulk.unit_name", "bulk.min_quantity", "bulk.max_quantity", "bulk.relist_lot"}
)
