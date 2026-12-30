# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 1: named schedules, over HTTP plus the worker.

Synthetic people only. Expected values are worked out by hand from
specs/024-questionnaires. The clock is fixed: "now" is 2 March 2027, 12:00 in
London (UTC+0; summer time starts on 28 March).

Fixture people: ``visible`` and ``leademp`` in Fixture team (led by admin
``lead``, whose employee row is ``leademp``); ``hidden`` in Other team;
``foreign`` in another company. So Everyone = 3 people.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.core.config import settings
from app.models import AuditLog, Employee, TaskNotification, TeamMember
from app.models.assessments import AssessmentAssignmentRule, AssessmentRuleGrant
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.models.questionnaires import AssessmentSchedule
from app.services import (
    assessment_delivery,
    assessment_open,
    assessment_survey,
    hci_attempts,
    hci_delivery,
    hci_jobs,
)
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_rules import EVERYONE, people, teams
from test_hci_delivery import source
from test_hci_foundation import data, hci_api  # noqa: F401

START_BODY = {"expected_revision": 1, "consent": True, "capture_notice_accepted": True}
START = datetime(2027, 3, 2, 12, tzinfo=UTC)


class Clock:
    def __init__(self):
        self.value = START

    def __call__(self):
        return self.value


@pytest.fixture()
def clock(monkeypatch):
    clock = Clock()
    for module in (
        assessment_delivery,
        assessment_open,
        assessment_survey,
        hci_attempts,
        hci_delivery,
        hci_jobs,
    ):
        monkeypatch.setattr(module, "now", clock)
    return clock


@pytest.fixture()
def h(exam, clock, monkeypatch):
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    exam.clock = clock
    return exam


def body(chosen, audience=None, **changes):
    return {
        "name": "People month",
        "audience": audience or EVERYONE,
        "open_day": 10,
        "open_days": 7,
        "repeat": "every_months",
        "repeat_months": 1,
        "first_month": "2027-03",
        "tests": [
            test if isinstance(test, dict) else {"instrument_id": test, "once": False}
            for test in chosen
        ],
        "confirm_count": 3,
        "request_key": f"schedule-{uuid4().hex}",
        **changes,
    }


def call(h, method, path, actor="hr", status=200, **kwargs):
    response = h.api(method, "/assessments/schedules" + path, actor, **kwargs)
    assert response.status_code == status, response.text
    payload = response.json()
    if status < 300:
        return payload["data"]
    return payload.get("error") or payload  # a refused body has only "detail"


def create(h, chosen, audience=None, actor="hr", status=201, **changes):
    return call(h, "POST", "", actor, status, json=body(chosen, audience, **changes))


def questionnaire(h, code, **values):
    """A published questionnaire of four rating questions; returns its id."""
    instrument = source(h, code=code)["instrument_id"]
    if values:
        with h.factory() as db:
            row = db.get(HciInstrument, UUID(instrument))
            for key, value in values.items():
                setattr(row, key, value)
            db.commit()
    return instrument


def work(h, at):
    h.clock.value = at
    with h.factory() as db:
        result = assessment_delivery.maintain(db, h.company_id, at, limit=50)
        db.commit()
    return result


def attempts(h, instrument_id, key="visible"):
    """The person's copies of a test, oldest first: (status, opens, closes)."""
    from app.models.hci_content import HciContentVersion

    with h.factory() as db:
        return db.execute(
            select(
                HciAssignment.id, HciAssignment.status, HciCampaign.opens_at, HciCampaign.closes_at
            )
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
            .where(
                HciContentVersion.instrument_id == UUID(instrument_id),
                HciAssignment.employee_id == h.employees[key].id,
            )
            .order_by(HciCampaign.opens_at)
        ).all()


def answer(h, attempt_id, key="visible"):
    base = f"/hci/me/assignments/{attempt_id}"
    started = data(h.api("POST", base + "/start", key, json=START_BODY))
    return data(
        h.api(
            "POST",
            base + "/submit",
            key,
            json={
                "expected_revision": started["revision"],
                "answers": {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3},
            },
        )
    )


def hire(h, name="new"):
    with h.factory() as db:
        row = Employee(
            company_id=h.company_id,
            name=f"Synthetic {name}",
            email=f"{name}@example.invalid",
            employee_code=name,
            status="active",
        )
        db.add(row)
        db.flush()
        db.add(TeamMember(team_id=h.team_id, employee_id=row.id, status="active", role="member"))
        db.commit()
        h.employees[name] = row
        return row.id


def utc(value):
    return value if value.tzinfo else value.replace(tzinfo=UTC)


# ---- delivery ------------------------------------------------------------------------------


def test_two_schedules_in_one_month_open_on_their_own_days(h):
    company, person = questionnaire(h, "JS"), questionnaire(h, "BFT")
    first = create(h, [company])["schedule"]
    second = create(h, [person], name="Later", open_day=20, open_days=5)["schedule"]
    assert first["next_opens_at"] == "2027-03-10T09:00:00+00:00"
    assert first["next_closes_at"] == "2027-03-17T09:00:00+00:00"
    assert second["next_opens_at"] == "2027-03-20T09:00:00+00:00"
    assert (first["reached_count"], first["question_count"]) == (3, 4)
    assert first["tests"][0]["code"] == "JS" and first["tests"][0]["once"] is False
    assert first["is_everyone"] is True and first["audience_phrase"] == "Everyone"
    assert attempts(h, company) == [] and attempts(h, person) == []
    # The worker finds nothing before the opening, then exactly one schedule.
    assert work(h, datetime(2027, 3, 10, 8, 59, tzinfo=UTC))["granted"] == 0
    assert work(h, datetime(2027, 3, 10, 9, 0, tzinfo=UTC))["granted"] == 3
    ((_, status, opens, closes),) = attempts(h, company)
    assert status == "assigned"
    assert utc(opens) == datetime(2027, 3, 10, 9, tzinfo=UTC)
    assert utc(closes) == datetime(2027, 3, 17, 9, tzinfo=UTC)
    assert attempts(h, person) == []
    assert work(h, datetime(2027, 3, 20, 9, 1, tzinfo=UTC))["granted"] == 3
    assert len(attempts(h, person)) == 1 and len(attempts(h, company)) == 1
    # April: 09:00 in London is 08:00 UTC in summer time.
    assert work(h, datetime(2027, 4, 10, 8, 0, tzinfo=UTC))["granted"] == 3
    assert [utc(row.opens_at).month for row in attempts(h, company)] == [3, 4]
    # Nothing twice in the same window.
    assert work(h, datetime(2027, 4, 11, 8, 0, tzinfo=UTC))["granted"] == 0


def test_checkins_follow_the_schedule_not_the_twentieth_and_still_pause_screenshots(h):
    psy = questionnaire(
        h, "PSY", classification="restricted", family="person", family_group="checkin"
    )
    create(h, [psy], open_day=3, open_days=4)
    work(h, datetime(2027, 3, 3, 9, 0, tzinfo=UTC))
    ((_, _, opens, closes),) = attempts(h, psy)
    assert (utc(opens).day, utc(closes).day) == (3, 7)
    overview = data(h.api("GET", "/employee-portal/assessments/open", "visible"))
    assert overview["assignments"][0]["pauses_screenshots"] is True
    assert overview["assignments"][0]["due_at"] == "2027-03-07T09:00:00+00:00"
    paused = h.api(
        "POST",
        "/employee-portal/assessments/capture-pause",
        "visible",
        json={"reason": "wellbeing"},
    )
    assert paused.status_code == 200, paused.text


def test_every_two_months_until_the_last_month(h):
    test = questionnaire(h, "OJ")
    made = create(h, [test], repeat_months=2, last_month="2027-05")["schedule"]
    assert (made["first_month"], made["last_month"]) == ("2027-03", "2027-05")
    for month, expected in ((3, 3), (4, 0), (5, 3), (6, 0), (7, 0)):
        assert work(h, datetime(2027, month, 10, 9, tzinfo=UTC))["granted"] == expected, month
    listed = call(h, "GET", "")["items"][0]
    assert listed["next_opens_at"] is None and listed["status"] == "active"


def test_a_test_that_never_repeats_and_a_person_hired_later(h):
    once, monthly = questionnaire(h, "BFT"), questionnaire(h, "RCL")
    made = create(h, [{"instrument_id": once, "once": True}, monthly])["schedule"]
    assert {row["code"]: row["once"] for row in made["tests"]} == {"BFT": True, "RCL": False}
    work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))
    # Hired while the window is open: the hourly look gives both.
    hire(h)
    assert work(h, datetime(2027, 3, 12, 9, tzinfo=UTC))["granted"] == 2
    # Hired after it closed: both at the next opening; the others only the monthly one.
    hire(h, "later")
    assert work(h, datetime(2027, 3, 25, 9, tzinfo=UTC))["granted"] == 0
    # April: 5 people get RCL, one of them also BFT.
    assert work(h, datetime(2027, 4, 10, 9, tzinfo=UTC))["granted"] == 6
    assert len(attempts(h, once)) == 1 and len(attempts(h, monthly)) == 2
    assert len(attempts(h, once, "later")) == 1 and len(attempts(h, once, "new")) == 1
    assert work(h, datetime(2027, 5, 10, 9, tzinfo=UTC))["granted"] == 5
    assert len(attempts(h, once, "later")) == 1


def test_archived_people_are_never_given_a_test(h):
    test = questionnaire(h, "SS")
    create(h, [test])
    with h.factory() as db:
        db.get(Employee, h.employees["hidden"].id).status = "archived"
        db.commit()
    assert work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))["granted"] == 2
    assert attempts(h, test, "hidden") == []


def test_saving_during_the_window_delivers_at_once(h):
    test = questionnaire(h, "HRE")
    h.clock.value = datetime(2027, 3, 12, 9, tzinfo=UTC)
    create(h, [test])
    ((_, _, opens, closes),) = attempts(h, test)
    assert (utc(opens).day, utc(closes).day) == (10, 17)


def test_an_unanswered_copy_is_kept_and_an_answer_this_month_counts(h):
    """December's once rules: open for a year. The schedule never adds a second copy."""
    test = questionnaire(h, "TI")
    h.clock.value = datetime(2027, 2, 20, 9, tzinfo=UTC)
    rule = {
        "instrument_id": test,
        "audience": EVERYONE,
        "delivery": "assigned",
        "confirm_count": 3,
        "request_key": f"rule-{uuid4().hex}",
    }
    assert h.api("POST", "/assessments/rules", json=rule).status_code == 201
    ((old, *_),) = attempts(h, test)
    h.clock.value = START
    answer(h, attempts(h, test, "hidden")[0].id, "hidden")
    # February's rule covers February only, so the March schedule may have the test.
    made = create(h, [test])
    assert made["skipped"] == [] and made["schedule"]["tests"][0]["code"] == "TI"
    assert work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))["granted"] == 3
    # visible keeps the old copy; hidden answered in March already; nobody has two.
    assert [row.id for row in attempts(h, test)] == [old]
    assert len(attempts(h, test, "hidden")) == 1
    with h.factory() as db:
        grant = db.scalar(
            select(AssessmentRuleGrant).where(
                AssessmentRuleGrant.employee_id == h.employees["visible"].id,
                AssessmentRuleGrant.cycle_key == "2027-03",
            )
        )
        assert grant.hci_assignment_id == old
        assert utc(grant.due_at) == datetime(2027, 3, 17, 9, tzinfo=UTC)
    # In April hidden (answered) gets a new copy; visible still has the open one.
    work(h, datetime(2027, 4, 10, 9, tzinfo=UTC))
    assert len(attempts(h, test)) == 1 and len(attempts(h, test, "hidden")) == 2


def test_reminder_before_closing_and_one_notice_after(h):
    test = questionnaire(h, "PU")
    create(h, [test], people(h.employees["visible"].id), remind_days_before=2, remind_overdue=True)
    opened = datetime(2027, 3, 10, 9, tzinfo=UTC)
    assert work(h, opened)["reminders"] == 0
    assert work(h, opened + timedelta(days=4))["reminders"] == 0
    assert work(h, opened + timedelta(days=5))["reminders"] == 1
    assert work(h, opened + timedelta(days=6))["reminders"] == 0
    # The general reminders of the engine stay out: one reminder only.
    with h.factory() as db:
        campaign = db.scalar(select(HciCampaign))
        assert campaign.scheduling_snapshot["reminder_days"] == []
        db.execute(HciAssignment.__table__.update().values(status="expired"))
        db.commit()
    assert work(h, opened + timedelta(days=7, hours=1))["overdue_notices"] == 1
    assert work(h, opened + timedelta(days=8))["overdue_notices"] == 0
    with h.factory() as db:
        texts = db.scalars(
            select(TaskNotification.message).where(
                TaskNotification.notification_type == "assessment.assignment_overdue"
            )
        ).all()
    assert len(texts) == 1 and "is now closed" in texts[0]


# ---- refusals, duplicates, drafts ------------------------------------------------------------


def draft(h, code, ready=True):
    """A bank draft of a questionnaire; without a title for its scale it is not ready."""
    base = "/assessments/bank"
    made = data(
        h.api(
            "POST",
            base,
            json={
                "code": code,
                "title": f"Draft {code}",
                "track": "open",
                "assessment_kind": "questionnaire",
            },
        ),
        201,
    )
    items = [
        {
            "original_id": f"Q{i}",
            "prompt": f"Synthetic statement {i}",
            "kind": "scale",
            "section": "Topic",
            "scale_min": 1,
            "scale_max": 10,
        }
        for i in range(1, 5)
    ]
    if ready:
        saved = h.api(
            "PUT",
            f"{base}/{made['instrument_id']}/draft",
            json={
                "expected_revision": made["current_version"]["revision"],
                "instructions": "Answer every question.",
                "items": items,
            },
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["data"]["current_version"]["problems"] == []
    return made["instrument_id"]


def test_refused_tests_do_not_stop_the_others_and_ready_drafts_are_published(h):
    good = questionnaire(h, "JS")
    archived = questionnaire(h, "ASP", is_active=False)
    wellbeing = questionnaire(
        h, "WELLBEING", classification="restricted", assessment_kind="wellbeing"
    )
    an_exam = paper(h, "PY-1", level=1, team=None)
    ready, empty = draft(h, "NEW-1"), draft(h, "NEW-2", ready=False)
    missing = str(uuid4())
    tests = [good, archived, wellbeing, an_exam, ready, empty, missing]
    shown = call(h, "POST", "/preview", json=body(tests, publish_ready=True, confirm_count=None))
    assert shown["count"] == 3 and shown["needs_confirmation"] is True
    assert [row["period"] for row in shown["windows"]] == ["2027-03", "2027-04", "2027-05"]
    assert shown["windows"][1]["opens_at"] == "2027-04-10T08:00:00+00:00"
    assert [row["instrument_id"] for row in shown["to_publish"]] == [ready]
    codes = {row["instrument_id"]: row["code"] for row in shown["refused"]}
    assert codes == {
        archived: "archived",
        wellbeing: "care_missing",
        an_exam: "exam_track",
        empty: "draft_not_ready",
        missing: "not_found",
    }
    care = next(row for row in shown["refused"] if row["code"] == "care_missing")
    assert care["problems"] == [
        "The well-being support contact is not recorded.",
        "The care protocol is not recorded.",
    ]
    assert next(row for row in shown["refused"] if row["code"] == "draft_not_ready")["problems"]
    # Without the choice to publish, a draft is refused as unpublished and stays a draft.
    plain = call(h, "POST", "/preview", json=body([ready]))
    assert [row["code"] for row in plain["refused"]] == ["unpublished"]

    made = create(h, tests, publish_ready=True)
    assert [row["code"] for row in made["schedule"]["tests"]] == ["JS", "NEW-1"]
    assert made["published"] == [ready]
    assert {row["instrument_id"]: row["code"] for row in made["refused"]} == codes
    states = {
        row["code"]: row["state"]
        for row in h.api("GET", "/assessments/bank?page_size=100").json()["data"]
    }
    assert states["NEW-1"] == "published" and states["NEW-2"] == "draft"

    # HR records the care details; the check-in can then be added.
    assert call_care(h, "GET") == {"support_contact": "", "care_protocol": "", "complete": False}
    saved = call_care(h, "PUT", {"support_contact": "Line 1", "care_protocol": "Protocol A"})
    assert saved["complete"] is True
    added = call(
        h,
        "POST",
        f"/{made['schedule']['id']}/tests",
        json={
            "tests": [{"instrument_id": wellbeing}, {"instrument_id": good}],
            "expected_revision": made["schedule"]["revision"],
        },
    )
    assert added["refused"] == []
    assert [row["instrument_id"] for row in added["skipped"]] == [good]
    assert 'schedule "People month"' in added["skipped"][0]["reason"]
    assert len(added["schedule"]["tests"]) == 3
    work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))
    with h.factory() as db:
        campaign = db.scalar(select(HciCampaign).where(HciCampaign.instrument_code == "WELLBEING"))
        assert campaign.care_support_contact == "Line 1"
        assert campaign.care_protocol_reference == "Protocol A"
    # A recorded detail is replaced, never emptied; leaders have no access to it.
    emptied = h.api("PUT", "/assessments/settings/care", json={"support_contact": ""})
    assert emptied.status_code == 422
    assert h.api("GET", "/assessments/settings/care", "lead").status_code == 403


def call_care(h, method, payload=None):
    options = {"json": payload} if payload else {}
    return data(h.api(method, "/assessments/settings/care", **options))


def test_nothing_left_to_schedule_makes_no_schedule(h):
    made = create(h, [str(uuid4())])
    assert made["schedule"] is None and made["refused"][0]["code"] == "not_found"
    with h.factory() as db:
        assert db.scalars(select(AssessmentSchedule)).all() == []


def test_never_twice_and_a_double_save_makes_one_schedule(h):
    test, other = questionnaire(h, "JS"), questionnaire(h, "SS")
    payload = body([test])
    first = call(h, "POST", "", status=201, json=payload)
    again = call(h, "POST", "", status=201, json=payload)
    assert again["schedule"]["id"] == first["schedule"]["id"]
    # Another key, same audience, months that meet (every 2 months from May): skipped.
    second = create(h, [test, other], name="Second", first_month="2027-05", repeat_months=2)
    assert [row["instrument_id"] for row in second["skipped"]] == [test]
    assert "May 2027" in second["skipped"][0]["reason"]
    assert second["skipped"][0]["rule_id"] == first["schedule"]["tests"][0]["rule_id"]
    assert [row["instrument_id"] for row in second["schedule"]["tests"]] == [other]
    # Another audience is another assignment; a removed test can be added elsewhere.
    team = create(h, [test], teams(h.team_id), name="Team", confirm_count=None)
    assert team["skipped"] == []
    revision = first["schedule"]["revision"]
    path = f"/{first['schedule']['id']}/tests/{test}/remove"
    assert call(h, "POST", path, json={"expected_revision": revision})["tests"] == []
    assert create(h, [test], name="Third")["skipped"] == []


def test_a_person_two_schedules_reach_gets_one_copy(h):
    """Two schedules, two audiences, one person in both."""
    test = questionnaire(h, "JS")
    create(h, [test], teams(h.team_id), confirm_count=None)
    create(h, [test], people(h.employees["visible"].id), name="Named", confirm_count=None)
    work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))
    assert len(attempts(h, test)) == 1


def test_everyone_needs_the_confirmed_count_and_a_past_month_is_refused(h):
    test = questionnaire(h, "JS")
    refused = create(h, [test], status=409, confirm_count=2)
    assert refused["code"] == "ASSESSMENT_RULE_CONFIRM" and refused["details"] == {"count": 3}
    late = create(h, [test], status=422, repeat="once", repeat_months=None, first_month="2027-02")
    assert late["code"] == "ASSESSMENT_SCHEDULE_INVALID"
    for change in (
        {"open_day": 29},
        {"open_days": 28},
        {"repeat_months": None},
        {"last_month": "2027-02"},
        {"first_month": "2027-13"},
        {"remind_days_before": 7},
        {"tests": []},
        {"tests": [{"instrument_id": str(uuid4())} for _ in range(21)]},
        {"tests": [{"instrument_id": test}, {"instrument_id": test}]},
    ):
        create(h, [test], status=422, **change)
    candidates = {"include": [{"conditions": [{"type": "candidates", "scope": "all"}]}]}
    assert create(h, [test], candidates, status=422)["code"] == "ASSESSMENT_SCHEDULE_INVALID"


# ---- changing a schedule ------------------------------------------------------------------------


def change(h, schedule, status=200, actor="hr", **changes):
    payload = {key: value for key, value in body([]).items() if key not in ("tests", "request_key")}
    return call(
        h,
        "PUT",
        f"/{schedule['id']}",
        actor,
        status,
        json={**payload, "expected_revision": schedule["revision"], **changes},
    )


def test_editing_moves_the_closing_time_of_open_papers(h):
    test = questionnaire(h, "JS")
    made = create(h, [test])["schedule"]
    work(h, datetime(2027, 3, 11, 9, tzinfo=UTC))
    answer(h, attempts(h, test, "hidden")[0].id, "hidden")
    longer = change(h, made, open_days=10, name="Longer")
    assert longer["name"] == "Longer" and longer["revision"] == made["revision"] + 1
    assert utc(attempts(h, test)[0].closes_at) == datetime(2027, 3, 20, 9, tzinfo=UTC)
    with h.factory() as db:
        dues = set(db.scalars(select(AssessmentRuleGrant.due_at)))
        assert {utc(value) for value in dues} == {datetime(2027, 3, 20, 9, tzinfo=UTC)}
    # Moving the opening day while the papers are open gives nobody a second copy.
    moved = change(h, longer, open_day=15, open_days=7)
    assert utc(attempts(h, test)[0].closes_at) == datetime(2027, 3, 22, 9, tzinfo=UTC)
    assert work(h, datetime(2027, 3, 15, 9, tzinfo=UTC))["granted"] == 0
    assert len(attempts(h, test)) == 1 and len(attempts(h, test, "hidden")) == 1
    assert change(h, made, status=409)["code"] != ""  # a stale revision
    # Days that are already over this month leave the open papers as they were.
    change(h, moved, open_day=1, open_days=2)
    assert utc(attempts(h, test)[0].closes_at) == datetime(2027, 3, 22, 9, tzinfo=UTC)


def test_pause_resume_and_end(h):
    test = questionnaire(h, "JS")
    made = create(h, [test])["schedule"]
    path = f"/{made['id']}/status"
    paused = call(h, "POST", path, json={"status": "paused", "expected_revision": 1})
    assert paused["status"] == "paused" and paused["tests"][0]["status"] == "paused"
    assert work(h, datetime(2027, 3, 11, 9, tzinfo=UTC))["granted"] == 0
    resumed = call(h, "POST", path, json={"status": "active", "expected_revision": 2})
    assert resumed["status"] == "active" and len(attempts(h, test)) == 1
    ended = call(h, "POST", path, json={"status": "ended", "expected_revision": 3})
    assert ended["status"] == "ended" and ended["can_edit"] is False
    assert [row["code"] for row in ended["tests"]] == ["JS"]
    # What was given stays; nothing new comes.
    assert attempts(h, test)[0].status == "assigned"
    assert work(h, datetime(2027, 4, 10, 9, tzinfo=UTC))["granted"] == 0
    again = call(h, "POST", path, status=409, json={"status": "active", "expected_revision": 4})
    assert again["code"] == "ASSESSMENT_SCHEDULE_ENDED"
    with h.factory() as db:
        actions = set(db.scalars(select(AuditLog.action)))
    assert {"assessment_schedule_created", "assessment_schedule_status"} <= actions


def test_a_schedule_rule_is_not_edited_alone(h):
    test = questionnaire(h, "JS")
    made = create(h, [test])["schedule"]
    rule_id = made["tests"][0]["rule_id"]
    row = data(h.api("GET", f"/assessments/rules/{rule_id}"))
    assert row["schedule"] == {"id": made["id"], "name": "People month"}
    assert row["can_edit"] is False
    ended = h.api(
        "POST",
        f"/assessments/rules/{rule_id}/status",
        json={"action": "end", "expected_revision": row["revision"]},
    )
    assert ended.status_code == 409
    assert ended.json()["error"]["code"] == "ASSESSMENT_RULE_IN_SCHEDULE"


# ---- team leaders ---------------------------------------------------------------------------------


def test_leaders_keep_every_limit(h):
    own = questionnaire(h, "OWN", author_admin_user_id=h.admins["lead"].id)
    hr_test = questionnaire(h, "JS")
    forbidden = "ASSESSMENT_AUDIENCE_FORBIDDEN"
    assert create(h, [own], actor="lead", status=403)["code"] == forbidden
    other = teams(h.other_team_id)
    assert create(h, [own], other, "lead", status=403)["code"] == forbidden
    outsider = people(h.employees["hidden"].id)
    assert create(h, [own], outsider, "lead", status=403)["code"] == forbidden
    made = create(h, [own, hr_test], teams(h.team_id), "lead")
    assert [row["code"] for row in made["schedule"]["tests"]] == ["OWN"]
    assert [(row["code"], row["title"]) for row in made["refused"]] == [("not_yours", "")]
    work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))
    assert len(attempts(h, own)) == 1 and attempts(h, own, "hidden") == []
    # HR's schedules are invisible to him.
    by_hr = create(h, [hr_test])["schedule"]
    assert [row["id"] for row in call(h, "GET", "", "lead")["items"]] == [made["schedule"]["id"]]
    assert len(call(h, "GET", "")["items"]) == 2
    status = {"status": "ended", "expected_revision": 1}
    call(h, "POST", f"/{by_hr['id']}/status", "lead", 404, json=status)
    assert {row["name"] for row in calendar(h, "2027-04", "lead")["people"]} == {
        "Fixture visible",
        "Fixture leader person",
    }
    for actor, expected in (("empty", 403), ("visible", 401)):
        assert h.api("GET", "/assessments/schedules", actor).status_code in (expected, 403)
    # Once HR adds a test he did not write, only HR changes the schedule.
    call(
        h,
        "POST",
        f"/{made['schedule']['id']}/tests",
        json={"tests": [{"instrument_id": hr_test}], "expected_revision": 1},
    )
    call(
        h,
        "POST",
        f"/{made['schedule']['id']}/status",
        "lead",
        403,
        json={"status": "paused", "expected_revision": 2},
    )


# ---- calendar ---------------------------------------------------------------------------------------


def calendar(h, month, actor="hr"):
    return call(h, "GET", f"/calendar?month={month}", actor)


def test_calendar_counts_questions_per_person_and_week(h):
    """March 2027 starts on a Monday: weeks 1-7, 8-14, 15-21, 22-28, 29-31."""
    a, b, c = questionnaire(h, "JS"), questionnaire(h, "SS"), questionnaire(h, "BFT")
    create(h, [a, {"instrument_id": c, "once": True}])  # everyone, the 10th
    create(h, [b, a], teams(h.team_id), name="Team", open_day=12, confirm_count=None)
    create(h, [b], people(h.employees["hidden"].id), name="One", open_day=20, confirm_count=None)
    march = calendar(h, "2027-03")
    assert march["timezone"] == "Europe/London"
    assert [(row["start"], row["end"]) for row in march["weeks"]] == [
        ("2027-03-01", "2027-03-07"),
        ("2027-03-08", "2027-03-14"),
        ("2027-03-15", "2027-03-21"),
        ("2027-03-22", "2027-03-28"),
        ("2027-03-29", "2027-03-31"),
    ]
    assert [
        (row["name"], row["test_count"], row["question_count"], row["people_count"])
        for row in march["openings"]
    ] == [
        ("People month", 2, 8, 3),
        ("Team", 2, 8, 2),
        ("One", 1, 4, 1),
    ]
    # Team people: 4 + 4 + 4 in the second week (JS counts once). Hidden: 8, then 4.
    assert {row["name"]: row["weeks"] for row in march["people"]} == {
        "Fixture visible": [0, 12, 0, 0, 0],
        "Fixture leader person": [0, 12, 0, 0, 0],
        "Fixture hidden": [0, 8, 4, 0, 0],
    }
    assert march["weeks"][1]["max_questions"] == 12
    assert march["weeks"][1]["groups"] == [
        {"questions": 12, "people": 2},
        {"questions": 8, "people": 1},
    ]
    assert march["weeks"][0]["groups"] == []
    assert {row["team_name"] for row in march["people"]} == {"Fixture team", "Other team"}
    # April starts on a Thursday; BFT does not come again.
    april = calendar(h, "2027-04")
    assert april["weeks"][0] == {
        "start": "2027-04-01",
        "end": "2027-04-04",
        "max_questions": 0,
        "groups": [],
    }
    assert april["openings"][0]["question_count"] == 4
    # After the opening March still shows what everyone got.
    work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))
    assert calendar(h, "2027-03")["people"] == march["people"]
    assert calendar(h, "2027-02")["openings"] == []
    call(h, "GET", "/calendar?month=March", status=422)


def test_rule_and_schedule_tables_agree_after_the_first_opening(h):
    test = questionnaire(h, "JS")
    made = create(h, [test])["schedule"]
    work(h, datetime(2027, 3, 10, 9, tzinfo=UTC))
    with h.factory() as db:
        rule = db.get(AssessmentAssignmentRule, UUID(made["tests"][0]["rule_id"]))
        assert rule.schedule_id == UUID(made["id"]) and rule.reached_count == 3
        assert rule.include_future is True and rule.repeat_months == 1
        assert db.get(AssessmentSchedule, UUID(made["id"])).first_month == date(2027, 3, 1)


def test_assign_can_show_employees_another_title(h):
    test, plain = questionnaire(h, "TITLE1"), questionnaire(h, "TITLE2")

    def assign(status=201, **changes):
        payload = {
            "instrument_ids": [test, plain],
            "everyone": True,
            "confirmed_reach": 3,
            "titles": {test: "  Team pulse, March  ", plain: " "},
            **changes,
        }
        response = h.api("POST", "/assessments/rules/bulk-assign", json=payload, actor="hr")
        assert response.status_code == status, response.text
        return response.json()

    exam_id = paper(h, "TITLE3", team=None)
    refused = assign(422, instrument_ids=[exam_id], titles={exam_id: "Another name"})
    assert refused["error"]["code"] == "ASSESSMENT_TITLE_NOT_ALLOWED"
    assign(422, instrument_ids=[plain])  # a title for a test that is not chosen
    assign(422, titles={test: "x" * 241})
    assign()
    with h.factory() as db:
        shown = dict(
            db.execute(
                select(AssessmentAssignmentRule.instrument_id, HciCampaign.title)
                .join(HciCampaign, HciCampaign.id == AssessmentAssignmentRule.campaign_id)
                .where(AssessmentAssignmentRule.company_id == h.company_id)
            ).all()
        )
        own = db.get(HciInstrument, UUID(plain)).title
    assert shown == {UUID(test): "Team pulse, March", UUID(plain): own}
