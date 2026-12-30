# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 2: monthly snapshots, backfill, freezing, quality and team placement.

Synthetic data only. Expected values are worked out by hand from the request:
low is 1 to 4, middle 5 to 7, high 8 to 10; a month is a calendar month in the
company timezone (Europe/London in the fixture); the latest submitted attempt
of a person, test and month counts; a month is final once it has ended.
"""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.core.config import settings
from app.domain.assessments import period_figures as rules
from app.models import AuditLog, Employee, TeamMember
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.models.questionnaires import (
    AssessmentPeriod,
    AssessmentPeriodFigure,
    AssessmentPeriodParticipation,
    AssessmentPeriodScore,
)
from app.services import assessment_periods
from questionnaire_seed import World, moment
from test_assessment_exam import exam  # noqa: F401
from test_assessment_open import enabled, hci_me, roll  # noqa: F401
from test_hci_delivery import source
from test_hci_foundation import data, hci_api  # noqa: F401


@pytest.fixture()
def world(exam):
    seeded = World(exam)
    yield seeded
    seeded.close()


def figure(world, period, test, topic, scope="company", variant="all"):
    with world.h.factory() as db:
        row = db.scalar(
            select(AssessmentPeriodFigure).where(
                AssessmentPeriodFigure.period == moment(period).date(),
                AssessmentPeriodFigure.instrument_id == test[0],
                AssessmentPeriodFigure.dimension == topic,
                AssessmentPeriodFigure.scope_key == str(scope),
                AssessmentPeriodFigure.variant == variant,
            )
        )
        if row is None:
            return None
        return (
            float(row.mean),
            row.answer_count,
            (row.low_count, row.middle_count, row.high_count),
        )


def counts(world, period, test, scope="company"):
    with world.h.factory() as db:
        return tuple(
            db.execute(
                select(
                    AssessmentPeriodParticipation.assigned_count,
                    AssessmentPeriodParticipation.submitted_count,
                    AssessmentPeriodParticipation.flagged_count,
                ).where(
                    AssessmentPeriodParticipation.period == moment(period).date(),
                    AssessmentPeriodParticipation.instrument_id == test[0],
                    AssessmentPeriodParticipation.scope_key == str(scope),
                )
            ).first()
            or ()
        )


def month(world, period):
    with world.h.factory() as db:
        return db.scalar(
            select(AssessmentPeriod).where(AssessmentPeriod.period == moment(period).date())
        )


def rows(world, **where):
    with world.h.factory() as db:
        query = select(AssessmentPeriodScore)
        for key, value in where.items():
            query = query.where(getattr(AssessmentPeriodScore, key) == value)
        return list(db.scalars(query))


# ---- pure rules --------------------------------------------------------------------------


def test_bands_round_half_up_and_other_scales_are_mapped():
    assert [rules.band(value) for value in (1, 4, 4.4, 4.5, 7.4, 7.5, 10)] == [
        "low",
        "low",
        "low",
        "middle",
        "middle",
        "high",
        "high",
    ]
    # 1-5 scale: 3 -> 1 + 2 * 9 / 4 = 5.5 -> 6 middle; 4 -> 7.75 -> 8 high; 2 -> 3.25 low.
    assert [rules.band(value, 1, 5) for value in (2, 3, 4)] == ["low", "middle", "high"]
    # 0-10 scale: 0 -> 1 low, 10 -> 10 high.
    assert [rules.band(value, 0, 10) for value in (0, 10)] == ["low", "high"]


def test_rounding_and_change_use_the_shown_figures():
    assert rules.round1(Decimal("7.25")) == 7.3 and rules.round1(None) is None
    # 7.25 shows 7.3 and 7.04 shows 7.0: the change shown is 0.3, not 0.2.
    assert rules.change(Decimal("7.25"), Decimal("7.04")) == 0.3
    assert rules.change(7, None) is None
    # 7.2 and 7.2 and 7.3 = 7.2333: kept as 7.233.
    summary = rules.summarise(
        [{"A": {"score": value, "scale_min": 1, "scale_max": 10}} for value in (7.2, 7.2, 7.3)]
    )
    assert summary["A"]["mean"] == Decimal("7.233")


def test_quality_flags():
    eight = {f"Q{i}": 5 for i in range(8)}
    assert rules.quality_flags(eight, 600, 2) == ["same_answer"]
    # Seven items with one value say nothing; a different eighth answer either.
    assert rules.quality_flags({f"Q{i}": 5 for i in range(7)}, 600, 2) == []
    assert rules.quality_flags({**eight, "Q7": 6}, 600, 2) == []
    # 8 questions x 2 seconds = 16 seconds.
    assert rules.quality_flags({**eight, "Q7": 6}, 15.9, 2) == ["too_fast"]
    assert rules.quality_flags({**eight, "Q7": 6}, 16, 2) == []
    # Unanswered items are not questions the person was fast on.
    assert rules.quality_flags({"Q1": 5, "Q2": None}, 2, 2) == []


# ---- through the real submission ------------------------------------------------------------


def submit(h, version_id_list, key, answers):
    listed = [row for row in data(hci_me(h, "GET", key=key)) if row["status"] == "assigned"]
    started = data(
        hci_me(
            h,
            "POST",
            f"/{listed[0]['id']}/start",
            key=key,
            json={"expected_revision": 1, "consent": True},
        )
    )
    done = data(
        hci_me(
            h,
            "POST",
            f"/{listed[0]['id']}/submit",
            key=key,
            json={"expected_revision": started["revision"], "answers": answers},
        )
    )
    assert done["status"] == "submitted"
    return listed[0]["id"]


def personality(h):
    version = source(h, code="BFT")
    with h.factory() as db:
        row = db.get(HciInstrument, UUID(version["instrument_id"]))
        row.family, row.family_group = "person", "profile"
        db.commit()
    return version


def current_month():
    return assessment_periods.month_of(datetime.now(UTC), "Europe/London").isoformat()


def test_submitting_snapshots_the_reversed_score_and_withdrawing_removes_it(exam):
    h = exam
    world = World(h)
    version = personality(h)
    roll(h, version)
    test = (UUID(version["instrument_id"]), UUID(version["id"]))
    # Q4 is reversed: 3 counts as 8, so (6 + 7 + 8 + 8) / 4 = 7.25 -> 7.3; 7.3 is middle.
    attempt = submit(h, version, "visible", {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3})
    period = current_month()
    assert figure(world, period, test, "Orientation") == (7.3, 1, (0, 1, 0))
    assert figure(world, period, test, "Orientation", h.team_id) == (7.3, 1, (0, 1, 0))
    (row,) = rows(world)
    assert row.team_id == h.team_id and row.team_name == "Fixture team"
    # Answered within the same second: four questions need eight seconds.
    assert row.quality_flags == ["too_fast"]
    assert "7.3" not in row.encrypted_scores
    assert figure(world, period, test, "Orientation", variant="clean") is None
    # Three active people were asked, one answered.
    assert counts(world, period, test) == (3, 1, 1)
    assert counts(world, period, test, h.team_id) == (2, 1, 1)
    # The second person straight after: figures follow at once.
    submit(h, version, "hidden", {"Q1": 1, "Q2": 1, "Q3": 1, "Q4": 10})
    # (7.3 + 1.0) / 2 = 4.15
    assert figure(world, period, test, "Orientation") == (4.15, 2, (1, 1, 0))

    revision = [r for r in data(hci_me(h, "GET")) if r["id"] == attempt][0]["revision"]
    data(hci_me(h, "POST", f"/{attempt}/withdraw", json={"expected_revision": revision}))
    assert figure(world, period, test, "Orientation") == (1.0, 1, (1, 0, 0))
    assert figure(world, period, test, "Orientation", h.team_id) is None
    assert counts(world, period, test) == (2, 1, 1)


def test_a_failing_snapshot_never_breaks_the_submission_and_is_repaired(exam, monkeypatch):
    h = exam
    world = World(h)
    version = personality(h)
    roll(h, version)
    test = (UUID(version["instrument_id"]), UUID(version["id"]))
    original = assessment_periods._write_figures

    def broken(*_args, **_kwargs):
        raise RuntimeError("synthetic")

    monkeypatch.setattr(assessment_periods, "_write_figures", broken)
    submit(h, version, "visible", {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3})
    period = current_month()
    assert rows(world) == [] and month(world, period).needs_recompute is True
    monkeypatch.setattr(assessment_periods, "_write_figures", original)
    with h.factory() as db:
        assert assessment_periods.run_due(db, h.company_id)["updated"] == 1
    assert figure(world, period, test, "Orientation") == (7.3, 1, (0, 1, 0))
    assert month(world, period).needs_recompute is False


# ---- backfill, months and freezing -------------------------------------------------------------


def test_december_is_backfilled_once_and_then_frozen(world):
    h = world.h
    js = world.test("JS")
    visible, hidden = h.employees["visible"].id, h.employees["hidden"].id
    asked = world.campaign(js, "2026-12-29T09:00", "2027-01-20T09:00")
    # Two campaigns of one test (the December double save): the later answer counts.
    twice = world.campaign(js, "2026-12-29T09:00", "2027-01-20T09:00")
    world.attempt(asked, visible, "2026-12-29T10:00", {"Pay": 2, "Growth": 9})
    world.attempt(twice, visible, "2026-12-30T10:00", {"Pay": 5, "Growth": None})
    world.attempt(asked, hidden, "2026-12-30T11:00", {"Pay": 8.5, "Growth": 4})
    world.attempt(asked, h.employees["leademp"].id)

    assert world.run("2026-12-31T12:00")["updated"] == 1
    # (5 + 8.5) / 2 = 6.75; 5 is middle, 8.5 rounds to 9, high.
    assert figure(world, "2026-12-01", js, "Pay") == (6.75, 2, (0, 1, 1))
    # The later attempt has no Growth score: it is left out, not counted as 0.
    assert figure(world, "2026-12-01", js, "Growth") == (4.0, 1, (1, 0, 0))
    assert figure(world, "2026-12-01", js, "Pay", h.team_id) == (5.0, 1, (0, 1, 0))
    assert counts(world, "2026-12-01", js) == (3, 2, 0)
    assert month(world, "2026-12-01").frozen_at is None
    # Just after midnight a last submission may still be on its way.
    world.run("2027-01-01T00:05")
    assert month(world, "2026-12-01").frozen_at is None
    assert world.run("2027-01-01T00:20")["frozen"] == 1
    assert month(world, "2026-12-01").frozen_at is not None
    # January asks only the person who has not answered yet.
    assert counts(world, "2027-01-01", js) == (1, 0, 0)
    before = figure(world, "2026-12-01", js, "Pay")

    # A frozen month never changes: a late row, a team move, a leaver, a deletion.
    with h.factory() as db:
        db.scalar(
            select(TeamMember).where(TeamMember.employee_id == visible)
        ).team_id = h.other_team_id
        db.get(Employee, hidden).status = "archived"
        db.commit()
    world.run("2027-01-15T12:00")
    assert figure(world, "2026-12-01", js, "Pay") == before
    assert figure(world, "2026-12-01", js, "Pay", h.team_id) == (5.0, 1, (0, 1, 0))
    attempt = rows(world, employee_id=visible)[0].attempt_id
    data(h.api("DELETE", f"/assessments/attempts/{attempt}"))
    # Its own row goes with the deletion itself, not with the next worker pass.
    assert rows(world, employee_id=visible) == []
    world.run("2027-01-16T12:00")
    assert figure(world, "2026-12-01", js, "Pay") == before


def test_a_month_follows_the_company_clock(world):
    # 31 July 23:30 UTC is 1 August 00:30 in London (summer time).
    js = world.test("JS")
    person = world.h.employees["visible"].id
    asked = world.campaign(js, "2026-07-20T09:00", "2026-08-10T09:00")
    world.attempt(asked, person, "2026-07-31T23:30", {"Pay": 6})
    world.run("2026-09-02T12:00")
    assert figure(world, "2026-07-01", js, "Pay") is None
    assert figure(world, "2026-08-01", js, "Pay") == (6.0, 1, (0, 1, 0))


def test_a_person_who_changed_team_counts_in_the_team_of_each_month(world):
    h = world.h
    js = world.test("JS")
    alpha, beta = world.team("Alpha"), world.team("Beta")
    person = world.person("Mover", alpha)
    world.answer(js, person, "2026-10-10T10:00", {"Pay": 3})
    world.run("2026-10-20T12:00")
    world.join(person, beta, joined="2026-10-25")
    with h.factory() as db:
        db.get(Employee, person).primary_team_id = beta
        db.commit()
    world.answer(js, person, "2026-11-10T10:00", {"Pay": 8})
    world.run("2026-12-02T12:00")
    assert figure(world, "2026-10-01", js, "Pay", alpha) == (3.0, 1, (1, 0, 0))
    assert figure(world, "2026-10-01", js, "Pay", beta) is None
    assert figure(world, "2026-11-01", js, "Pay", beta) == (8.0, 1, (0, 0, 1))
    assert figure(world, "2026-11-01", js, "Pay", alpha) is None


def test_backfill_ignores_a_team_joined_after_answering(world):
    js = world.test("JS")
    zulu, alpha = world.team("Zulu"), world.team("Alpha")
    person = world.person("Two teams", zulu)
    world.join(person, alpha, joined="2026-11-20")
    world.answer(js, person, "2026-11-05T10:00", {"Pay": 6})
    world.run("2026-12-02T12:00")
    assert figure(world, "2026-11-01", js, "Pay", zulu) is not None
    assert figure(world, "2026-11-01", js, "Pay", alpha) is None


def test_exams_familyless_tests_and_leavers_are_not_counted(world):
    h = world.h
    js, plain = world.test("JS"), world.test("ODD", family=None)
    visible, hidden = h.employees["visible"].id, h.employees["hidden"].id
    world.answer(js, visible, "2026-11-10T10:00", {"Pay": 6})
    world.answer(js, hidden, "2026-11-11T10:00", {"Pay": 10})
    world.answer(plain, visible, "2026-11-10T10:00", {"Pay": 6})
    world.run("2026-11-20T12:00")
    assert figure(world, "2026-11-01", js, "Pay") == (8.0, 2, (0, 1, 1))
    assert figure(world, "2026-11-01", plain, "Pay") is None
    with h.factory() as db:
        db.get(Employee, hidden).status = "archived"
        db.commit()
    world.run("2026-11-20T12:30")
    assert figure(world, "2026-11-01", js, "Pay") == (6.0, 1, (0, 1, 0))
    assert counts(world, "2026-11-01", js) == (1, 1, 0)


def test_figures_with_and_without_flagged_answers(world):
    h = world.h
    js = world.test("JS")
    same = {f"Q{i}": 9 for i in range(8)}
    world.answer(js, h.employees["visible"].id, "2026-11-10T10:00", {"Pay": 9}, answers=same)
    world.answer(js, h.employees["hidden"].id, "2026-11-10T10:00", {"Pay": 4})
    world.run("2026-11-20T12:00")
    assert figure(world, "2026-11-01", js, "Pay") == (6.5, 2, (1, 0, 1))
    assert figure(world, "2026-11-01", js, "Pay", variant="clean") == (4.0, 1, (1, 0, 0))
    assert counts(world, "2026-11-01", js) == (2, 2, 1)


def test_run_is_bounded_and_repeating_it_changes_nothing(world):
    js = world.test("JS")
    person = world.h.employees["visible"].id
    for period in ("2026-08", "2026-10"):
        world.answer(js, person, f"{period}-10T10:00", {"Pay": 6})
    first = world.run("2026-12-05T12:00", limit=2)
    assert first["frozen"] == 2 and first["more_work_likely"] is True
    world.run("2026-12-05T12:00", limit=2)
    with world.h.factory() as db:
        # August to November are final; September and November had no answers.
        frozen = db.scalars(
            select(AssessmentPeriod.period)
            .where(AssessmentPeriod.frozen_at.is_not(None))
            .order_by(AssessmentPeriod.period)
        ).all()
        total = db.scalar(select(func.count()).select_from(AssessmentPeriodFigure))
    assert [value.month for value in frozen] == [8, 9, 10, 11]
    again = world.run("2026-12-05T12:01")
    assert (again["updated"], again["frozen"], again["failed"]) == (0, 0, 0)
    with world.h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentPeriodFigure)) == total


@pytest.mark.skipif(
    not os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL"), reason="needs PostgreSQL row locks"
)
def test_people_submitting_at_the_same_moment_are_all_counted(world):
    js = world.test("JS")
    people = [world.person(f"Person {i}", world.h.team_id) for i in range(8)]
    asked = world.campaign(js, "2026-11-01T09:00", "2026-11-28T09:00")
    attempts = [
        world.attempt(asked, person, "2026-11-10T10:00", {"Pay": score})
        for score, person in enumerate(people, 1)
    ]

    def record(attempt):
        with world.h.factory() as db:
            assessment_periods.record_submission(db, db.get(HciAssignment, attempt))
            db.commit()

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(record, attempts))
    # 1..8: mean 4.5; 1-4 low, 5-7 middle, 8 high.
    assert figure(world, "2026-11-01", js, "Pay") == (4.5, 8, (4, 3, 1))
    assert counts(world, "2026-11-01", js) == (8, 8, 0)
    assert month(world, "2026-11-01").needs_recompute is False


def test_the_worker_loop_fills_the_month(world):
    js = world.test("JS")
    now = datetime.now(UTC).replace(tzinfo=None)
    asked = world.campaign(js, "2026-01-01T00:00", "2099-01-01T00:00")
    world.attempt(asked, world.h.employees["visible"].id, now.isoformat(), {"Pay": 6})
    result = data(world.h.request("POST", "/maintenance"))
    assert result["questionnaire_months"]["updated"] == 1
    assert result["questionnaire_readings"]["processed"] == {}
    assert figure(world, current_month(), js, "Pay") == (6.0, 1, (0, 1, 0))


def test_cli_prints_counts_only(world):
    from app.cli.backfill_questionnaire_periods import backfill

    js = world.test("JS")
    world.answer(js, world.h.employees["visible"].id, "2026-11-10T10:00", {"Pay": 6})
    with world.h.factory() as db:
        dry = backfill(db, world.company_id, dry_run=True)
        assert "2026-11" in dry["months"] and dry["person_rows"] == 0
        done = backfill(db, world.company_id, dry_run=False)
    assert done["person_rows"] == 1 and done["failed"] == 0
    assert set(done) == {"company", "months", "updated", "frozen", "failed", "person_rows"}


# ---- team placement and quality settings ----------------------------------------------------------


def test_team_placement_lists_issues_and_sets_the_primary_team(world):
    h = world.h
    js = world.test("JS")
    alpha = world.team("Alpha")
    nobody = world.person("No team person")
    visible = h.employees["visible"].id
    world.join(visible, alpha)
    with h.factory() as db:
        for member in db.scalars(select(TeamMember)):
            member.joined_at = moment("2026-01-01")
        db.commit()
    listed = data(h.api("GET", "/assessments/team-placement"))
    assert (listed["total"], listed["set_count"]) == (4, 0)
    issues = {row["employee_id"]: row for row in listed["items"]}
    assert issues[str(nobody)]["issue"] == "no_team"
    assert issues[str(nobody)]["effective_team"] is None
    assert issues[str(visible)]["issue"] == "several_teams"
    # First active team by name until HR decides.
    assert issues[str(visible)]["effective_team"] == {"id": str(alpha), "name": "Alpha"}
    assert issues[str(h.employees["hidden"].id)]["issue"] == "no_primary"

    # An answer of the open month was counted in Alpha as a stand-in.
    now = datetime.now(UTC)
    start = now - timedelta(minutes=30)
    asked = world.campaign(js, "2026-01-01T00:00", "2099-01-01T00:00")
    world.attempt(asked, visible, start.replace(tzinfo=None).isoformat(), {"Pay": 6})
    with h.factory() as db:
        assessment_periods.run_due(db, h.company_id)
    assert rows(world)[0].team_id == alpha
    url = f"/assessments/team-placement/{visible}"
    refused = h.api("PUT", url, json={"team_id": str(h.other_team_id)})
    assert refused.status_code == 422, refused.text
    after = data(h.api("PUT", url, json={"team_id": str(h.team_id)}))
    assert after["set_count"] == 1
    assert str(visible) not in {row["employee_id"] for row in after["items"]}
    assert rows(world)[0].team_id == h.team_id

    assert data(h.api("POST", "/assessments/team-placement/apply-single")) == {"updated": 2}
    assert data(h.api("POST", "/assessments/team-placement/apply-single")) == {"updated": 0}
    final = data(h.api("GET", "/assessments/team-placement"))
    assert final["set_count"] == 3
    assert [row["issue"] for row in final["items"]] == ["no_team"]
    with h.factory() as db:
        assert (
            db.scalar(
                select(func.count())
                .select_from(AuditLog)
                .where(AuditLog.action == "employee.professional_profile.updated")
            )
            == 3
        )


def test_quality_setting_applies_to_open_months(world):
    h = world.h
    js = world.test("JS")
    now = datetime.now(UTC).replace(tzinfo=None)
    asked = world.campaign(js, "2026-01-01T00:00", "2099-01-01T00:00")
    # Two answers in 10 seconds: 5 seconds a question.
    world.attempt(asked, h.employees["visible"].id, now.isoformat(), {"Pay": 6}, seconds=10)
    with h.factory() as db:
        assessment_periods.run_due(db, h.company_id)
    assert rows(world)[0].quality_flags == []
    assert data(h.api("GET", "/assessments/settings/quality")) == {
        "min_seconds_per_question": 2.0,
        "straight_line_items": 8,
    }
    saved = data(
        h.api("PUT", "/assessments/settings/quality", json={"min_seconds_per_question": 6})
    )
    assert saved["min_seconds_per_question"] == 6.0
    with h.factory() as db:
        assessment_periods.run_due(db, h.company_id)
    assert rows(world)[0].quality_flags == ["too_fast"]
    bad = h.api("PUT", "/assessments/settings/quality", json={"min_seconds_per_question": -1})
    assert bad.status_code == 422


@pytest.mark.parametrize("actor", ["lead", "empty"])
def test_leaders_are_refused(world, actor):
    h = world.h
    person = h.employees["visible"].id
    for method, path, body in (
        ("GET", "/assessments/team-placement", None),
        ("PUT", f"/assessments/team-placement/{person}", {"team_id": str(h.team_id)}),
        ("POST", "/assessments/team-placement/apply-single", None),
        ("GET", "/assessments/settings/quality", None),
        ("PUT", "/assessments/settings/quality", {"min_seconds_per_question": 3}),
    ):
        response = h.api(method, path, actor, json=body)
        assert response.status_code == 403, (path, response.text)


def test_another_company_sees_nothing(world):
    h = world.h
    assert data(h.api("GET", "/assessments/team-placement", "foreign"))["total"] == 1
    person = h.employees["visible"].id
    response = h.api(
        "PUT",
        f"/assessments/team-placement/{person}",
        "foreign",
        json={"team_id": str(h.team_id)},
    )
    assert response.status_code == 404


def test_backfill_stops_halfway_pauses_and_repeats_safely(world, monkeypatch):
    test = world.test("JS")
    people = [world.person(f"P{index}", world.h.team_id) for index in range(6)]
    for index, person in enumerate(people):
        world.answer(test, person, "2026-12-29T10:00", {"Pay": index + 1})
    now = "2026-12-30T12:00"

    monkeypatch.setattr(settings, "questionnaire_months_enabled", False)
    assert world.run(now) == {"enabled": False}
    monkeypatch.setattr(settings, "questionnaire_months_enabled", True)

    opened = []
    unseal = assessment_periods.unseal

    def breaks_on_the_seventh(*args):
        opened.append(args)
        if len(opened) == 7:
            raise RuntimeError("synthetic failure")
        return unseal(*args)

    monkeypatch.setattr(assessment_periods, "unseal", breaks_on_the_seventh)
    assert world.run(now)["failed"] == 1
    with world.h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentPeriodScore)) == 0
        assert db.scalar(select(func.count()).select_from(AssessmentPeriodFigure)) == 0

    # The next run starts again: answers, result and the new row are opened once each.
    opened.clear()
    opened.extend([None] * 7)
    assert world.run(now)["updated"] == 1
    assert len(opened) == 7 + 18
    first = figure(world, "2026-12-01T00:00", test, "Pay")
    assert first == (3.5, 6, (4, 2, 0))
    # And a second run changes nothing.
    assert world.run("2026-12-30T12:30")["updated"] == 1
    assert len(opened) == 7 + 18
    assert figure(world, "2026-12-01T00:00", test, "Pay") == first
