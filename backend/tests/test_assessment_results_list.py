# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 019 part C: the admin Results list filters, sorting and scope.

Reuses the overview's worked example (``test_assessment_overview.seeded``):
attempts written directly with chosen scores, dates and teams. Synthetic
attempts hold no sealed result, so ``assessment_results.result_of`` returns
an empty result here; scores, states and order come from the stored columns.

Rows in the example (HR sees every one but Y's, scores out of 10):
  1 visible A t1 10.0 pass  4 Nov      awaiting  visible B t1 (no score) 8 Nov
  2 visible A t1  8.0 pass  5 Nov      held      visible B t1 9.0 pass   8 Nov
  3 visible B t1  6.0 fail  6 Nov      late      visible A t1 9.0 pass  18 Nov
  4 hidden  A t2  0.5 fail 10 Nov      early     visible A t1 4.0 fail  25 Oct
  5 hidden  B t2  9.0 pass 11 Nov      prev      hidden  B t2 9.0 pass   1 Nov
  6 cand X  A request t2, applied t1 7.0 fail 12 Nov
Never listed: a reset paper, a voided one, candidate Y (past retention).
"""

from datetime import date, timedelta
from uuid import UUID

import pytest
from sqlalchemy import event, select

from app.core.config import settings
from app.models import AdminUser, Employee
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_results
from app.services import assessment_overview as overview
from app.services import assessment_results_list as listing
from app.services.assessment_access import access_for
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_overview import (  # noqa: F401
    candidate,
    candidate_row,
    seed,
    seeded,
    stats,
)
from test_assessment_results_admin import roll_bft, submit_open
from test_candidate_admin import cand  # noqa: F401
from test_hci_foundation import hci_api  # noqa: F401


@pytest.fixture()
def example(seeded, monkeypatch):
    h = seeded
    monkeypatch.setattr(assessment_results, "result_of", lambda attempt: {})
    with h.factory() as db:
        ids = {
            str(row.id): row
            for row in db.scalars(
                select(HciAssignment).where(HciAssignment.company_id == h.company_id)
            )
        }

    def find(day, who):
        (found,) = [
            key
            for key, row in ids.items()
            if row.submitted_at is not None
            and row.submitted_at.date() == day
            and row.employee_id == h.employees[who].id
        ]
        return found

    h.late = find(date(2026, 11, 18), "visible")
    h.early = find(date(2026, 10, 25), "visible")
    h.prev = find(date(2026, 11, 1), "hidden")
    return h


def listed(h, actor="hr", status=200, **params):
    response = h.api("GET", "/assessments/results", actor, params=params)
    assert response.status_code == status, response.text
    return response.json()


def ids(h, actor="hr", **params):
    return [row["attempt_id"] for row in listed(h, actor, page_size=100, **params)["data"]]


def everyone(h):
    n = h.ids
    return {n[1], n[2], n[3], n[4], n[5], n[6], h.awaiting, h.held, h.late, h.early, h.prev}


# ---- default list, candidates, row fields -------------------------------------------------


def test_hr_default_list_has_candidates_and_rows_carry_type_and_team(example):
    h = example
    body = listed(h, page_size=100)
    assert body["meta"]["total"] == 11
    rows = {row["attempt_id"]: row for row in body["data"]}
    assert set(rows) == everyone(h)
    # Old default order: newest submitted first; the two papers of 8 Nov by id.
    eight = sorted([h.awaiting, h.held])
    n = h.ids
    assert [row["attempt_id"] for row in body["data"]] == [
        h.late, n[6], n[5], n[4], *eight, n[3], n[2], n[1], h.prev, h.early,
    ]  # fmt: skip
    x = rows[n[6]]
    assert x["person_type"] == "candidate"
    assert x["employee"]["name"] == "Synthetic Candidate X"
    # A candidate's team is the team applied to, not the request's.
    assert x["team"] == {"id": str(h.team_id), "name": "Fixture team"}
    assert rows[n[4]]["person_type"] == "employee"
    assert rows[n[4]]["team"] == {"id": str(h.other_team_id), "name": "Other team"}
    # HR sees a held score; states as before.
    assert (rows[h.held]["state"], rows[h.held]["score_total"]) == ("held_for_review", 9.0)
    assert (rows[h.awaiting]["state"], rows[h.awaiting]["score_total"]) == (
        "awaiting_marking",
        None,
    )


def test_candidate_past_retention_is_never_listed(example):
    h = example
    assert listed(h, person_type="candidate")["meta"]["total"] == 1
    with h.factory() as db:
        candidate_row(db, h.y).delete_after = core.now() + timedelta(days=1)
        db.commit()
    assert listed(h, person_type="candidate")["meta"]["total"] == 2


def test_candidates_switch_off_keeps_them_out(example, monkeypatch):
    h = example
    monkeypatch.setattr(settings, "candidates_enabled", False)
    assert h.ids[6] not in ids(h)
    assert ids(h, person_type="candidate") == []


# ---- each filter ------------------------------------------------------------------------


def test_each_filter(example):
    h = example
    n = h.ids
    t1 = {n[1], n[2], n[3], h.awaiting, h.held, h.late, h.early}
    assert set(ids(h, search="SYNTHETIC candidate")) == {n[6]}
    assert set(ids(h, search="fixture HID")) == {n[4], n[5], h.prev}
    assert ids(h, search="%") == [] and ids(h, search="_") == []
    # Team: employees by the request's frozen team, a candidate by the team applied to.
    assert set(ids(h, team_id=str(h.team_id))) == t1 | {n[6]}
    assert set(ids(h, team_id=str(h.other_team_id))) == {n[4], n[5], h.prev}
    assert set(ids(h, instrument_id=h.paper_b)) == {n[3], n[5], h.awaiting, h.held, h.prev}
    assert set(ids(h, person_type="candidate")) == {n[6]}
    assert set(ids(h, person_type="employee")) == everyone(h) - {n[6]}
    # HR sees the held pass; awaiting has no outcome.
    assert set(ids(h, outcome="pass")) == {n[1], n[2], n[5], h.held, h.late, h.prev}
    assert set(ids(h, outcome="not_yet")) == {n[3], n[4], n[6], h.early}
    assert set(ids(h, state="released")) == everyone(h) - {h.awaiting, h.held}
    assert ids(h, state="awaiting_marking") == [h.awaiting]
    assert ids(h, state="held_for_review") == [h.held]
    in_period = {n[1], n[2], n[3], n[4], n[5], n[6], h.awaiting, h.held}
    assert set(ids(h, date_from="2026-11-04", date_to="2026-11-17")) == in_period
    assert set(ids(h, date_from="2026-11-18")) == {h.late}
    assert set(ids(h, date_to="2026-10-31")) == {h.early}
    # Filters combine.
    assert ids(h, team_id=str(h.team_id), outcome="not_yet", person_type="employee") == [
        n[3],
        h.early,
    ]
    # Old params keep working.
    assert set(ids(h, employee_id=str(h.employees["hidden"].id))) == {n[4], n[5], h.prev}
    assert len(ids(h, kind="exam")) == 11
    assert ids(h, kind="questionnaire") == []


def test_validation(example):
    h = example
    backwards = listed(h, status=400, date_from="2026-11-17", date_to="2026-11-04")
    assert backwards["error"]["code"] == "VALIDATION_ERROR"
    too_long = listed(h, status=400, date_from="2025-01-01", date_to="2026-01-02")
    assert too_long["error"]["code"] == "VALIDATION_ERROR"
    # 366 days is allowed.
    listed(h, date_from="2025-01-01", date_to="2026-01-01")
    for params in (
        {"sort": "age"},
        {"direction": "up"},
        {"person_type": "visitor"},
        {"outcome": "maybe"},
        {"state": "lost"},
        {"date_from": "2026-13-01"},
        {"date_from": "04/11/2026"},
        {"instrument_id": "nope"},
        {"search": "x" * 121},
    ):
        listed(h, status=422, **params)


# ---- sorting and paging -----------------------------------------------------------------


def test_sort_orders_with_stable_ties(example):
    h = example
    n = h.ids
    eight = sorted([h.awaiting, h.held])
    by_date_asc = ids(h, direction="asc")
    assert by_date_asc == [h.early, h.prev, n[1], n[2], n[3], *eight, n[4], n[5], n[6], h.late]

    # Score: what HR may see (held included); ties newest first; no score last.
    assert ids(h, sort="score") == [
        n[1], h.late, n[5], h.held, h.prev, n[2], n[6], n[3], h.early, n[4], h.awaiting,
    ]  # fmt: skip
    assert ids(h, sort="score", direction="asc") == [
        n[4], h.early, n[3], n[6], n[2], h.late, n[5], h.held, h.prev, n[1], h.awaiting,
    ]  # fmt: skip

    # Name: "Fixture hidden" < "Fixture visible" < "Synthetic Candidate X".
    by_name = ids(h, sort="name", direction="asc")
    assert by_name[:3] == [n[5], n[4], h.prev]
    assert by_name[-1] == n[6]
    assert ids(h, sort="name")[0] == n[6]

    # Test: "Exam CA1" before "Exam CB1" ascending.
    by_test = ids(h, sort="test", direction="asc")
    a_rows = {n[1], n[2], n[4], n[6], h.late, h.early}
    assert set(by_test[:6]) == a_rows
    assert by_test[:6] == [h.late, n[6], n[4], n[2], n[1], h.early]


def test_leader_score_sort_hides_held_scores(example):
    h = example
    n = h.ids
    # Held and awaiting have no score the leader may see: last, newest first, then id.
    eight = sorted([h.awaiting, h.held])
    assert ids(h, "lead", sort="score") == [n[1], h.late, n[2], n[3], h.early, *eight]


def test_paging_covers_every_row_once(example):
    h = example
    seen = []
    for page in (1, 2, 3):
        body = listed(h, page=page, page_size=4, sort="name")
        assert body["meta"] == {"page": page, "page_size": 4, "total": 11, "total_pages": 3}
        seen += [row["attempt_id"] for row in body["data"]]
    assert seen == ids(h, sort="name") and len(set(seen)) == 11
    assert listed(h, page=4, page_size=4)["data"] == []


# ---- leaders ----------------------------------------------------------------------------


def test_leader_scope_and_refusals(example):
    h = example
    n = h.ids
    team1 = {n[1], n[2], n[3], h.awaiting, h.held, h.late, h.early}
    lead = listed(h, "lead", page_size=100)
    assert {row["attempt_id"] for row in lead["data"]} == team1
    assert all(row["person_type"] == "employee" for row in lead["data"])
    held = next(row for row in lead["data"] if row["attempt_id"] == h.held)
    assert (held["score_total"], held["passed"]) == (None, None)
    # The candidate who applied to his team stays HR only.
    assert set(ids(h, "lead", team_id=str(h.team_id))) == team1
    assert set(ids(h, "lead", person_type="employee")) == team1
    assert ids(h, "lead", search="synthetic") == []
    # Outcome only on released results he may see (never the held pass).
    assert set(ids(h, "lead", outcome="pass")) == {n[1], n[2], h.late}
    assert ids(h, "lead", state="held_for_review") == [h.held]
    refused = listed(h, "lead", status=403, person_type="candidate")
    assert refused["error"]["code"] == "ASSESSMENTS_FORBIDDEN"
    other = listed(h, "lead", status=404, team_id=str(h.other_team_id))
    assert other["error"]["code"] == "ASSESSMENTS_NOT_FOUND"
    assert listed(h, "empty", status=403)["error"]["code"] == "ASSESSMENTS_FORBIDDEN"
    assert listed(h, "foreign")["meta"]["total"] == 0


# ---- open-track rows --------------------------------------------------------------------


def test_open_track_rows_only_when_the_filters_can_match(example, monkeypatch):
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    h = example
    version, _ = roll_bft(h)
    opened = submit_open(h, "visible")
    rows = {row["attempt_id"]: row for row in listed(h, page_size=100)["data"]}
    assert len(rows) == 12
    row = rows[opened]
    assert (row["track"], row["person_type"], row["team"]) == ("open", "employee", None)
    assert ids(h, sort="submitted_at")[0] == opened

    def has(**params):
        return opened in ids(h, **params)

    assert has(person_type="employee")
    assert has(search="fixture vis")
    assert has(team_id=str(h.team_id))  # visible is an active member of team 1
    assert has(instrument_id=version["instrument_id"])
    assert ids(h, instrument_id=version["instrument_id"]) == [opened]
    today = core.now().date()
    assert has(date_from=(today - timedelta(days=1)).isoformat())
    for params in (
        {"person_type": "candidate"},
        {"outcome": "pass"},
        {"outcome": "not_yet"},
        {"state": "released"},
        {"state": "awaiting_marking"},
        {"state": "held_for_review"},
        {"instrument_id": h.paper_a},
        {"team_id": str(h.other_team_id)},
        {"search": "hidden"},
        {"date_to": "2026-11-30"},
    ):
        assert not has(**params), params
    # Sorting by score puts it with the rows without a score.
    assert ids(h, sort="score")[-2:] == [opened, h.awaiting]
    # Leaders never see open-track rows.
    assert opened not in ids(h, "lead")


# ---- query budget -----------------------------------------------------------------------


def count_selects(h, actor="hr", **params):
    statements = []

    def record(_connection, _cursor, statement, *_):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    filters = listing.ResultFilters(**params)
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins[actor].id))
        event.listen(h.engine, "before_cursor_execute", record)
        try:
            rows, _ = listing.results(db, access, filters, 1, 100)
        finally:
            event.remove(h.engine, "before_cursor_execute", record)
    return len(statements), len(rows)


def test_statement_count_is_bounded(example):
    h = example
    dated = {"date_from": date(2026, 10, 1), "date_to": date(2026, 12, 31)}
    hr, hr_rows = count_selects(h)
    hr_dated, _ = count_selects(h, **dated)
    lead, _ = count_selects(h, "lead", sort="score")
    # count + page + employees, instruments, subjects (attempt_results); +1 time zone.
    assert (hr, hr_rows) == (5, 11)
    assert hr_dated <= hr + 1 and lead == hr
    for index in range(10):
        instrument = paper(h, f"RL{index}", team=None)
        seed(h, h.employees["hidden"].id, instrument, h.other_team_id, date(2026, 11, 14), 5.0)
        candidate_id = candidate(h, f"Budget Candidate {index}")
        seed(h, candidate_id, h.paper_a, h.team_id, date(2026, 11, 15), 6.0, False)
    more, more_rows = count_selects(h)
    assert (more, more_rows) == (hr, 31)
    assert count_selects(h, **dated)[0] == hr_dated
    assert count_selects(h, "lead", sort="score")[0] == lead
    assert count_selects(h, search="budget", sort="name")[0] == hr


def test_instrument_filter_on_a_foreign_or_unknown_test_is_empty(example):
    h = example
    with h.factory() as db:
        foreign = db.scalar(
            select(HciInstrument.id).where(HciInstrument.company_id != h.company_id)
        )
    assert ids(h, instrument_id=str(foreign or UUID(int=1))) == []


# ---- agreement with the overview (final review) -------------------------------------------


def test_overview_tiles_equal_the_list_they_link_to(example):
    """Exams taken = list total with state=released; pass rate's passes = the
    same plus outcome=pass, for the same period, team and type (HR and leader)."""
    h = example
    overview.clear_cache()
    period = {"date_from": "2026-11-04", "date_to": "2026-11-17"}
    cases = [
        ("hr", {}),
        ("hr", {"team_id": str(h.team_id)}),
        ("hr", {"team_id": str(h.other_team_id)}),
        ("hr", {"person_type": "employee"}),
        ("hr", {"person_type": "candidate"}),
        ("lead", {}),
        ("lead", {"team_id": str(h.team_id)}),
    ]
    for actor, extra in cases:
        body = stats(
            h,
            actor,
            team_id=UUID(extra["team_id"]) if "team_id" in extra else None,
            person_type=extra.get("person_type"),
        )
        params = {**period, **extra, "state": "released"}
        taken = listed(h, actor, **params)["meta"]["total"]
        passes = listed(h, actor, outcome="pass", **params)["meta"]["total"]
        judged = taken  # every released paper in the example has a pass/fail
        assert body["tiles"]["exams_taken"]["value"] == taken, (actor, extra)
        rate = round(passes * 100 / judged, 1) if judged else None
        assert body["tiles"]["pass_rate"]["value"] == rate, (actor, extra)


def test_held_results_count_equals_the_held_list(example):
    h = example
    overview.clear_cache()
    # A candidate's held result now shows in HR's list, so it counts too.
    seed(h, h.x, h.paper_b, h.team_id, date(2026, 11, 9), 9.0, True, held=True)
    held = listed(h, state="held_for_review")["meta"]["total"]
    assert held == 2
    assert stats(h)["needs_action"]["held_results"] == held


def test_candidates_switch_off_matches_everywhere(example, monkeypatch):
    h = example
    monkeypatch.setattr(settings, "candidates_enabled", False)
    overview.clear_cache()
    body = stats(h)
    # X's paper leaves every number, as it leaves the list.
    assert body["tiles"]["exams_taken"]["value"] == 5
    assert body["tiles"]["candidates_in_progress"]["value"] is None
    assert h.x not in {row["person_id"] for row in body["recent"]}
    released = {**dict(date_from="2026-11-04", date_to="2026-11-17"), "state": "released"}
    assert listed(h, **released)["meta"]["total"] == 5
    candidates = stats(h, person_type="candidate")
    assert candidates["tiles"]["exams_taken"]["value"] == 0
    assert listed(h, person_type="candidate")["meta"]["total"] == 0


def test_deleted_people_leave_the_list_like_the_export(example):
    h = example
    with h.factory() as db:
        db.get(Employee, h.employees["hidden"].id).status = "deleted"
        db.commit()
    assert set(ids(h)) == everyone(h) - {h.ids[4], h.ids[5], h.prev}
    overview.clear_cache()
    assert stats(h)["tiles"]["exams_taken"]["value"] == 4
