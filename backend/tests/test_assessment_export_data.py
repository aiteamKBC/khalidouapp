# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 018 agent A: the data of a bulk results export (assessment_export_data).

Synthetic people take synthetic papers over HTTP (the spec 013/014 fixtures);
the service is then called directly with each admin's access. Expected values
are worked out by hand from the paper (test_assessment_station: WEAK -> 3 of 5
correct, 6.0 not yet; GOOD -> 4 of 5, 8.0 pass; pass mark 8).
"""

import json
from datetime import timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select

from app.core.exceptions import ApiError
from app.models import AdminUser, Employee
from app.models.assessments import AssessmentCandidate, AssessmentExamRequest
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_export_data as export
from app.services import assessment_report
from app.services.assessment_access import access_for
from test_assessment_exam import KEYS, METHODOLOGY, MOMENT, NUMERIC_KEY, exam, paper  # noqa: F401
from test_assessment_report import ai, mark_all, summarise, taken  # noqa: F401
from test_assessment_station import GOOD, WEAK
from test_candidate_admin import cand, candidate_detail, new_candidate  # noqa: F401
from test_candidate_station import Recorder
from test_candidate_station import take as candidate_take
from test_hci_foundation import data, hci_api  # noqa: F401

# ---- helpers ----------------------------------------------------------------------------


def run(h, fn, scope=None, actor="hr"):
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins[actor].id))
        return fn(db, access, scope if scope is not None else {"source": "results"})


def scope(people=None, source="results", **filters):
    return {"source": source, "people": people, "filters": filters}


def candidate_with_result(h, name="Synthetic Candidate", answers=WEAK, team="team"):
    created = new_candidate(
        h, exams=[h.paper_a], team=h.team_id if team == "team" else None, name=name
    )
    candidate, password = created["candidate"], created["temporary_password"]
    call = Recorder(h)
    token = data(
        call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )["session_token"]
    listed = data(call("GET", "/exams", token))
    candidate_take(call, token, listed["exams"][0]["request_id"], answers=answers)
    return candidate["id"]


def candidate_attempt(h, candidate_id):
    return candidate_detail(h, candidate_id)["exams"][0]["attempt_id"]


def emp(h, who="visible"):
    return str(h.employees[who].id)


def person(body, employee_id):
    return next(row for row in body["people"] if row["employee_id"] == str(employee_id))


# ---- permissions ------------------------------------------------------------------------


@pytest.mark.parametrize("actor", ["lead", "empty"])
def test_leaders_and_non_hr_admins_get_403(exam, actor):
    h = exam
    taken(h)
    for fn in (export.collect, export.preview):
        with pytest.raises(ApiError) as refused:
            run(h, fn, actor=actor)
        assert refused.value.status_code == 403
        assert refused.value.code == "ASSESSMENTS_HR_REQUIRED"
    # General admin and HR may.
    assert run(h, export.preview, actor="owner")["people_count"] == 1
    assert run(h, export.preview)["people_count"] == 1


def test_a_fake_hr_flag_is_still_company_scoped(exam):
    """The foreign company's general admin sees none of this company's people."""
    h = exam
    taken(h)
    assert run(h, export.collect, actor="foreign")["people"] == []


# ---- shape and released-only ------------------------------------------------------------


def test_collect_holds_released_attempts_with_part0_counts(exam, ai):
    h = exam
    weak = taken(h, answers=WEAK)
    held = taken(h, answers=WEAK)
    reset = taken(h, answers=WEAK)
    good = taken(h, answers=GOOD)  # last: passing level 1 closes the other level-1 papers
    with h.factory() as db:
        row = db.get(HciAssignment, UUID(held))
        row.result_held_at, row.result_released_at = row.result_released_at, None
        db.get(HciAssignment, UUID(reset)).reset_at = core.now()
        db.commit()

    body = run(h, export.collect)
    assert body["people_count"] == 1 and body["attempt_count"] == 2
    visible = person(body, emp(h))
    assert {k: visible[k] for k in ("type", "name", "role", "team")} == {
        "type": "employee",
        "name": "Fixture visible",
        "role": "Engineer",
        "team": "Fixture team",
    }
    assert visible["summary"] is None and visible["notes"] == []
    attempts = {row["attempt_id"]: row for row in visible["attempts"]}
    assert set(attempts) == {weak, good}
    assert attempts[weak]["score"] == 6.0 and attempts[weak]["passed"] is False
    assert attempts[good]["score"] == 8.0 and attempts[good]["passed"] is True
    assert attempts[weak]["pass_mark"] == 8.0
    assert (attempts[weak]["correct"], attempts[weak]["wrong"]) == (3, 2)
    assert (attempts[good]["correct"], attempts[good]["wrong"]) == (4, 1)
    assert attempts[weak]["not_answered"] == attempts[weak]["person_marked"] == 0
    assert {s["name"]: s["score"] for s in attempts[good]["sections"]} == {
        "All questions": 8.0,
        "Numbers": 10.0,
    }
    assert attempts[weak]["marking_mode"] == "auto"
    assert attempts[weak]["time_allowed_minutes"] == 30
    assert attempts[weak]["left_page_count"] == 0
    # Sorted by code then submitted time; one test column per instrument.
    codes = [row["code"] for row in visible["attempts"]]
    assert codes == sorted(codes)
    assert [t["code"] for t in body["tests"]] == sorted(t["code"] for t in body["tests"])
    # Two released tests; the held and reset papers have no column.
    assert len(body["tests"]) == 2

    # The batched counts equal the report's own answer sheets (one person path).
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins["hr"].id))
        built = assessment_report.build_report(db, access, UUID(emp(h)), None)
    for sheet in built["sheets"]:
        expected = export.counts(sheet["items"])
        got = attempts[sheet["attempt_id"]]
        assert {key: got[key] for key in expected} == expected


def test_person_marked_counts_and_grouped_notes(exam, ai):
    h = exam
    marked = taken(h, answers={**WEAK, "W1": "My design"}, free_text=True, marker_mode="human")
    mark_all(h, marked, {"Q1": 0, "Q2": 1, "Q3": 1, "Q4": 0, "Q5": 1, "W1": 3}, "Overall fine")
    body = run(h, export.collect)
    row = person(body, emp(h))["attempts"][0]
    # Keyed questions show right / wrong from the key; the written one is person-marked.
    assert (row["correct"], row["wrong"], row["not_answered"], row["person_marked"]) == (3, 2, 0, 1)
    assert row["marking_mode"] == "human"
    assert row["feedback"] == "Overall fine"
    notes = person(body, emp(h))["notes"]
    assert [(n["kind"], n["code"]) for n in notes] == [
        ("mark_differs", row["code"]),
        ("no_key", row["code"]),
    ]
    assert notes[0]["text"] == "on questions 1 and 2 the saved mark differs from the answer key"
    assert notes[1]["text"] == "question 6 has no answer key and was marked by a person"


# ---- filters ----------------------------------------------------------------------------


def test_each_filter(cand, ai):
    h = cand
    weak = taken(h, answers=WEAK)
    good = taken(h, answers=GOOD)
    candidate = candidate_with_result(h, answers=GOOD)
    other_team = candidate_with_result(h, name="Elsewhere Candidate", team=None)

    def ids(**kwargs):
        body = run(h, export.collect, scope(**kwargs))
        return {a["attempt_id"] for p in body["people"] for a in p["attempts"]}, {
            p["employee_id"] for p in body["people"]
        }

    everyone = ids()[1]
    assert everyone == {emp(h), candidate, other_team}
    with h.factory() as db:
        instrument = db.scalar(
            select(AssessmentExamRequest.instrument_id)
            .join(HciAssignment, HciAssignment.exam_request_id == AssessmentExamRequest.id)
            .where(HciAssignment.id == UUID(good))
        )
    assert ids(instrument_id=str(instrument))[0] == {good}
    assert weak not in ids(outcome="pass")[0] and good in ids(outcome="pass")[0]
    assert ids(outcome="not_yet")[0] >= {weak} and good not in ids(outcome="not_yet")[0]
    assert ids(person_type="employee")[1] == {emp(h)}
    assert ids(person_type="candidate")[1] == {candidate, other_team}
    assert ids(source="candidates")[1] == {candidate, other_team}
    # Team: employees by the request's frozen team, candidates by the team applied to.
    assert ids(team_id=str(h.team_id))[1] == {emp(h), candidate}
    assert ids(team_id=str(h.other_team_id))[1] == set()
    today = core.now().date()
    assert ids(date_from=str(today - timedelta(days=1)))[1] == everyone
    assert ids(date_from=str(today + timedelta(days=2)))[1] == set()
    assert ids(date_to=str(today - timedelta(days=2)))[1] == set()
    # Ticked people: filters narrow attempts, not people; a person with no
    # released attempt is still listed with none.
    picked = ids(people=[emp(h), emp(h, "hidden")], outcome="pass")
    assert picked == ({good}, {emp(h), emp(h, "hidden")})
    # Ticked on the Candidates screen: candidates only.
    assert ids(people=[emp(h), candidate], source="candidates")[1] == {candidate}
    hidden = person(run(h, export.collect, scope(people=[emp(h, "hidden")])), emp(h, "hidden"))
    assert hidden["attempts"] == [] and hidden["team"] == "Other team"

    preview = run(h, export.preview, scope(person_type="employee"))
    assert preview == {
        "people_count": 1,
        "attempt_count": 2,
        "missing_summaries": 1,
        "missing_summary_people": [emp(h)],
        "stale_summaries": 0,
        "sync": True,
    }
    # A ticked person without a released attempt is not "missing" a summary.
    ticked = run(h, export.preview, scope(people=[emp(h, "hidden")]))
    assert (ticked["people_count"], ticked["missing_summaries"]) == (1, 0)
    assert ticked["missing_summary_people"] == []
    with pytest.raises(ApiError) as bad:
        run(h, export.collect, scope(outcome="maybe"))
    assert bad.value.status_code == 422


def test_search_filter_names_case_insensitive_and_literal(cand, ai):
    """Spec 019: ``search`` narrows people by name (the Results list rule)."""
    h = cand
    taken(h, answers=GOOD)
    candidate = candidate_with_result(h, name="Synthetic Candidate", answers=GOOD)

    def people(**kwargs):
        body = run(h, export.collect, scope(**kwargs))
        return {p["employee_id"] for p in body["people"]}

    assert people(search="SYNTHETIC cand") == {candidate}
    assert people(search="fixture VIS") == {emp(h)}
    # LIKE wildcards are taken literally.
    assert people(search="%") == set() and people(search="_") == set()
    assert people(search="Fixture", person_type="candidate") == set()
    assert run(h, export.preview, scope(search="synthetic"))["people_count"] == 1
    # Ticked rows are not narrowed by the search (like type and team).
    assert people(people=[emp(h)], search="synthetic") == {emp(h)}
    with pytest.raises(ApiError) as bad:
        run(h, export.collect, scope(search="x" * 121))
    assert bad.value.status_code == 422


def test_candidates_switch_off_leaves_candidates_out(cand, ai, monkeypatch):
    """Final review: as the Results list, no candidate while the switch is off."""
    from app.core.config import settings

    h = cand
    taken(h, answers=GOOD)
    candidate = candidate_with_result(h, answers=GOOD)
    assert {p["employee_id"] for p in run(h, export.collect)["people"]} == {emp(h), candidate}
    monkeypatch.setattr(settings, "candidates_enabled", False)
    assert {p["employee_id"] for p in run(h, export.collect)["people"]} == {emp(h)}
    assert run(h, export.preview)["people_count"] == 1
    # Ticked rows too.
    ticked = run(h, export.collect, scope(people=[emp(h), candidate]))
    assert {p["employee_id"] for p in ticked["people"]} == {emp(h)}


def test_candidate_fields_and_retention(cand, ai):
    h = cand
    kept = candidate_with_result(h, name="Kept Candidate")
    gone = candidate_with_result(h, name="Expired Candidate")
    with h.factory() as db:
        row = db.scalar(
            select(AssessmentCandidate).where(AssessmentCandidate.employee_id == UUID(gone))
        )
        row.delete_after = core.now() - timedelta(minutes=1)
        later = db.scalar(
            select(AssessmentCandidate).where(AssessmentCandidate.employee_id == UUID(kept))
        )
        later.delete_after = core.now() + timedelta(days=30)
        db.commit()
    body = run(h, export.collect, scope(source="candidates"))
    assert [p["employee_id"] for p in body["people"]] == [kept]
    entry = body["people"][0]
    assert (entry["type"], entry["role"], entry["team"]) == (
        "candidate",
        "Python developer",
        "Fixture team",
    )
    # Not even when ticked.
    ticked = run(h, export.collect, scope(people=[kept, gone]))
    assert [p["employee_id"] for p in ticked["people"]] == [kept]
    assert run(h, export.preview, scope(people=[gone]))["people_count"] == 0
    # A deleted person is never exported.
    with h.factory() as db:
        db.get(Employee, UUID(kept)).status = "deleted"
        db.commit()
    assert run(h, export.collect, scope(source="candidates"))["people"] == []


# ---- summaries --------------------------------------------------------------------------


def test_live_summary_missing_and_stale_never_generated(cand, ai):
    h = cand
    weak = taken(h, answers=WEAK)
    candidate = candidate_with_result(h, name="سارة أحمد")
    assert person(run(h, export.collect), emp(h))["summary"] is None
    summarise(h, emp(h), [weak])
    calls = len(ai.calls)

    body = run(h, export.collect)
    summary = person(body, emp(h))["summary"]
    assert summary["stale"] is False and summary["language"] == "en"
    assert summary["text"].startswith("Solid on most choice questions")
    assert summary["strengths"] and summary["needs_checking"] and summary["next_step"]
    assert summary["generated_at"]
    assert person(body, candidate)["summary"] is None
    assert run(h, export.preview) == {
        "people_count": 2,
        "attempt_count": 2,
        "missing_summaries": 1,
        "missing_summary_people": [candidate],
        "stale_summaries": 0,
        "sync": True,
    }
    # Another released attempt means the summary no longer covers every result.
    taken(h, answers=GOOD)
    assert person(run(h, export.collect), emp(h))["summary"]["stale"] is True
    assert run(h, export.preview)["stale_summaries"] == 1
    assert len(ai.calls) == calls  # the export never asks the AI


def test_stale_after_a_saved_result_changes(exam, ai):
    h = exam
    weak = taken(h, answers=WEAK)
    summarise(h, emp(h), [weak])
    assert person(run(h, export.collect), emp(h))["summary"]["stale"] is False
    with h.factory() as db:
        row = db.get(HciAssignment, UUID(weak))
        row.score_total, row.revision = Decimal("7.0"), row.revision + 1
        db.commit()
    assert person(run(h, export.collect), emp(h))["summary"]["stale"] is True


# ---- size and sync ----------------------------------------------------------------------


def test_too_large_and_sync_limit(cand, ai, monkeypatch):
    from app.core.config import settings

    h = cand
    taken(h)
    candidate_with_result(h)
    with pytest.raises(ApiError) as big:
        run(h, export.collect, scope(people=[str(uuid4()) for _ in range(2001)]))
    assert (big.value.status_code, big.value.code) == (400, "EXPORT_TOO_LARGE")
    monkeypatch.setattr(export, "MAX_PEOPLE", 1)
    for fn in (export.collect, export.preview):
        with pytest.raises(ApiError) as big:
            run(h, fn)
        assert big.value.code == "EXPORT_TOO_LARGE"
    monkeypatch.setattr(export, "MAX_PEOPLE", 2000)
    monkeypatch.setattr(settings, "assessment_export_sync_limit", 1)
    assert run(h, export.preview)["sync"] is False


# ---- no answer keys -----------------------------------------------------------------------

FORBIDDEN_TEXT = (
    "correct_answer",
    "answer_text",
    "prompt",
    "Synthetic question",
    "Option ",
    "Type three quarters",
    "Explain your design",
    "My design",
    "Synthetic rubric",
    "rubric",
    METHODOLOGY,
    NUMERIC_KEY,
    "3/4",
    "keys",
    "guide",
)


def keyed_export(h):
    """An export of a person-marked paper with keys, a written answer and a guide."""
    taken(h, answers=WEAK)
    marked = taken(h, answers={**GOOD, "W1": "My design"}, free_text=True, marker_mode="human")
    mark_all(h, marked, {"Q1": 1, "Q2": 1, "Q3": 0, "Q4": 1, "Q5": 1, "W1": 4})
    return run(h, export.collect)


def test_no_answer_keys_questions_or_answers_in_the_data(exam, ai):
    h = exam
    body = keyed_export(h)
    text = MOMENT.sub("", json.dumps(body, ensure_ascii=False))
    for forbidden in FORBIDDEN_TEXT:
        assert forbidden not in text, forbidden
    # No per-question entries at all: only counts.
    allowed = {
        "attempt_id",
        "instrument_id",
        "code",
        "title",
        "score",
        "pass_mark",
        "passed",
        "sections",
        "correct",
        "wrong",
        "not_answered",
        "person_marked",
        "ai_marked",
        "submitted_at",
        "time_allowed_minutes",
        "left_page_count",
        "left_page_seconds",
        # Spec 021: person | time_up | forced (null for older attempts).
        "submit_reason",
        "marking_mode",
        "feedback",
    }
    for entry in body["people"]:
        for attempt in entry["attempts"]:
            assert set(attempt) == allowed
    assert set(KEYS) & set(body["people"][0]["attempts"][0]) == set()


# ---- query budget -----------------------------------------------------------------------


def count_selects(h, fn, scope_value=None):
    statements = []

    def record(_connection, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(h.engine, "before_cursor_execute", record)
    try:
        run(h, fn, scope_value)
    finally:
        event.remove(h.engine, "before_cursor_execute", record)
    return len(statements)


def test_query_count_does_not_grow_with_people(cand, ai):
    h = cand
    weak = taken(h, answers=WEAK)
    summarise(h, emp(h), [weak])
    marked = taken(h, answers={**WEAK, "W1": "Draft"}, free_text=True, marker_mode="human")
    mark_all(h, marked, {"Q1": 1, "Q2": 0, "Q3": 1, "Q4": 0, "Q5": 1, "W1": 2})
    one_collect = count_selects(h, export.collect)
    one_preview = count_selects(h, export.preview)
    for index in range(3):
        cid = candidate_with_result(h, name=f"Budget Candidate {index}")
        summarise(h, cid, [candidate_attempt(h, cid)])
    assert run(h, export.preview)["people_count"] == 4
    assert count_selects(h, export.collect) == one_collect
    assert count_selects(h, export.preview) == one_preview
    assert one_collect <= 10 and one_preview <= 6


# ---- scope objects and the missing-summary list ---------------------------------------


class Filters:
    """Attribute and key access, like the route's frozen ``ExportScope``."""

    def __init__(self, **values):
        self.__dict__.update(values)

    def __getitem__(self, key):
        return self.__dict__[key]


def test_scope_object_with_attribute_and_key_access(cand, ai):
    h = cand
    taken(h, answers=WEAK)
    candidate = candidate_with_result(h)
    filters = Filters(
        team_id=None,
        instrument_id=None,
        date_from=None,
        date_to=None,
        person_type="candidate",
        outcome=None,
    )
    value = Filters(source="results", people=None, filters=filters)
    assert value.filters.person_type == value["filters"]["person_type"]
    body = run(h, export.collect, value)
    assert [p["employee_id"] for p in body["people"]] == [candidate]
    assert run(h, export.preview, value)["people_count"] == 1
    # A plain dict without filters means no filters.
    assert run(h, export.preview, {"source": "results"})["people_count"] == 2


def test_missing_summary_people_are_sorted_and_capped(cand, ai, monkeypatch):
    h = cand
    taken(h, answers=WEAK)
    zed = candidate_with_result(h, name="Zed Candidate")
    amy = candidate_with_result(h, name="amy Candidate")
    body = run(h, export.preview)
    # Sorted like collect's people: type (candidate before employee), then name.
    assert body["missing_summary_people"] == [amy, zed, emp(h)]
    assert body["missing_summaries"] == 3
    order = [p["employee_id"] for p in run(h, export.collect)["people"]]
    assert order == body["missing_summary_people"]
    monkeypatch.setattr(export, "MISSING_LIST_LIMIT", 2)
    capped = run(h, export.preview)
    assert capped["missing_summary_people"] == [amy, zed]
    assert capped["missing_summaries"] == 3
