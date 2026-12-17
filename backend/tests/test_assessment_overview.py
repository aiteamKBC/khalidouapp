# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 019 part B: the Assessments overview statistics (assessment_overview).

Synthetic people and two published papers come from the spec 013/014
fixtures; attempts are then written directly with chosen scores and times so
every expected number below is worked out by hand from the table in
``seeded`` (scores out of 10, pass mark 8.0 on both papers).
"""

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import event, select

from app.core.exceptions import ApiError
from app.models import AdminUser
from app.models.assessments import AssessmentCandidate, AssessmentExamRequest
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_overview as overview
from app.services.assessment_access import access_for
from test_assessment_exam import exam, paper  # noqa: F401
from test_candidate_admin import cand, new_candidate, set_outcome  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

ZONE = ZoneInfo("Europe/London")  # the default catalog's scheduling zone
START, END = date(2026, 11, 4), date(2026, 11, 17)  # 14 days, weeks of 2, 9, 16 Nov


@pytest.fixture(autouse=True)
def fresh_cache():
    overview.clear_cache()
    yield
    overview.clear_cache()


# ---- seeding ---------------------------------------------------------------------------


def at(day: date, hour: int = 12) -> datetime:
    return datetime.combine(day, time(hour), ZONE).astimezone(UTC)


def seed(
    h,
    person,
    instrument,
    team,
    day,
    score=None,
    passed=None,
    *,
    released=True,
    held=False,
    reset=False,
    status="submitted",
    request_status="completed",
    request_id=None,
):
    """One exam attempt (and its request unless ``request_id``); returns the attempt id."""
    with h.factory() as db:
        if request_id is None:
            request = AssessmentExamRequest(
                company_id=h.company_id,
                employee_id=UUID(str(person)),
                instrument_id=UUID(str(instrument)),
                team_id=team,
                origin="hr_assign",
                status=request_status,
                request_key=f"ov-{uuid4()}",
            )
            db.add(request)
            db.flush()
            request_id = request.id
        submitted = at(day)
        attempt = HciAssignment(
            company_id=h.company_id,
            employee_id=UUID(str(person)),
            status=status,
            track="exam",
            form_sha256="0" * 64,
            question_sha256="0" * 64,
            encrypted_form="synthetic",
            exam_request_id=UUID(str(request_id)),
            submitted_at=submitted if status == "submitted" else None,
            score_total=Decimal(str(score)) if score is not None else None,
            passed=passed,
            result_released_at=submitted + timedelta(hours=1) if released and not held else None,
            result_held_at=submitted + timedelta(hours=1) if held else None,
            reset_at=submitted + timedelta(hours=2) if reset else None,
        )
        db.add(attempt)
        db.commit()
        return str(attempt.id)


def request(h, person, instrument, team, status):
    with h.factory() as db:
        row = AssessmentExamRequest(
            company_id=h.company_id,
            employee_id=UUID(str(person)),
            instrument_id=UUID(str(instrument)),
            team_id=team,
            origin="employee",
            status=status,
            request_key=f"ov-{uuid4()}",
        )
        db.add(row)
        db.commit()
        return str(row.id)


def candidate(h, name, team="team", exams=None):
    created = new_candidate(
        h,
        exams=[h.paper_a] if exams is None else exams,
        team=h.team_id if team == "team" else team,
        name=name,
    )
    return created["candidate"]["id"]


def candidate_row(db, candidate_id):
    return db.scalar(
        select(AssessmentCandidate).where(AssessmentCandidate.employee_id == UUID(candidate_id))
    )


def stats(h, actor="hr", date_from=START, date_to=END, team_id=None, person_type=None):
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins[actor].id))
        return overview.overview_stats(db, access, date_from, date_to, team_id, person_type)


@pytest.fixture()
def seeded(cand):
    """The worked example.

    Current period 4-17 Nov 2026 (taken):
      1 visible  A  team 1   10.0 pass   4 Nov
      2 visible  A  team 1    8.0 pass   5 Nov
      3 visible  B  team 1    6.0 fail   6 Nov
      4 hidden   A  team 2    0.5 fail  10 Nov
      5 hidden   B  team 2    9.0 pass  11 Nov
      6 cand X   A  request team 2, applied team 1   7.0 fail  12 Nov
    Never taken: a reset 10.0, a voided attempt, one awaiting marking, one held
    for HR, a candidate past retention (5.0), one after the period.
    Previous period 21 Oct - 3 Nov: visible A 4.0 fail, hidden B 9.0 pass.
    """
    h = cand
    t1, t2 = h.team_id, h.other_team_id
    visible, hidden = h.employees["visible"].id, h.employees["hidden"].id
    a, b = h.paper_a, h.paper_b
    h.x = candidate(h, "Synthetic Candidate X")
    h.y = candidate(h, "Expired Candidate Y")
    h.ids = {
        1: seed(h, visible, a, t1, date(2026, 11, 4), 10.0, True),
        2: seed(h, visible, a, t1, date(2026, 11, 5), 8.0, True),
        3: seed(h, visible, b, t1, date(2026, 11, 6), 6.0, False),
        4: seed(h, hidden, a, t2, date(2026, 11, 10), 0.5, False),
        5: seed(h, hidden, b, t2, date(2026, 11, 11), 9.0, True),
        6: seed(h, h.x, a, t2, date(2026, 11, 12), 7.0, False),
    }
    seed(h, visible, a, t1, date(2026, 11, 7), 10.0, True, reset=True)
    seed(h, visible, a, t1, date(2026, 11, 7), status="voided", released=False)
    h.awaiting = seed(h, visible, b, t1, date(2026, 11, 8), released=False)
    h.held = seed(h, visible, b, t1, date(2026, 11, 8), 9.0, True, held=True)
    seed(h, h.y, a, t1, date(2026, 11, 8), 5.0, False)
    seed(h, visible, a, t1, date(2026, 11, 18), 9.0, True)
    seed(h, visible, a, t1, date(2026, 10, 25), 4.0, False)
    seed(h, hidden, b, t2, date(2026, 11, 1), 9.0, True)
    with h.factory() as db:
        candidate_row(db, h.y).delete_after = core.now() - timedelta(minutes=1)
        db.commit()
    # Point-in-time work: one request waiting for HR, one for the leader, one
    # exam approved and ready for a code.
    request(h, visible, b, t1, "pending_hr")
    request(h, visible, a, t1, "pending_leader")
    request(h, hidden, a, t2, "approved")
    return h


# ---- HR, company wide ------------------------------------------------------------------


def test_hr_company_numbers_on_the_worked_example(seeded):
    h = seeded
    body = stats(h)
    assert body["period"] == {
        "date_from": "2026-11-04",
        "date_to": "2026-11-17",
        "previous_from": "2026-10-21",
        "previous_to": "2026-11-03",
    }
    assert body["scope"] == "company"
    assert "min_team_results" not in body
    # Both papers pass at 8.0.
    assert body["distribution_pass_mark"] == 8.0
    assert body["tiles"] == {
        "exams_taken": {"value": 6, "previous": 2},
        # 3 of 6 passed; (10 + 8 + 6 + 0.5 + 9 + 7) / 6 = 6.75 -> 6.8.
        "pass_rate": {"value": 50.0, "previous": 50.0},
        "average_score": {"value": 6.8, "previous": 6.5},
        "waiting_marking": {"value": 1},
        # X has an exam not submitted; Y is past retention.
        "candidates_in_progress": {"value": 1},
    }
    assert body["needs_action"] == {
        "requests": 1,
        "codes_ready": 1,
        "to_mark": 1,
        "held_results": 1,
        "open_problem_reports": 0,
        "forced_to_review": 0,
    }
    # Score 10 is in the last bucket; 0.5 in the first.
    assert [row["count"] for row in body["distribution"]] == [1, 0, 0, 0, 0, 0, 1, 1, 1, 2]
    assert body["distribution"][0] == {"from": 0, "to": 1, "count": 1}
    assert body["distribution"][-1] == {"from": 9, "to": 10, "count": 2}
    assert body["weekly"] == [
        {"week_start": "2026-11-02", "taken": 3},
        {"week_start": "2026-11-09", "taken": 3},
        {"week_start": "2026-11-16", "taken": 0},
    ]
    assert body["by_test"] == [
        {
            "instrument_id": h.paper_a,
            "code": "CA1",
            "title": "Exam CA1",
            "taken": 4,
            # (10 + 8 + 0.5 + 7) / 4 = 6.375 -> 6.4; 2 of 4 passed.
            "average_score": 6.4,
            "pass_rate": 50.0,
            "pass_mark": 8.0,
        },
        {
            "instrument_id": h.paper_b,
            "code": "CB1",
            "title": "Exam CB1",
            "taken": 2,
            "average_score": 7.5,
            "pass_rate": 50.0,
            "pass_mark": 8.0,
        },
    ]
    # Team 1: three employee papers by frozen team plus X by applied team.
    assert body["by_team"] == [
        {
            "team_id": str(h.team_id),
            "name": "Fixture team",
            "taken": 4,
            "pass_rate": 50.0,
        },
        # No minimum count any more (contract section 5): 0.5 fail, 9.0 pass.
        {
            "team_id": str(h.other_team_id),
            "name": "Other team",
            "taken": 2,
            "pass_rate": 50.0,
        },
    ]
    assert [row["attempt_id"] for row in body["recent"]] == [h.ids[n] for n in (6, 5, 4, 3, 2, 1)]
    newest = body["recent"][0]
    assert newest == {
        "attempt_id": h.ids[6],
        "person_id": h.x,
        "name": "Synthetic Candidate X",
        "person_type": "candidate",
        "code": "CA1",
        "title": "Exam CA1",
        "score": 7.0,
        "passed": False,
        "released_at": at(date(2026, 11, 12), 13).isoformat(),
    }
    assert body["recent"][1]["person_type"] == "employee"
    assert body["generated_at"]


def test_needs_action_equals_the_list_endpoints(seeded):
    h = seeded

    def total(path, actor="hr", **params):
        # A page past the end: meta.total only (synthetic attempts hold no sealed form).
        response = h.api("GET", path, actor, params={**params, "page": 50})
        assert response.status_code == 200, response.text
        return response.json()["meta"]["total"]

    hr = stats(h)["needs_action"]
    assert hr["requests"] == total("/assessments/exam-requests", stage="hr")
    assert hr["codes_ready"] == total("/assessments/exam-codes/ready")
    assert hr["to_mark"] == total("/assessments/marking")
    # No list of held results exists: the one seeded held paper.
    assert hr["held_results"] == 1

    lead = stats(h, "lead")["needs_action"]
    assert lead == {
        "requests": 1,
        "codes_ready": None,
        "to_mark": 0,
        "held_results": None,
        "open_problem_reports": None,
        "forced_to_review": 0,
    }
    assert lead["requests"] == total("/assessments/exam-requests", "lead", stage="leader")
    assert lead["to_mark"] == total("/assessments/marking", "lead")


def test_filters_team_and_person_type(seeded):
    h = seeded
    team1 = stats(h, team_id=h.team_id)
    assert team1["tiles"]["exams_taken"]["value"] == 4
    assert {row["attempt_id"] for row in team1["recent"]} == {h.ids[n] for n in (1, 2, 3, 6)}
    assert team1["tiles"]["waiting_marking"]["value"] == 1
    assert team1["tiles"]["candidates_in_progress"]["value"] == 1
    team2 = stats(h, team_id=h.other_team_id)
    # X's request names team 2, but a candidate counts for the team applied to.
    assert {row["attempt_id"] for row in team2["recent"]} == {h.ids[4], h.ids[5]}
    assert team2["tiles"]["waiting_marking"]["value"] == 0
    assert team2["tiles"]["candidates_in_progress"]["value"] == 0

    employees = stats(h, person_type="employee")
    assert employees["tiles"]["exams_taken"] == {"value": 5, "previous": 2}
    assert (
        employees["tiles"]["candidates_in_progress"]["value"] is None
    )  # employees only: no candidate count
    assert employees["tiles"]["waiting_marking"]["value"] == 1
    candidates = stats(h, person_type="candidate")
    assert candidates["tiles"]["exams_taken"] == {"value": 1, "previous": 0}
    assert candidates["tiles"]["pass_rate"] == {"value": 0.0, "previous": None}
    assert candidates["tiles"]["waiting_marking"]["value"] == 0
    assert [row["team_id"] for row in candidates["by_team"]] == [str(h.team_id)]


def test_candidates_in_progress_rules(seeded):
    h = seeded
    assert stats(h)["tiles"]["candidates_in_progress"]["value"] == 1
    # A candidate whose every exam is submitted is no longer in progress.
    done = candidate(h, "Done Candidate")
    with h.factory() as db:
        request_id = db.scalar(
            select(AssessmentExamRequest.id).where(AssessmentExamRequest.employee_id == UUID(done))
        )
    seed(h, done, h.paper_a, None, date(2026, 11, 9), 9.0, True, request_id=request_id)
    hired = candidate(h, "Hired Candidate")
    assert set_outcome(h, hired, "hired").status_code == 200
    overview.clear_cache()
    assert stats(h)["tiles"]["candidates_in_progress"]["value"] == 1
    # Done's paper counts as taken (released in the period).
    assert stats(h, person_type="candidate")["tiles"]["exams_taken"]["value"] == 2


def test_nothing_taken_gives_null_rates(seeded):
    h = seeded
    body = stats(h, date_from=date(2025, 1, 1), date_to=date(2025, 1, 31))
    assert body["tiles"]["exams_taken"] == {"value": 0, "previous": 0}
    assert body["tiles"]["pass_rate"] == {"value": None, "previous": None}
    assert body["tiles"]["average_score"] == {"value": None, "previous": None}
    assert body["by_test"] == [] and body["by_team"] == [] and body["recent"] == []
    assert [row["count"] for row in body["distribution"]] == [0] * 10
    assert body["distribution_pass_mark"] is None
    assert [row["week_start"] for row in body["weekly"]][0] == "2024-12-30"
    assert all(row["taken"] == 0 for row in body["weekly"])
    # Point-in-time numbers do not depend on the period.
    assert body["tiles"]["waiting_marking"]["value"] == 1


def test_team_rate_has_no_minimum_and_is_null_only_when_nothing_marked(seeded):
    h = seeded
    # One result alone still has a rate.
    one = stats(h, date_from=date(2026, 11, 12), date_to=date(2026, 11, 12))
    assert one["by_team"] == [
        {"team_id": str(h.team_id), "name": "Fixture team", "taken": 1, "pass_rate": 0.0}
    ]
    # A released paper without a pass/fail counts as taken but gives no rate.
    seed(h, h.employees["hidden"].id, h.paper_a, h.other_team_id, date(2026, 11, 20), 5.0, None)
    overview.clear_cache()
    alone = stats(h, date_from=date(2026, 11, 20), date_to=date(2026, 11, 20))
    assert alone["by_team"] == [
        {"team_id": str(h.other_team_id), "name": "Other team", "taken": 1, "pass_rate": None}
    ]


def test_distribution_pass_mark_is_null_when_tests_differ(seeded):
    h = seeded
    assert stats(h)["distribution_pass_mark"] == 8.0
    with h.factory() as db:
        instrument = db.get(HciInstrument, UUID(h.paper_b))
        instrument.pass_mark = Decimal("6.5")
        db.commit()
    overview.clear_cache()
    assert stats(h)["distribution_pass_mark"] is None
    # Only paper B taken in this period: its own mark.
    only_b = stats(h, date_from=date(2026, 11, 6), date_to=date(2026, 11, 6))
    assert only_b["distribution_pass_mark"] == 6.5


# ---- leaders ---------------------------------------------------------------------------


def test_leader_sees_only_his_teams_and_never_candidates(seeded):
    h = seeded
    body = stats(h, "lead")
    assert body["scope"] == "teams"
    # Only team 1 employee papers 1-3; X (applied team 1) is a candidate.
    assert body["tiles"]["exams_taken"] == {"value": 3, "previous": 1}
    assert body["tiles"]["pass_rate"]["value"] == 66.7
    assert body["tiles"]["average_score"]["value"] == 8.0
    assert body["tiles"]["waiting_marking"] == {"value": 1}
    assert body["tiles"]["candidates_in_progress"] == {"value": None}
    assert [row["attempt_id"] for row in body["recent"]] == [h.ids[n] for n in (3, 2, 1)]
    assert body["by_team"] == [
        {
            "team_id": str(h.team_id),
            "name": "Fixture team",
            "taken": 3,
            "pass_rate": 66.7,
        }
    ]
    assert stats(h, "lead", team_id=h.team_id)["tiles"]["exams_taken"]["value"] == 3
    assert stats(h, "lead", person_type="employee")["tiles"]["exams_taken"]["value"] == 3


@pytest.mark.parametrize(
    ("actor", "kwargs", "status", "code"),
    [
        ("lead", {"person_type": "candidate"}, 403, "ASSESSMENTS_FORBIDDEN"),
        # Another team: 404 like every assessments list (never confirms it exists).
        ("lead", {"team_id": "other"}, 404, "ASSESSMENTS_NOT_FOUND"),
        ("empty", {}, 403, "ASSESSMENTS_FORBIDDEN"),
    ],
)
def test_refusals(seeded, actor, kwargs, status, code):
    h = seeded
    if kwargs.get("team_id") == "other":
        kwargs = {"team_id": h.other_team_id}
    with pytest.raises(ApiError) as refused:
        stats(h, actor, **kwargs)
    assert (refused.value.status_code, refused.value.code) == (status, code)


def test_general_admin_is_company_wide_and_other_company_sees_nothing(seeded):
    h = seeded
    assert stats(h, "owner")["tiles"]["exams_taken"]["value"] == 6
    foreign = stats(h, "foreign")
    assert foreign["tiles"]["exams_taken"]["value"] == 0
    assert foreign["recent"] == [] and foreign["tiles"]["waiting_marking"]["value"] == 0


# ---- cache -----------------------------------------------------------------------------


def test_cache_holds_for_60_seconds_and_is_keyed_by_scope(seeded, monkeypatch):
    h = seeded
    clock = [1000.0]
    monkeypatch.setattr(overview, "_clock", lambda: clock[0])
    first = stats(h)
    seed(h, h.employees["visible"].id, h.paper_b, h.team_id, date(2026, 11, 13), 9.0, True)
    clock[0] += 59
    assert stats(h) == first
    # A leader never gets HR's entry (and the reverse).
    lead = stats(h, "lead")
    assert lead["scope"] == "teams" and lead["tiles"]["exams_taken"]["value"] == 4
    assert stats(h)["tiles"]["exams_taken"]["value"] == 6
    # Other filters are other entries.
    assert stats(h, team_id=h.team_id)["tiles"]["exams_taken"]["value"] == 5
    clock[0] += 2
    assert stats(h)["tiles"]["exams_taken"]["value"] == 7
    # A changed copy never leaks back into the cache.
    stats(h)["tiles"]["exams_taken"]["value"] = -1
    assert stats(h)["tiles"]["exams_taken"]["value"] == 7


def test_cache_is_bounded(seeded, monkeypatch):
    h = seeded
    monkeypatch.setattr(overview, "CACHE_SIZE", 3)
    for offset in range(5):
        stats(h, date_from=START - timedelta(days=offset))
    assert len(overview._cache) == 3


# ---- query budget ----------------------------------------------------------------------


def count_selects(h, actor="hr", **kwargs):
    statements = []

    def record(_connection, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    overview.clear_cache()
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins[actor].id))
        event.listen(h.engine, "before_cursor_execute", record)
        try:
            overview.overview_stats(
                db, access, kwargs.get("date_from", START), END, kwargs.get("team_id"), None
            )
        finally:
            event.remove(h.engine, "before_cursor_execute", record)
    return len(statements)


def test_query_count_is_fixed(seeded):
    h = seeded
    hr, lead = count_selects(h), count_selects(h, "lead")
    assert hr == lead == 6
    # A year of weeks and many more attempts, people and tests: same count.
    for index in range(12):
        instrument = paper(h, f"QB{index}", team=None)
        seed(h, h.employees["hidden"].id, instrument, h.other_team_id, date(2026, 11, 14), 5.0)
        candidate(h, f"Budget Candidate {index}")
    assert count_selects(h, date_from=END - timedelta(days=365)) == hr
    assert count_selects(h, "lead") == lead
    # Recent stops at ten, newest first.
    body = stats(h)
    assert len(body["recent"]) == 10
    released = [row["released_at"] for row in body["recent"]]
    assert released == sorted(released, reverse=True)
    # A cached answer costs only the time zone lookup.
    statements = []

    def record(_connection, _cursor, statement, *_):
        statements.append(statement)

    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins["hr"].id))
        event.listen(h.engine, "before_cursor_execute", record)
        try:
            assert overview.overview_stats(db, access, START, END, None, None) == body
        finally:
            event.remove(h.engine, "before_cursor_execute", record)
    assert len(statements) == 1


# ---- HTTP: validation and defaults -----------------------------------------------------


def test_route_validation_and_default_period(seeded):
    h = seeded

    def get(actor="hr", **params):
        return h.api("GET", "/assessments/overview/stats", actor, params=params)

    ok = get(date_from="2026-11-04", date_to="2026-11-17")
    assert ok.status_code == 200, ok.text
    assert data(ok)["tiles"]["exams_taken"]["value"] == 6
    today = core.now().astimezone(ZONE).date()
    period = data(get())["period"]
    assert period == {
        "date_from": (today - timedelta(days=29)).isoformat(),
        "date_to": today.isoformat(),
        "previous_from": (today - timedelta(days=59)).isoformat(),
        "previous_to": (today - timedelta(days=30)).isoformat(),
    }
    backwards = get(date_from="2026-11-17", date_to="2026-11-04")
    assert backwards.status_code == 400
    assert backwards.json()["error"]["code"] == "VALIDATION_ERROR"
    for params in (
        {"date_from": "04/11/2026"},
        {"date_from": "2026-13-01"},
        {"person_type": "visitor"},
        {"team_id": "not-a-uuid"},
    ):
        assert get(**params).status_code == 422, params
    assert get(date_from="2024-01-01", date_to="2026-01-01").status_code == 400
    assert get("lead", person_type="candidate").status_code == 403
    assert get("lead", team_id=str(h.other_team_id)).status_code == 404


def test_presets_and_explicit_dates_win(seeded):
    h = seeded

    def period(**params):
        response = h.api("GET", "/assessments/overview/stats", "hr", params=params)
        assert response.status_code == 200, response.text
        return data(response)["period"]

    today = core.now().astimezone(ZONE).date()
    for preset, days in (("7d", 7), ("30d", 30), ("90d", 90)):
        found = period(preset=preset)
        assert found["date_to"] == today.isoformat()
        assert found["date_from"] == (today - timedelta(days=days - 1)).isoformat()
    year = period(preset="year")
    assert year["date_from"] == date(today.year, 1, 1).isoformat()
    assert year["date_to"] == today.isoformat()
    # Explicit dates win over the preset.
    assert period(preset="7d", date_from="2026-11-04", date_to="2026-11-17")["date_from"] == (
        "2026-11-04"
    )
    assert period(preset="year", date_to="2026-11-17")["date_from"] == "2026-10-19"
    bad = h.api("GET", "/assessments/overview/stats", "hr", params={"preset": "2y"})
    assert bad.status_code == 422
