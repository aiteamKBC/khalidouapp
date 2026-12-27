"""Spec 023 M3: handing work in, the steps it goes through and where the card stands
(contract-m3.md, "Handing in").

"visible" holds the work and house manager "lead" accepts last. Expected answers are written by
hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import UTC, datetime, timedelta
from uuid import UUID


from auction_world import (
    accept,
    acceptors,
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
    present_step,
    queue,
    refused,
    review,
    set_admin_status,
    set_status,
    share,
    skip,
    stored_files,
    submissions,
    task_of,
    told,
    tracker,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    finish,
    h,
    new,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    TaskAcceptanceStep,
    TaskAward,
    TaskSubmission,
    TaskSubmissionFile,
    TaskTicket,
)

PLAN = ("plan.txt", b"invented plan", "text/plain")
SUBMISSION_KEYS = {
    "id", "revision", "by", "note", "creativity", "files", "submitted_at", "state",
}  # fmt: skip


def delivery(h, task_id, who="visible"):
    return task_of(h, task_id, who)["delivery"]


def steps(h, task_id, who="visible"):
    """The chain as (person's id or None, state)."""
    chain = delivery(h, task_id, who)["chain"]
    assert [step["last"] for step in chain] == [False] * (len(chain) - 1) + [True]
    return [((step["person"] or {}).get("id"), step["state"]) for step in chain]


def states(h, task_id):
    return [state for _person, state in steps(h, task_id)]


def nothing_was_kept(h, task_id, tmp_path):
    assert submissions(h, task_id) == [] and rows(h, TaskSubmissionFile) == []
    assert stored_files(tmp_path) == []
    assert task_of(h, task_id)["meaning"] == "held"


# ---- the delivery itself ---------------------------------------------------------------


def test_before_the_first_hand_in_the_page_says_what_is_asked_and_who_accepts(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = give(h)
    shown = delivery(h, task_id)
    assert set(shown) == {
        "state", "form", "waiting_for", "submissions", "chain", "tickets", "posted",
    }  # fmt: skip
    assert shown["form"] == {
        "documentation": "required", "creativity": "optional", "max_files": 10, "max_file_mb": 20,
    }  # fmt: skip
    assert (shown["state"], shown["waiting_for"]) == ("none", [])
    assert (shown["submissions"], shown["tickets"], shown["posted"]) == ([], [], None)
    assert steps(h, task_id) == [(person_id(h, "tester"), "next"), (None, "next")]
    assert [step["id"] for step in shown["chain"]] == [None, None]  # nothing is written yet
    assert rows(h, TaskAcceptanceStep) == []


def test_handing_in_keeps_the_note_the_files_and_moves_the_card(h, tmp_path):
    waiting = handed_in(h, title="Before")
    task_id = give(h)
    portal(h, "POST", f"/tasks/{task_id}/move", json={"column_id": "c3"})
    shown = data(hand_in(h, task_id, note=" Invented note ", creativity="Invented idea", files=[PLAN]))
    assert (shown["id"], shown["meaning"], shown["column_id"]) == (task_id, "submitted", "c4")
    assert shown["position"] > task_of(h, waiting)["position"]
    assert shown["delivery"]["state"] == "review"
    (sent,) = shown["delivery"]["submissions"]
    assert set(sent) == SUBMISSION_KEYS
    assert (sent["revision"], sent["state"], sent["by"]["id"]) == (1, "review", person_id(h, "visible"))
    assert (sent["note"], sent["creativity"]) == ("Invented note", "Invented idea")
    (file,) = sent["files"]
    assert set(file) == {"id", "file_name", "content_type", "size_bytes"}
    assert (file["file_name"], file["size_bytes"]) == ("plan.txt", 13)

    (path,) = stored_files(tmp_path)
    assert "delivery-files" in path.parts and "plan" not in path.name
    address = f"/tasks/{task_id}/submissions/{sent['id']}/files/{file['id']}"
    for who in ("visible", "admin lead", "admin hr"):
        opened = ask(h, who, "GET", address)
        assert opened.content == b"invented plan", who
        assert opened.headers["content-disposition"].startswith("attachment"), who
        assert "no-store" in opened.headers["cache-control"], who
    # Task, delivery and file must belong together.
    wrong = f"/tasks/{waiting}/submissions/{sent['id']}/files/{file['id']}"
    assert portal(h, "GET", wrong).status_code == 404
    other = submissions(h, waiting)[0].id
    wrong = f"/tasks/{task_id}/submissions/{other}/files/{file['id']}"
    assert portal(h, "GET", wrong).status_code == 404


def test_a_helper_opens_a_delivered_file_and_a_stranger_does_not(h):
    for key in ("ana", "ben"):
        add_person(h, key)
    task_id = give(h)
    share(h, task_id, "ana", 30)
    (sent,) = data(hand_in(h, task_id, files=[PLAN]))["delivery"]["submissions"]
    address = f"/tasks/{task_id}/submissions/{sent['id']}/files/{sent['files'][0]['id']}"
    assert portal(h, "GET", address, key="ana").content == b"invented plan"
    assert tracker(h, "GET", address, "ana").content == b"invented plan"
    for who in ("ben", "hidden", "admin empty", "admin foreign"):
        assert ask(h, who, "GET", address).status_code == 404, who


def test_only_the_holder_hands_in(h):
    for key in ("ana", "ben"):
        add_person(h, key)
    task_id = give(h)
    share(h, task_id, "ana", 30)
    # A helper may open the task, so the contract leaves open whether they read 403 or 404.
    assert hand_in(h, task_id, "ana").status_code in {403, 404}
    refused(hand_in(h, task_id, "ben"), "TASK_NOT_FOUND", 404)
    assert submissions(h, task_id) == []


def test_work_already_handed_in_or_finished_is_not_handed_in_again(h):
    task_id = handed_in(h)
    assert task_of(h, task_id, "visible")["can"]["hand_in"] is False
    assert hand_in(h, task_id).status_code == 409
    data(accept(h, task_id))
    assert hand_in(h, task_id).status_code == 409
    assert len(submissions(h, task_id)) == 1


def test_the_tracker_hands_in_too(h):
    task_id = give(h)
    parts = [("delivery", (None, '{"note": "Invented note"}'))]
    assert data(tracker(h, "POST", f"/tasks/{task_id}/hand-in", files=parts))["meaning"] == "submitted"


# ---- documentation and creativity ------------------------------------------------------


def test_required_documentation_is_a_note_or_a_file(h, tmp_path):
    task_id = give(h)
    for note in (None, "", "   "):
        details = refused(hand_in(h, task_id, note=note), "FIELD_REQUIRED", 422)
        assert details["field"] == "documentation"
    nothing_was_kept(h, task_id, tmp_path)
    data(hand_in(h, task_id, note=None, files=[PLAN]))


def test_documentation_that_is_only_shown_may_be_left_out(h):
    rule(h, "acceptance.documentation", "shown")
    (sent,) = data(hand_in(h, give(h), note=None))["delivery"]["submissions"]
    assert (sent["note"], sent["files"]) == (None, [])


def test_hidden_documentation_refuses_a_note_and_a_file(h, tmp_path):
    rule(h, "acceptance.documentation", "off")
    task_id = give(h)
    for sent in ({"note": "Invented"}, {"note": None, "files": [PLAN]}):
        details = refused(hand_in(h, task_id, **sent), "FIELD_HIDDEN", 422)
        assert details["field"] == "documentation"
    nothing_was_kept(h, task_id, tmp_path)
    data(hand_in(h, task_id, note=None))


def test_creativity_follows_its_own_rule(h):
    task_id = UUID(give(h))
    rule(h, "creativity.mode", "required", level="task", owner_id=task_id)
    details = refused(hand_in(h, str(task_id)), "FIELD_REQUIRED", 422)
    assert details["field"] == "creativity"
    data(hand_in(h, str(task_id), creativity="Invented idea"))

    rule(h, "creativity.mode", "off")
    other = give(h)
    details = refused(hand_in(h, other, creativity="Invented idea"), "FIELD_HIDDEN", 422)
    assert details["field"] == "creativity"
    data(hand_in(h, other))


# ---- files -----------------------------------------------------------------------------


def test_files_have_a_number_and_a_size(h, tmp_path):
    rule(h, "acceptance.max_files", 2)
    rule(h, "acceptance.max_file_mb", 1)
    task_id = give(h)
    refused(hand_in(h, task_id, files=[PLAN] * 3), "TOO_MANY_FILES", 422)
    large = ("large.bin", b"x" * (1024 * 1024 + 1), "application/octet-stream")
    refused(hand_in(h, task_id, files=[PLAN, large]), "ATTACHMENT_TOO_LARGE", 413)
    refused(hand_in(h, task_id, files=[PLAN, ("empty.txt", b"", "text/plain")]), "EMPTY_ATTACHMENT")
    nothing_was_kept(h, task_id, tmp_path)
    data(hand_in(h, task_id, files=[PLAN, PLAN]))
    assert len(stored_files(tmp_path)) == 2


def test_a_refused_hand_in_leaves_no_file_behind(h, tmp_path):
    task_id = give(h)
    data(portal(h, "POST", f"/tasks/{task_id}/block", json={"reason": "Invented"}))
    refused(hand_in(h, task_id, files=[PLAN]), "TASK_BLOCKED", 409)
    nothing_was_kept(h, task_id, tmp_path)


def test_a_delivery_that_is_not_the_expected_json_is_refused(h):
    path = f"/tasks/{give(h)}/hand-in"
    for text in ("", "not json", "[1]", '{"note": "Invented", "points": 5}'):
        response = portal(h, "POST", path, files=[("delivery", (None, text))])
        assert response.status_code == 422, (text, response.text)


# ---- what must be settled first --------------------------------------------------------


def test_what_must_be_settled_is_listed_and_refused_in_one_order(h):
    add_person(h, "ana")
    needed = new(h, "Needed")["id"]
    task_id = give(h, depends_on=[needed])
    rule(h, "work.dependencies_block_start", True)
    data(
        portal(h, "POST", f"/shares/{task_id}/offers",
               json={"offers": [{"employee_id": person_id(h, "ana"), "percent": 30}]})
    )  # fmt: skip
    data(portal(h, "POST", f"/tasks/{task_id}/block", json={"reason": "Invented"}))

    def waits(*reasons):
        shown = task_of(h, task_id, "visible")
        # The button stays, and says what is missing.
        assert shown["can"]["hand_in"] is True
        assert shown["delivery"]["waiting_for"] == list(reasons)

    waits("blocked", "dependencies", "shares")
    refused(hand_in(h, task_id), "TASK_BLOCKED", 409)
    data(portal(h, "POST", f"/tasks/{task_id}/unblock", json={}))
    waits("dependencies", "shares")
    refused(hand_in(h, task_id), "WAITING_FOR_DEPENDENCIES", 409)
    finish(h, needed)
    waits("shares")
    refused(hand_in(h, task_id), "SHARES_NOT_SETTLED", 409)
    data(portal(h, "DELETE", f"/shares/{task_id}/offers/{person_id(h, 'ana')}"))
    waits()
    data(hand_in(h, task_id))


def test_an_open_ticket_comes_after_a_block_and_a_fixed_one_is_enough(h):
    task_id = handed_in(h)
    data(open_ticket(h, task_id))
    data(open_ticket(h, task_id, title="Second"))
    data(portal(h, "POST", f"/tasks/{task_id}/block", json={"reason": "Invented"}))
    assert delivery(h, task_id)["waiting_for"] == ["blocked", "tickets"]
    data(portal(h, "POST", f"/tasks/{task_id}/unblock", json={}))
    data(fix(h, task_id, number=1))
    refused(hand_in(h, task_id), "TICKETS_OPEN", 409)
    data(fix(h, task_id, number=2))
    assert delivery(h, task_id)["waiting_for"] == []
    data(hand_in(h, task_id))


# ---- steps -----------------------------------------------------------------------------


def test_the_steps_are_written_at_the_first_hand_in_and_keep(h):
    for key in ("first", "second"):
        add_person(h, key)
    acceptors(h, "first", "admin hr")
    task_id = handed_in(h)
    expected = [(person_id(h, "first"), "now"), (person_id(h, "admin hr"), "next"), (None, "next")]
    assert steps(h, task_id) == expected == steps(h, task_id, "admin lead")
    assert delivery(h, task_id)["chain"][0]["id"] == present_step(h, task_id)
    # The rule changed later is for later work.
    acceptors(h, "second", level="task", owner_id=UUID(task_id))
    assert steps(h, task_id) == expected


def test_people_on_the_task_and_people_who_left_are_no_step(h):
    for key in ("ana", "gone", "tester"):
        add_person(h, key)
    acceptors(h, "visible", "ana", "gone", "admin empty", "tester")
    task_id = give(h)
    share(h, task_id, "ana", 30)
    set_status(h, "gone")
    set_admin_status(h, "empty")
    data(hand_in(h, task_id))
    assert steps(h, task_id) == [(person_id(h, "tester"), "now"), (None, "next")]


def test_an_account_of_the_holder_is_no_step_either(h):
    # Ambiguous: only "the holder" is left out in words, but no account of theirs could ever accept.
    acceptors(h, "admin hr")
    link_account(h, "hr", "visible")
    assert steps(h, handed_in(h)) == [(None, "now")]


def test_the_card_goes_from_submitted_to_review_to_done(h):
    for key in ("first", "second"):
        add_person(h, key)
    acceptors(h, "first", "second")
    task_id = handed_in(h)

    def place():
        shown = task_of(h, task_id)
        return shown["meaning"], shown["column_id"]

    assert (place(), states(h, task_id)) == (("submitted", "c4"), ["now", "next", "next"])
    data(accept(h, task_id, "first"))
    assert (place(), states(h, task_id)) == (("review", "c5"), ["accepted", "now", "next"])
    data(accept(h, task_id, "second"))
    assert (place(), states(h, task_id)) == (("review", "c5"), ["accepted", "accepted", "now"])
    data(accept(h, task_id))
    assert (place(), states(h, task_id)) == (("done", "c6"), ["accepted"] * 3)
    last = delivery(h, task_id)["chain"][-1]
    # After acceptance the last step names whoever accepted.
    assert last["person"]["id"] == person_id(h, "admin lead") and last["decided_at"]


def test_the_first_fitting_column_is_used(h):
    columns = [
        {"id": name, "name": {"en": name, "ar": ""}, "meaning": meaning}
        for name, meaning in (
            ("a", "auction"), ("h", "held"), ("w1", "working"), ("w2", "working"),
            ("s1", "submitted"), ("s2", "submitted"), ("r", "review"), ("d1", "done"),
            ("d2", "done"),
        )
    ]  # fmt: skip
    rule(h, "board.columns", columns)
    task_id = give(h)
    data(portal(h, "POST", f"/tasks/{task_id}/move", json={"column_id": "w2"}))
    assert data(hand_in(h, task_id))["column_id"] == "s1"
    data(open_ticket(h, task_id))
    assert task_of(h, task_id)["column_id"] == "w1"
    data(on_ticket(h, task_id, "close"))
    data(hand_in(h, task_id))
    data(accept(h, task_id))
    assert task_of(h, task_id)["column_id"] == "d1"


def returned_by_the_manager(h):
    """The tester accepted, then the manager opened a ticket and it was fixed."""
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = handed_in(h)
    data(accept(h, task_id, "tester"))
    data(open_ticket(h, task_id))
    data(fix(h, task_id))
    return task_id


def test_resume_goes_back_to_whoever_opened_the_ticket(h):
    task_id = returned_by_the_manager(h)
    shown = data(hand_in(h, task_id, note="Second note"))
    assert [sent["revision"] for sent in shown["delivery"]["submissions"]] == [2, 1]  # newest first
    assert [sent["state"] for sent in shown["delivery"]["submissions"]] == ["review", "returned"]
    assert (shown["meaning"], states(h, task_id)) == ("review", ["accepted", "now"])
    refused(ask(h, "tester", "GET", f"/reviews/{task_id}"), "REVIEW_NOT_FOUND", 404)
    assert review(h, task_id)["revision"] == 2


def test_restart_goes_back_to_the_first_acceptor(h):
    rule(h, "acceptance.after_ticket", "restart")
    task_id = returned_by_the_manager(h)
    shown = data(hand_in(h, task_id))
    assert (shown["meaning"], states(h, task_id)) == ("submitted", ["now", "next"])
    refused(ask(h, "admin lead", "GET", f"/reviews/{task_id}"), "REVIEW_NOT_FOUND", 404)
    assert review(h, task_id, "tester")["revision"] == 2


# ---- skipping --------------------------------------------------------------------------


def test_a_manager_skips_a_named_step_with_a_reason(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = give(h)
    assert task_of(h, task_id)["can"]["skip_step"] is False
    data(hand_in(h, task_id))
    assert task_of(h, task_id)["can"]["skip_step"] is True
    assert task_of(h, task_id, "visible")["can"]["skip_step"] is False
    assert skip(h, task_id, reason="  ").status_code == 422
    refused(skip(h, task_id, "empty"), "TASK_NOT_FOUND", 404)

    shown = data(skip(h, task_id))
    assert [step["state"] for step in shown["delivery"]["chain"]] == ["skipped", "now"]
    assert shown["can"]["skip_step"] is False
    refused(ask(h, "tester", "GET", f"/reviews/{task_id}"), "REVIEW_NOT_FOUND", 404)
    refused(skip(h, task_id), "LAST_STEP", 409)
    row = next(step for step in rows(h, TaskAcceptanceStep) if step.state == "skipped")
    assert (row.skip_reason, row.decided_by_admin_id) == ("Invented reason", h.admins["lead"].id)
    # Skipped is not accepted, so nothing but the hand-in decides the stage.
    assert shown["meaning"] == "submitted"
    data(accept(h, task_id))


def test_a_repeated_skip_never_skips_the_next_person_too(h):
    for key in ("first", "second"):
        add_person(h, key)
    acceptors(h, "first", "second")
    task_id = handed_in(h)
    seen = present_step(h, task_id)
    refused(skip(h, task_id, step_id=nobody()), "DELIVERY_CHANGED", 409)
    data(skip(h, task_id, step_id=seen))
    refused(skip(h, task_id, step_id=seen), "DELIVERY_CHANGED", 409)
    assert states(h, task_id) == ["skipped", "now", "next"]
    # Also when only the managers are left: the page is old, whatever step comes next.
    seen = present_step(h, task_id)
    data(skip(h, task_id, step_id=seen))
    refused(skip(h, task_id, step_id=seen), "DELIVERY_CHANGED", 409)
    assert states(h, task_id) == ["skipped", "skipped", "now"]


def test_a_skipped_acceptors_tickets_pass_to_the_manager(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = handed_in(h)
    for title in ("First", "Second"):
        data(open_ticket(h, task_id, "tester", title=title))
    data(on_ticket(h, task_id, "close", "tester", number=1))
    data(skip(h, task_id))
    by_number = {row.number: row for row in rows(h, TaskTicket)}
    assert by_number[1].opener_employee_id == h.employees["tester"].id  # closed: history
    assert by_number[2].opener_employee_id is None
    assert by_number[2].opener_admin_id == h.admins["lead"].id
    refused(on_ticket(h, task_id, "close", "admin hr", number=2), "NOT_YOUR_TICKET", 403)
    data(on_ticket(h, task_id, "close", number=2))
    data(hand_in(h, task_id))
    data(accept(h, task_id))


def test_an_acceptor_who_left_holds_the_work_until_a_manager_skips_them(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = handed_in(h)
    set_status(h, "tester")
    # The step was written while they were here; it does not vanish by itself.
    assert states(h, task_id) == ["now", "next"]
    refused(accept(h, task_id), "REVIEW_NOT_FOUND", 404)
    assert task_of(h, task_id)["can"]["skip_step"] is True
    data(skip(h, task_id))
    data(accept(h, task_id))
    assert ledger(h, task_id) == {"visible": 55}


# ---- one award -------------------------------------------------------------------------


def test_work_given_to_someone_else_starts_clean(h):
    add_person(h, "tester")
    add_person(h, "ben")
    acceptors(h, "tester")
    task_id = handed_in(h)
    data(accept(h, task_id, "tester"))
    data(open_ticket(h, task_id))
    body = {"employee_id": person_id(h, "ben"), "points": 40}
    data(dash(h, "POST", f"/tasks/{task_id}/assign", json=body))
    theirs = task_of(h, task_id, "ben")
    assert (theirs["meaning"], theirs["open_tickets"]) == ("held", 0)
    assert theirs["delivery"]["state"] == "none"
    assert (theirs["delivery"]["submissions"], theirs["delivery"]["tickets"]) == ([], [])
    assert [step["state"] for step in theirs["delivery"]["chain"]] == ["next", "next"]
    assert submissions(h, task_id)[0].state in {"returned", "ended"}
    data(hand_in(h, task_id, "ben"))
    (fresh,) = delivery(h, task_id, "ben")["submissions"]
    assert fresh["revision"] == 1
    assert review(h, task_id, "tester")["by"]["id"] == person_id(h, "ben")


def test_work_in_review_given_to_someone_else_is_no_longer_reviewed(h):
    add_person(h, "ben")
    task_id = handed_in(h)
    seen = str(submissions(h, task_id)[0].id)
    body = {"employee_id": person_id(h, "ben"), "points": 40}
    data(dash(h, "POST", f"/tasks/{task_id}/assign", json=body))
    assert [row.state for row in submissions(h, task_id)] == ["ended"]
    refused(accept(h, task_id, submission_id=seen), "REVIEW_NOT_FOUND", 404)
    assert queue(h)["items"] == [] and ledger(h, task_id) == {}


def test_other_points_for_the_same_person_carry_the_delivery_over(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = handed_in(h)
    data(accept(h, task_id, "tester"))
    body = {"employee_id": person_id(h, "visible"), "points": 100, "reason": "Invented"}
    shown = data(dash(h, "POST", f"/tasks/{task_id}/assign", json=body))
    assert (shown["meaning"], shown["points"]) == ("review", 100)
    present = award_row(h, task_id).id
    assert {row.award_id for row in rows(h, TaskSubmission)} == {present}
    assert {row.award_id for row in rows(h, TaskAcceptanceStep)} == {present}
    assert len(rows(h, TaskAward)) == 2
    assert states(h, task_id) == ["accepted", "now"]
    data(accept(h, task_id))
    assert ledger(h, task_id) == {"visible": 100}


# ---- while it is handed in, and after --------------------------------------------------


def test_work_handed_in_is_no_longer_changed_by_its_people(h):
    add_person(h, "ana")
    task_id = give(h, checklist=["Step"])
    share(h, task_id, "ana", 30)
    item = task_of(h, task_id)["checklist_items"][0]["id"]
    data(hand_in(h, task_id))
    for key in ("visible", "ana"):
        can = task_of(h, task_id, key)["can"]
        for name in ("move", "tick_checklist", "edit_checklist", "block", "attach", "track"):
            assert can[name] is False, (key, name)
        response = portal(
            h, "PATCH", f"/tasks/{task_id}/checklist/{item}", key=key, json={"completed": True}
        )
        refused(response, "WORK_HANDED_IN", 409)
    response = portal(h, "POST", f"/tasks/{task_id}/block", json={"reason": "Invented"})
    refused(response, "WORK_HANDED_IN", 409)
    data(open_ticket(h, task_id))  # back in the holder's hands
    assert task_of(h, task_id, "visible")["can"]["tick_checklist"] is True


def test_finished_work_leaves_the_board_after_the_days_the_house_chose(h):
    task_id = handed_in(h)
    data(accept(h, task_id))

    def shown():
        board = data(dash(h, "GET", f"/{h.house}/board"))["cards"]
        work = data(portal(h, "GET", "/work"))["cards"]
        return [card["id"] for card in board], [card["id"] for card in work]

    def posted(days):
        with h.factory() as db:
            db.get(TaskAward, award_row(h, task_id).id).posted_at = datetime.now(UTC) - timedelta(days=days)
            db.commit()

    assert shown() == ([task_id], [task_id])
    posted(29)
    assert shown() == ([task_id], [task_id])
    posted(31)
    assert shown() == ([], [])
    # Only the lists forget it.
    assert task_of(h, task_id)["delivery"]["posted"]["total"] == 55
    assert task_of(h, task_id, "visible")["meaning"] == "done"
    rule(h, "board.done_days", None)
    assert shown() == ([task_id], [task_id])


# ---- notices and history ---------------------------------------------------------------


def test_each_acceptor_is_told_when_it_is_their_turn(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = handed_in(h)
    assert told(h, "house_review_waiting") == ["tester"]
    data(accept(h, task_id, "tester"))
    assert told(h, "house_review_waiting") == ["admin lead", "tester"]
    data(open_ticket(h, task_id))
    data(fix(h, task_id))
    data(hand_in(h, task_id))
    assert told(h, "house_review_waiting") == ["admin lead", "admin lead", "tester"]


def test_the_holder_and_the_managers_read_the_steps_in_the_history(h):
    add_person(h, "tester")
    acceptors(h, "tester")
    task_id = handed_in(h)
    data(accept(h, task_id, "tester"))
    data(accept(h, task_id, bonus_percent=10, bonus_reason="Invented reason"))
    for who in ("visible", "admin lead"):
        history = {row["action"]: row["details"] for row in task_of(h, task_id, who)["activity"]}
        assert {"handed_in", "step_accepted", "accepted"} <= set(history), who
        assert history["handed_in"]["revision"] == 1, who
    history = {row["action"]: row["details"] for row in task_of(h, task_id, "visible")["activity"]}
    assert history["step_accepted"] == {}
    assert history["accepted"] == {"total": 60.5, "bonus_percent": 10}


def test_an_unknown_task_is_not_found(h):
    refused(hand_in(h, nobody()), "TASK_NOT_FOUND", 404)
    refused(skip(h, nobody()), "TASK_NOT_FOUND", 404)
    assert queue(h)["items"] == []
