"""Spec 023 M5: what a new version takes from the last one, its files, and what changed
(contract-m5.md, "Routes" and "The model"). Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import date, timedelta
from uuid import UUID

import pytest

from auction_routine_world import (
    NAME,
    TERMS,
    again,
    change,
    day,
    follows,
    given,
    make_routine,
    next_form,
    published_on,
    share_out,
    start,
    today,
    version,
)
from auction_world import (
    UNIT,
    accept,
    add_person,
    add_team,
    award_row,
    bulk,
    cancel,
    give,
    hand_in,
    in_force,
    lot,
    part,
    person_id,
    publish,
    publish_new,
    refused,
    rounds,
    run,
    set_status,
    share,
    split,
    task_of,
    terms,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    new,
    portal,
    rows,
    rule,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    AuctionHouseTeam,
    RoutineVersion,
    Task,
    TaskAttachment,
    TaskAuction,
    TaskDependency,
    TeamMember,
)

NEXT_KEYS = {
    "routine", "from", "overlap", "unfinished", "title", "description", "labels", "priority",
    "estimated_minutes", "days", "metrics", "checklist", "files", "task_settings", "kind",
    "min_points", "max_points", "bulk", "parts", "whole_bids", "negotiable", "length_hours",
    "audience", "team_ids", "employee_ids", "last_points", "points_hidden",
}  # fmt: skip
BRIEF = ("brief.txt", b"invented brief", "text/plain")
GUIDE = ("guide.txt", b"invented guide", "text/plain")


def form(h, routine_id, actor="lead"):
    return data(next_form(h, routine_id, actor))


def changes(h, routine_id, number=2):
    return [
        (row["field"], row["from"], row["to"])
        for row in version(h, routine_id, number)["changes"]
    ]


# ---- the form --------------------------------------------------------------------------


def test_the_form_is_filled_from_the_last_version(h):
    add_person(h, "ana")
    task_id, routine_id = start(
        h,
        description="Invented description", start_date=day(1), deadline=day(7),
        estimated_minutes=90, labels=["Alpha", "Beta"], priority="high",
        metrics=[{"metric_id": "m1", "score": 7}], checklist=["First", "Second"], files=[BRIEF],
        task_settings={"bonus.max_percent": 30},
        auction=terms(
            min_points=12, max_points=44, length_hours=36, audience="people",
            employee_ids=[person_id(h, "visible"), person_id(h, "ana")],
        ),
    )  # fmt: skip
    shown = form(h, routine_id)
    assert set(shown) == NEXT_KEYS
    assert shown["routine"] == {"id": routine_id, "name": NAME, "number": 2}
    assert shown["from"] == {"task_id": task_id, "number": 1}
    (file,) = shown.pop("files")
    assert (file["file_name"], file["size_bytes"]) == ("brief.txt", len(BRIEF[1]))
    assert set(file) == {"id", "file_name", "size_bytes"}
    assert set(shown.pop("employee_ids")) == {person_id(h, "visible"), person_id(h, "ana")}
    expected = {
        "title": "Photos", "description": "Invented description", "labels": ["Alpha", "Beta"],
        "priority": "high", "estimated_minutes": 90, "days": 7,
        "metrics": [{"metric_id": "m1", "score": 7}], "checklist": ["First", "Second"],
        "task_settings": {"bonus.max_percent": 30}, "kind": "single", "min_points": 12,
        "max_points": 44, "bulk": None, "parts": [], "whole_bids": False, "negotiable": True,
        "length_hours": 36, "audience": "people", "team_ids": [], "last_points": [],
        "points_hidden": False,
    }  # fmt: skip
    assert {key: shown[key] for key in expected} == expected


def test_what_belonged_to_the_last_version_stays_with_it(h):
    """Bids, the winner, helpers, comments, tickets, dependencies and dates are not copied."""
    for key in ("ana", "ben"):
        add_person(h, key)
    needed = give(h, title="Needed")
    first = new(
        h, "Photos", checklist=["First", "Second"], depends_on=[needed], start_date=day(1),
        new_routine=NAME,
    )  # fmt: skip
    routine_id, path = first["routine"]["id"], f"/tasks/{first['id']}"
    ticked = first["checklist_items"][0]["id"]
    data(portal(h, "PATCH", f"{path}/checklist/{ticked}", json={"completed": True}))
    data(portal(h, "POST", f"{path}/checklist", json={"title": "The holder's own"}))
    data(portal(h, "POST", f"{path}/comments", json={"body": "Invented talk"}))
    data(portal(h, "POST", f"{path}/attachments", files={"file": GUIDE}))
    share(h, first["id"], "ana", 30)

    shown = form(h, routine_id)
    # The managers' steps, unticked, and none of what the holder added.
    assert (shown["checklist"], shown["files"]) == (["First", "Second"], [])
    assert set(shown) == NEXT_KEYS  # nothing about dependencies, comments or people on the work

    second = again(h, routine_id, 2, checklist=shown["checklist"])
    task = task_of(h, second)
    assert [(one["title"], one["completed"]) for one in task["checklist_items"]] == [
        ("First", False), ("Second", False),
    ]  # fmt: skip
    assert (task["comments"], task["dependencies"], task["start_date"], task["holder"]) == (
        [], [], None, None,
    )  # fmt: skip
    assert task["shares"]["helpers"] == []
    assert in_force(h, first["id"]) == {"ana": 30}
    assert rows(h, TaskDependency, TaskDependency.task_id == UUID(second)) == []


def test_the_text_is_as_it_is_now_and_the_auction_as_it_first_was(h):
    task_id, routine_id = start(h, auction=terms(min_points=12, max_points=44, length_hours=36))
    data(dash(h, "PATCH", f"/tasks/{task_id}", json={"title": "Reworded", "labels": ["New"]}))
    cancel(h, task_id)
    data(publish(h, task_id, min_points=20, max_points=90, length_hours=5))
    shown = form(h, routine_id)
    assert (shown["title"], shown["labels"]) == ("Reworded", ["New"])
    assert (shown["min_points"], shown["max_points"], shown["length_hours"]) == (12, 44, 36)


def test_a_version_given_to_a_person_has_no_auction_to_copy(h):
    task = given(h, new_routine=NAME)
    shown = form(h, task["routine"]["id"])
    assert (shown["kind"], shown["min_points"], shown["max_points"], shown["bulk"]) == (
        "single", None, None, None,
    )  # fmt: skip
    assert shown["parts"] == []


def test_a_quantity_and_parts_are_copied(h):
    _task_id, photos = start(h, auction=bulk(1000, 50, 300))
    shown = form(h, photos)
    assert (shown["kind"], shown["min_points"], shown["max_points"], shown["parts"]) == (
        "bulk", 0.3, 0.5, [],
    )  # fmt: skip
    assert shown["bulk"] == {"units": 1000, "unit": UNIT, "least": 50, "most": 300}

    parts = [part("Header", description="About it", deadline=day(4)), part("Footer", max_points=80)]
    _task_id, site = start(h, "Site", deadline=day(9), auction=split(*parts, whole_bids=False))
    shown = form(h, site)
    assert (shown["kind"], shown["bulk"], shown["whole_bids"], shown["days"]) == (
        "split", None, False, 9,
    )  # fmt: skip
    assert shown["parts"] == [
        {"title": "Header", "description": "About it", "days": 4, "min_points": 10, "max_points": 100},
        {"title": "Footer", "description": None, "days": None, "min_points": 10, "max_points": 80},
    ]


def test_a_quantity_partly_given_out_is_copied_whole(h):
    task_id, routine_id = start(h, auction=bulk(1000, 1))
    share_out(h, task_id, ana=(400, 0.3))
    assert form(h, routine_id)["bulk"]["units"] == 1000


def test_days_count_from_publishing_where_the_company_is(h):
    """Published at half past midnight in Cairo, which is still the day before in UTC."""
    task_id = publish_new(h, deadline="2031-01-10")["id"]
    published_on(h, task_id, "2031-01-02 22:30")
    routine_id = data(make_routine(h, task_id))["id"]
    assert form(h, routine_id)["days"] == 7


def test_days_are_never_below_zero_and_empty_without_a_deadline(h):
    task_id, routine_id = start(h, deadline=day(3))
    with h.factory() as db:
        gone = today() - timedelta(days=5)
        db.get(Task, UUID(task_id)).deadline = gone
        db.get(TaskAuction, rounds(h, task_id)[0].id).deadline = gone  # as bidders were shown it
        db.commit()
    assert form(h, routine_id)["days"] == 0
    _task_id, open_ended = start(h)
    assert form(h, open_ended)["days"] is None


def test_people_and_teams_that_left_are_not_copied(h):
    for key in ("ana", "gone", "moved"):
        add_person(h, key)
    ids = [person_id(h, key) for key in ("ana", "gone", "moved")]
    _task_id, routine_id = start(h, auction=terms(audience="people", employee_ids=ids))
    staying, leaving = (add_team(h, name, house=h.house) for name in ("Staying", "Leaving"))
    _task_id, by_team = start(
        h, "By team", auction=terms(audience="teams", team_ids=[str(staying), str(leaving)])
    )
    set_status(h, "gone")
    with h.factory() as db:
        for row in db.query(TeamMember).filter_by(employee_id=h.employees["moved"].id):
            row.status = "inactive"
        db.query(AuctionHouseTeam).filter_by(team_id=leaving).delete()
        db.commit()
    shown = form(h, routine_id)
    assert (shown["audience"], shown["employee_ids"]) == ("people", [person_id(h, "ana")])
    shown = form(h, by_team)
    assert (shown["audience"], shown["team_ids"]) == ("teams", [str(staying)])


def test_what_the_last_three_really_cost(h):
    """Newest first; a version nobody finished is not among them."""
    first = given(h, points=10, new_routine=NAME)
    routine_id, ids = first["routine"]["id"], [first["id"]]
    for number, points in ((2, 20), (3, 30), (4, 40)):
        task = given(h, points=points, next_version=follows(routine_id, number))
        ids.append(task["id"])
    for task_id in ids:
        data(hand_in(h, task_id))
        data(accept(h, task_id))
    again(h, routine_id, 5)
    shown = form(h, routine_id)
    assert (shown["routine"]["number"], shown["from"]["number"]) == (6, 5)
    assert shown["last_points"] == [
        {"number": 4, "points": 40, "unit_points": None},
        {"number": 3, "points": 30, "unit_points": None},
        {"number": 2, "points": 20, "unit_points": None},
    ]
    assert shown["points_hidden"] is False


# ---- files -----------------------------------------------------------------------------


def names_of(h, task_id):
    return sorted(file["file_name"] for file in task_of(h, task_id)["attachments"])


def test_kept_files_are_new_rows_of_the_same_stored_file(h):
    first, routine_id = start(h, files=[BRIEF, GUIDE])
    kept = {file["file_name"]: file["id"] for file in form(h, routine_id)["files"]}
    assert set(kept) == {"brief.txt", "guide.txt"}
    extra = ("extra.txt", b"invented extra", "text/plain")
    second = again(h, routine_id, 2, file_ids=[kept["brief.txt"]], files=[extra])
    assert names_of(h, second) == ["brief.txt", "extra.txt"]
    assert names_of(h, first) == ["brief.txt", "guide.txt"]
    copies = rows(h, TaskAttachment, TaskAttachment.file_name == "brief.txt")
    assert {str(row.task_id) for row in copies} == {first, second}
    assert len({row.storage_path for row in copies}) == 1
    (copy,) = [one for one in task_of(h, second)["attachments"] if one["file_name"] == "brief.txt"]
    assert copy["id"] != kept["brief.txt"]
    opened = dash(h, "GET", f"/tasks/{second}/attachments/{copy['id']}/file")
    assert opened.content == BRIEF[1]
    # Now version 2 is the last one, and its files are the ones to keep.
    assert {file["file_name"] for file in form(h, routine_id)["files"]} == {"brief.txt", "extra.txt"}


def test_only_the_managers_files_of_the_last_version_can_be_kept(h):
    first = new(h, "Photos", files=[BRIEF], new_routine=NAME)
    routine_id, path = first["routine"]["id"], f"/tasks/{first['id']}"
    sent = data(portal(h, "POST", f"{path}/attachments", files={"file": GUIDE}))["attachments"]
    (theirs,) = [file["id"] for file in sent if file["file_name"] == "guide.txt"]
    brief = first["attachments"][0]["id"]
    elsewhere = new(h, "Other", files=[BRIEF])["attachments"][0]["id"]
    before = len(rows(h, Task)), len(rows(h, TaskAttachment))
    for wrong in ([theirs], [elsewhere], [routine_id], [brief, elsewhere]):
        body = lot(next_version=follows(routine_id, 2, wrong))
        refused(send_task(h, body), "UNKNOWN_FILE", 422)
    assert (len(rows(h, Task)), len(rows(h, TaskAttachment))) == before

    again(h, routine_id, 2)  # keeps none
    body = lot(next_version=follows(routine_id, 3, [brief]))  # version 1 is no longer the last
    refused(send_task(h, body), "UNKNOWN_FILE", 422)


def test_a_kept_file_counts_as_the_file_a_house_requires(h):
    rule(h, "task_form.attachments", "required")
    _task_id, routine_id = start(h, files=[BRIEF])
    without = send_task(h, lot(next_version=follows(routine_id, 2)))
    assert refused(without, "FIELD_REQUIRED", 422)["field"] == "attachments"
    (file,) = form(h, routine_id)["files"]
    assert names_of(h, again(h, routine_id, 2, file_ids=[file["id"]])) == ["brief.txt"]


def test_kept_and_new_files_share_one_limit(h):
    """A task starts with up to 20 files."""
    many = [(f"file-{number}.txt", b"invented", "text/plain") for number in range(15)]
    _task_id, routine_id = start(h, files=many)
    kept = [file["id"] for file in form(h, routine_id)["files"]]
    body = lot(next_version=follows(routine_id, 2, kept))
    refused(send_task(h, body, files=many[:6]), "TOO_MANY_FILES", 422)
    second = data(send_task(h, body, files=many[:5]), 201)
    assert len(second["attachments"]) == 20


# ---- what changed ----------------------------------------------------------------------


def test_each_difference_is_named_in_order(h):
    _task_id, routine_id = start(h, deadline=day(7), auction=terms(length_hours=24))
    again(
        h, routine_id, 2, "Photos and videos", description="Invented", deadline=day(10),
        priority="high", metrics=[{"metric_id": "m1", "score": 5}],
        auction=terms(min_points=15, length_hours=48, audience="people",
                      employee_ids=[person_id(h, "visible")]),
    )  # fmt: skip
    assert version(h, routine_id, 1)["changes"] == []
    found = changes(h, routine_id)
    assert [field for field, _from, _to in found] == [
        field for field in TERMS if field not in {"kind", "units", "unit", "parts", "max_points",
                                                  "negotiable"}
    ]  # fmt: skip
    assert found == [
        ("title", "Photos", "Photos and videos"),
        ("description", None, "Invented"),
        ("min_points", 10, 15),
        ("days", 7, 10),
        ("length_hours", 24, 48),
        ("audience", "house", "people"),
        ("priority", None, "high"),
        ("metrics", None, None),
    ]


def test_the_same_again_changed_nothing(h):
    same = {
        "description": "Invented", "deadline": day(7), "priority": "low",
        "metrics": [{"metric_id": "m1", "score": 5}, {"metric_id": "m2", "score": 6}],
    }  # fmt: skip
    _task_id, routine_id = start(h, **same)
    # Labels, files, checklist and rules of the task are not among the terms.
    again(h, routine_id, 2, labels=["New"], checklist=["New"], files=[BRIEF], **{
        **same, "metrics": same["metrics"][::-1],
    })  # fmt: skip
    assert changes(h, routine_id) == []


@pytest.mark.parametrize(
    ("before", "after", "expected"),
    [
        (bulk(300, 1), bulk(500, 1), [("units", 300, 500)]),
        (split(), split(part("Header"), part("Footer")), [("parts", 3, 2)]),
        (bulk(300, 1), bulk(300, 1, max_points=0.75), [("max_points", 0.5, 0.75)]),
    ],
)
def test_a_quantity_and_the_number_of_parts(h, before, after, expected):
    _task_id, routine_id = start(h, auction=before)
    again(h, routine_id, 2, auction=after)
    assert changes(h, routine_id) == expected


def test_another_kind(h):
    _task_id, routine_id = start(h)
    again(h, routine_id, 2, auction=bulk(300, 1))
    found = {field: (old, new_) for field, old, new_ in changes(h, routine_id)}
    assert found["kind"] == ("single", "bulk")
    assert found["units"] == (None, 300)
    assert found["unit"][0] is None and found["unit"][1]
    assert (found["min_points"], found["max_points"]) == ((10, 0.3), (50, 0.5))


def test_what_was_published_is_compared_not_what_it_became(h):
    first, routine_id = start(h)
    again(h, routine_id, 2)
    before = {row.number: row.terms for row in rows(h, RoutineVersion)}
    data(dash(h, "PATCH", f"/tasks/{first}", json={"title": "Reworded", "priority": "urgent"}))
    cancel(h, first)
    data(publish(h, first, min_points=30))
    assert changes(h, routine_id) == []
    # The next one is compared with version 2, not with version 1.
    again(h, routine_id, 3, "Reworded")
    assert changes(h, routine_id, 3) == [("title", "Photos", "Reworded")]
    after = {row.number: row.terms for row in rows(h, RoutineVersion)}
    assert {number: after[number] for number in before} == before


def test_an_existing_task_brings_its_own_terms(h):
    """From the task and its first round, not the one it had when it became a routine."""
    task_id = publish_new(h, "Photos", auction=terms(min_points=12, max_points=44))["id"]
    cancel(h, task_id)
    data(publish(h, task_id, min_points=20, max_points=90))
    routine_id = data(make_routine(h, task_id))["id"]
    again(h, routine_id, 2, auction=terms(min_points=12, max_points=45))
    assert changes(h, routine_id) == [("max_points", 44, 45)]


def test_a_new_version_is_an_auction_of_its_own(h):
    _task_id, routine_id = start(h)
    second = again(h, routine_id, 2, deadline="2031-02-10")
    (round_,) = rounds(h, second)
    assert (round_.state, round_.deadline) == ("open", date(2031, 2, 10))
    data(change(h, routine_id, active=False))
    data(run(h, second, "auction/cancel", reason="Invented"))
    body = {"employee_id": person_id(h, "visible"), "points": 9}
    data(run(h, second, "assign", **body))
    assert award_row(h, second).agreed_points == 9
