"""Spec 013 AI development plans: data allow-list, model handling, leader flow.

The OpenAI client is always faked; no network. Expected values are worked out
from development-plan-prompts.md by hand.
"""

import json
import logging
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core.hci_private import seal
from app.core.security import create_jwt_token
from app.domain.assessments import plan_rules
from app.models.assessments import (
    AssessmentDevPlan,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.models.hci_content import HciContentVersion
from app.models.hci_delivery import HciAssignment, HciDevelopmentAction
from app.services import assessment_openai, assessment_plans
from test_assessment_bank import bank_api, choice_item, create, data, publish, save_draft, save_keys  # noqa: F401
from test_hci_foundation import hci_api  # noqa: F401

ANSWER_MARKER = "ANSWER-MARKER-5521"
QUESTION_MARKER = "Synthetic question Q1"
RATIONALE_MARKER = "RATIONALE-MARKER-7731"
SURVEY_MARKER = "SURVEY-MARKER-9034"
QUESTIONNAIRE_MARKER = "QUESTIONNAIRE-MARKER-1180"


class FakeModel:
    def __init__(self, *replies):
        self.replies = list(replies)
        self.calls = []

    def __call__(self, system, user, *, schema=None):
        self.calls.append((system, user))
        reply = self.replies.pop(0) if self.replies else self.default()
        if isinstance(reply, Exception):
            raise reply
        return reply

    @staticmethod
    def default():
        return valid_reply()


def body(exams=(("PY-2", 2), ("PY-3", 3))):
    return {
        "summary": "You passed Python level 1.",
        "focus_areas": [
            {"subject": "Python", "current_level": 1, "target_level": 2, "why": "Next level."}
        ],
        "exams_to_request": [
            {"exam": code, "level": level, "suggested_week": 3} for code, level in exams
        ],
        "study_actions": [
            {"action": f"Practise task {n}", "estimated_hours": 2, "focus_area": "Python"}
            for n in range(1, 4)
        ],
        "carry_over": [],
    }


def valid_reply(languages=("en",)):
    return {
        "plans": {lang: body() for lang in languages},
        "note_for_team_leader": "Ready for level 2.",
    }


@pytest.fixture()
def plan_api(bank_api, monkeypatch):  # noqa: F811
    from app.core.config import settings

    b = bank_api
    monkeypatch.setattr(settings, "openai_plan_model", "test-model")
    monkeypatch.setattr(settings, "openai_api_key", SecretStr("sk-test-not-real"))

    def no_network(*args, **kwargs):
        raise AssertionError("Tests never call the network.")

    monkeypatch.setattr(assessment_openai.httpx, "Client", no_network)
    # Three levelled Python exams mapped to the team; the employee passed level 1.
    subject = data(b.call("POST", "/subjects", "hr", json={"code": "PY", "name": "Python"}), 201)
    tests = {}
    for level in (1, 2, 3):
        test = create(b, "hr", f"PY-{level}")
        test = data(
            b.call(
                "PATCH",
                f"/bank/{test['instrument_id']}",
                "hr",
                json={
                    "expected_revision": test["revision"],
                    "time_limit_minutes": 30,
                    "subject_id": subject["id"],
                    "level": level,
                    "target_team_ids": [str(b.h.team_id)],
                },
            )
        )
        test = data(save_draft(b, test, "hr", [choice_item("Q1")]))
        data(save_keys(b, test, "hr", {"Q1": "B"}))
        test = data(b.call("GET", f"/bank/{test['instrument_id']}", "hr"))
        tests[level] = data(publish(b, test, "hr"))
    employee = b.h.employees["visible"]
    with b.h.factory() as db:
        version = db.get(HciContentVersion, UUID(tests[1]["current_version"]["id"]))
        attempt = HciAssignment(
            company_id=b.h.company_id,
            employee_id=employee.id,
            track="exam",
            version_id=version.id,
            status="submitted",
            form_sha256="0" * 64,
            question_sha256="0" * 64,
            encrypted_form="pending",
            score_total=Decimal("9.0"),
            passed=True,
            result_released_at=datetime(2026, 11, 20, 10, tzinfo=UTC),
        )
        db.add(attempt)
        db.flush()
        attempt.encrypted_form = seal(
            {"items": [{"prompt": QUESTION_MARKER}]}, b.h.company_id, attempt.id, "form"
        )
        attempt.encrypted_answers = seal(
            {"Q1": ANSWER_MARKER}, b.h.company_id, attempt.id, "answers"
        )
        attempt.encrypted_result = seal(
            {
                "dimensions": {"Logic": {"score": 9.0, "answers": ANSWER_MARKER}},
                "rationale": RATIONALE_MARKER,
            },
            b.h.company_id,
            attempt.id,
            "result",
        )
        questionnaire = HciAssignment(
            company_id=b.h.company_id,
            employee_id=employee.id,
            track="open",
            status="submitted",
            form_sha256="1" * 64,
            question_sha256="1" * 64,
            encrypted_form="pending",
        )
        db.add(questionnaire)
        db.flush()
        questionnaire.encrypted_answers = seal(
            {"PSY01": QUESTIONNAIRE_MARKER}, b.h.company_id, questionnaire.id, "answers"
        )
        window = AssessmentSurveyWindow(
            company_id=b.h.company_id,
            period=date(2026, 12, 1),
            opens_at=datetime(2026, 12, 10, tzinfo=UTC),
            closes_at=datetime(2026, 12, 17, tzinfo=UTC),
        )
        db.add(window)
        db.flush()
        db.add(
            AssessmentSurveyResponse(
                company_id=b.h.company_id,
                window_id=window.id,
                team_id=b.h.team_id,
                encrypted_answers=SURVEY_MARKER,
            )
        )
        db.commit()
    b.employee = employee
    b.tests = tests
    b.portal = {
        "Authorization": "Bearer "
        + create_jwt_token(
            subject=employee.id,
            company_id=b.h.company_id,
            token_type="employee_access",
            expires_delta=timedelta(minutes=30),
        )
    }
    return b


def fake(monkeypatch, *replies):
    model = FakeModel(*replies)
    monkeypatch.setattr(assessment_openai, "complete_json", model)
    return model


def test_plan_data_holds_only_allowed_fields_and_never_forbidden_data(plan_api, monkeypatch):
    b = plan_api
    model = fake(monkeypatch)
    with b.h.factory() as db:
        employee = db.get(type(b.employee), b.employee.id)
        team = assessment_plans.employee_team(db, employee)
        built = assessment_plans.build_employee_data(
            db, employee=employee, team=team, language="en", today=date(2026, 12, 12)
        )
    assert set(built) == plan_rules.ALLOWED_DATA_KEYS
    assert set(built["employee"]) == plan_rules.ALLOWED_EMPLOYEE_KEYS
    assert (
        built["employee"]["team"] == "Fixture team" and built["employee"]["job_title"] == "Engineer"
    )
    assert built["exams_taken"] == [
        {
            "exam": "PY-1",
            "title": "Synthetic Python",
            "subject": "Python",
            "level": 1,
            "date": "2026-11-20",
            "score_out_of_10": 9.0,
            "section_scores": [{"name": "Logic", "score": 9.0}],
            "passed": True,
        }
    ]
    states = {
        exam["exam"]: (exam["state"], exam["prerequisite_level"])
        for exam in built["available_exams"]
    }
    assert states == {"PY-2": ("available", 1), "PY-3": ("locked", 2)}  # PY-1 passed: not offered
    assert built["plan_period"] == {"start": "2026-12-01", "end": "2026-12-31"}
    # Generate through the leader endpoint and inspect what the model was sent.
    data(b.call("POST", "/plans/generate", "lead", json={"employee_id": str(b.employee.id)}))
    system, user = model.calls[0]
    sent = system + user
    for forbidden in (
        ANSWER_MARKER,
        QUESTION_MARKER,
        RATIONALE_MARKER,
        SURVEY_MARKER,
        QUESTIONNAIRE_MARKER,
    ):
        assert forbidden not in sent
    for word in ("attendance", "idle", "screenshot", "salary", "payroll", "tracker_"):
        assert word not in json.dumps(built).lower()
    assert system.startswith(plan_rules.FRAME.split("{{team_criteria}}")[0])
    assert plan_rules.DEFAULT_CRITERIA in system
    with pytest.raises(ValueError):
        plan_rules.check_data({**built, "survey": {}})
    with pytest.raises(ValueError):
        plan_rules.check_data({**built, "employee": {**built["employee"], "salary": 1}})


def test_invalid_model_json_is_retried_once_then_stored_as_an_error(plan_api, monkeypatch):
    b = plan_api
    model = fake(monkeypatch, {"plans": {"en": {"summary": "half"}}}, {"not": "a plan"})
    plan = data(b.call("POST", "/plans/generate", "lead", json={"employee_id": str(b.employee.id)}))
    assert len(model.calls) == 2
    assert plan["status"] == "error" and plan["error_code"] == "invalid_output"
    assert plan["plan"] is None
    with b.h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciDevelopmentAction)) == 0
    # A second reply that validates after one failure gives a draft.
    model = fake(monkeypatch, assessment_openai.OpenAIUnavailable("timeout"), valid_reply())
    plan = data(b.call("POST", "/plans/generate", "lead", json={"employee_id": str(b.employee.id)}))
    assert len(model.calls) == 2 and plan["status"] == "draft"


def test_not_configured_is_an_error_state_without_any_call(plan_api, monkeypatch):
    from app.core.config import settings

    b = plan_api
    monkeypatch.setattr(settings, "openai_plan_model", "")
    plan = data(b.call("POST", "/plans/generate", "hr", json={"employee_id": str(b.employee.id)}))
    assert plan["status"] == "error" and plan["error_code"] == "not_configured"


def test_unavailable_and_locked_exams_are_dropped_server_side(plan_api, monkeypatch):
    b = plan_api
    fake(monkeypatch, valid_reply())
    plan = data(b.call("POST", "/plans/generate", "lead", json={"employee_id": str(b.employee.id)}))
    assert plan["status"] == "draft"
    assert plan["plan"]["en"]["exams_to_request"] == [
        {"exam": "PY-2", "level": 2, "suggested_week": 3}
    ]
    assert plan["dropped_exams"] == 1  # PY-3 is locked (level 2 not passed)
    invented = plan_rules.filter_exams(
        {"en": body((("FAKE-9", 1), ("Synthetic Python", 2)))},
        [{"exam": "PY-2", "title": "Synthetic Python", "level": 2, "state": "available"}],
    )
    # FAKE-9 is not available; the title match is normalised to the code and real level.
    assert invented[1] == 1
    assert invented[0]["en"]["exams_to_request"] == [
        {"exam": "PY-2", "level": 2, "suggested_week": 3}
    ]
    with b.h.factory() as db:
        actions = db.scalars(
            select(HciDevelopmentAction)
            .where(HciDevelopmentAction.plan_id == UUID(plan["id"]))
            .order_by(HciDevelopmentAction.sort_order)
        ).all()
        assert [a.item_kind for a in actions] == ["focus_area", "exam", "study", "study", "study"]
        assert actions[0].owner_admin_user_id == b.h.admins["lead"].id
        assert actions[0].due_at.astimezone(UTC).date() == date.fromisoformat(
            plan["period"]
        ).replace(day=31)
        assert all(not a.shared_with_employee for a in actions)


def test_leader_edits_and_publishes_and_the_employee_never_sees_the_leader_note(
    plan_api, monkeypatch
):
    b = plan_api
    data(
        b.h.client.put(
            "/api/v1/employee-portal/assessments/plan/language",
            headers=b.portal,
            json={"language": "both"},
        )
    )
    fake(monkeypatch, valid_reply(("en", "ar")))
    plan = data(b.call("POST", "/plans/generate", "lead", json={"employee_id": str(b.employee.id)}))
    assert plan["language"] == "both" and set(plan["plan"]) == {"en", "ar"}
    assert plan["note_for_team_leader"] == "Ready for level 2."
    nothing = data(b.h.client.get("/api/v1/employee-portal/assessments/plan", headers=b.portal))
    assert nothing["plan"] is None  # drafts are not shown
    edited_body = {**plan["plan"]["en"], "summary": "Edited by the leader."}
    edited = data(
        b.call(
            "PUT",
            f"/plans/{plan['id']}",
            "lead",
            json={
                "expected_revision": plan["revision"],
                "plan": {"en": edited_body, "ar": plan["plan"]["ar"]},
                "note_for_team_leader": "Private leader note 4471",
            },
        )
    )
    assert edited["plan"]["en"]["summary"] == "Edited by the leader."
    bad = b.call(
        "PUT",
        f"/plans/{plan['id']}",
        "lead",
        json={"expected_revision": edited["revision"], "plan": {"en": edited_body}},
    )
    assert bad.status_code == 422  # both languages are required for a bilingual plan
    published = data(
        b.call(
            "POST",
            f"/plans/{plan['id']}/publish",
            "lead",
            json={"expected_revision": edited["revision"]},
        )
    )
    assert published["status"] == "published"
    view = b.h.client.get("/api/v1/employee-portal/assessments/plan", headers=b.portal)
    mine = data(view)
    assert mine["language_preference"] == "both"
    assert set(mine["plan"]["plan"]) == {"en", "ar"}
    assert (
        "note_for_team_leader" not in mine["plan"] and "Private leader note 4471" not in view.text
    )
    data(
        b.h.client.put(
            "/api/v1/employee-portal/assessments/plan/language",
            headers=b.portal,
            json={"language": "ar"},
        )
    )
    assert set(
        data(b.h.client.get("/api/v1/employee-portal/assessments/plan", headers=b.portal))["plan"][
            "plan"
        ]
    ) == {"ar"}
    # HR sees it too.
    hr_rows = data(b.call("GET", "/plans?status=published", "hr"))
    assert [row["id"] for row in hr_rows] == [plan["id"]]


def test_plan_scope_follows_teams(plan_api, monkeypatch):
    b = plan_api
    fake(monkeypatch)
    hidden = b.call(
        "POST", "/plans/generate", "lead", json={"employee_id": str(b.h.employees["hidden"].id)}
    )
    assert hidden.status_code == 404
    foreign = b.call("POST", "/plans/generate", "foreign", json={"employee_id": str(b.employee.id)})
    assert foreign.status_code in (403, 404)
    plan = data(b.call("POST", "/plans/generate", "hr", json={"employee_id": str(b.employee.id)}))
    assert b.call("GET", f"/plans/{plan['id']}", "lead").status_code == 200
    assert b.call("GET", f"/criteria?team_id={b.h.team_id}", "empty").status_code == 403


def test_criteria_versions_keep_author_and_date_and_test_runs_are_not_saved(plan_api, monkeypatch):
    b = plan_api
    team = str(b.h.team_id)
    first = data(b.call("GET", f"/criteria?team_id={team}", "lead"))
    assert (
        first["current"]["version"] == 0 and first["current"]["body"] == plan_rules.DEFAULT_CRITERIA
    )
    data(
        b.call(
            "PUT",
            f"/criteria/{team}",
            "lead",
            json={"body": "Focus on Python {{employee_data}} first."},
        )
    )
    data(b.call("PUT", f"/criteria/{team}", "hr", json={"body": "HR wording."}))
    reset = data(b.call("POST", f"/criteria/{team}/reset", "lead"))
    assert [v["version"] for v in reset["versions"]] == [3, 2, 1]
    assert [v["author"] for v in reset["versions"]] == [
        "Fixture lead",
        "Fixture hr",
        "Fixture lead",
    ]
    assert all(v["created_at"] for v in reset["versions"])
    assert (
        reset["current"]["is_default"] is True
        and reset["current"]["body"] == plan_rules.DEFAULT_CRITERIA
    )
    model = fake(monkeypatch, valid_reply())
    with b.h.factory() as db:
        before = db.scalar(select(func.count()).select_from(AssessmentDevPlan))
    tested = data(
        b.call(
            "POST",
            f"/criteria/{team}/test",
            "lead",
            json={"employee_id": str(b.employee.id), "body": "Trial criteria 8812"},
        )
    )
    assert (
        tested["status"] == "ok" and tested["plan"]["en"]["exams_to_request"][0]["exam"] == "PY-2"
    )
    assert "Trial criteria 8812" in model.calls[0][0]
    with b.h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentDevPlan)) == before
    outsider = b.call(
        "POST",
        f"/criteria/{team}/test",
        "lead",
        json={"employee_id": str(b.h.employees["hidden"].id)},
    )
    assert outsider.status_code == 404
    # Braces in criteria are text, never template fields.
    assert plan_rules.system_prompt("{{employee_data}} x", "DATA-7").count("DATA-7") == 1
    assert "{{employee_data}} x" in plan_rules.system_prompt("{{employee_data}} x", "DATA-7")


def test_result_refresh_queues_without_calling_the_model_and_the_job_generates(
    plan_api, monkeypatch
):
    b = plan_api
    model = fake(monkeypatch, valid_reply())
    with b.h.factory() as db:
        assessment_plans.request_refresh(
            db, company_id=b.h.company_id, employee_id=b.employee.id, trigger="result"
        )
        assessment_plans.request_refresh(
            db, company_id=b.h.company_id, employee_id=b.employee.id, trigger="result"
        )
        assert model.calls == []
        db.commit()
        rows = db.scalars(select(AssessmentDevPlan)).all()
        assert [(r.status, r.trigger) for r in rows] == [("generating", "result")]  # deduplicated
        result = assessment_plans.run_monthly(
            db, b.h.company_id, datetime(2026, 12, 12, tzinfo=UTC)
        )
        assert result["processed"] == 1 and result["queued"] == 0
        assert db.scalar(select(AssessmentDevPlan.status)) == "draft"
    with pytest.raises(ValueError):
        assessment_plans.request_refresh(
            None, company_id=b.h.company_id, employee_id=b.employee.id, trigger="x"
        )


def test_monthly_run_on_the_first_queues_team_members(plan_api, monkeypatch):
    b = plan_api
    fake(monkeypatch)
    with b.h.factory() as db:
        first = assessment_plans.run_monthly(
            db, b.h.company_id, datetime(2027, 1, 1, 6, tzinfo=UTC), limit=0
        )
        assert (
            first["queued"] == 1 and first["more_work_likely"] is True
        )  # visible is the only member
        again = assessment_plans.run_monthly(
            db, b.h.company_id, datetime(2027, 1, 1, 7, tzinfo=UTC), limit=5
        )
        assert again["queued"] == 0 and again["processed"] == 1
        other_day = assessment_plans.run_monthly(
            db, b.h.company_id, datetime(2027, 1, 2, tzinfo=UTC)
        )
        assert other_day["queued"] == 0
        period = db.scalar(
            select(AssessmentDevPlan.period).where(AssessmentDevPlan.trigger == "monthly")
        )
        assert period == date(2027, 1, 1)


def test_complete_json_uses_settings_and_never_logs(monkeypatch, caplog):
    from app.core.config import settings

    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(settings, "openai_plan_model", "test-model")
    monkeypatch.setattr(settings, "openai_api_key", SecretStr("sk-test-not-real"))
    monkeypatch.setattr(settings, "openai_base_url", "https://openai.invalid/v1/")
    seen = {}

    class Response:
        status_code = 200

        @staticmethod
        def json():
            return {"choices": [{"message": {"content": json.dumps({"ok": True})}}]}

    class Client:
        def __init__(self, timeout):
            seen["timeout"] = timeout

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers, json):
            seen.update(url=url, headers=headers, body=json)
            return Response()

    monkeypatch.setattr(assessment_openai.httpx, "Client", Client)
    assert assessment_openai.complete_json(
        "SYSTEM-PROMPT-X", "USER-Y", schema={"type": "object"}
    ) == {"ok": True}
    assert seen["url"] == "https://openai.invalid/v1/chat/completions"
    assert seen["headers"]["Authorization"] == "Bearer sk-test-not-real"
    assert (
        seen["body"]["model"] == "test-model"
        and seen["body"]["temperature"] == settings.openai_plan_temperature
    )
    assert seen["body"]["response_format"]["type"] == "json_schema"
    assert seen["timeout"] == settings.openai_plan_timeout_seconds
    for secret in ("sk-test-not-real", "SYSTEM-PROMPT-X", "USER-Y"):
        assert secret not in caplog.text

    class Broken(Client):
        def post(self, url, headers, json):
            class Bad(Response):
                @staticmethod
                def json():
                    return {"choices": [{"message": {"content": "not json"}}]}

            return Bad()

    monkeypatch.setattr(assessment_openai.httpx, "Client", Broken)
    with pytest.raises(assessment_openai.OpenAIUnavailable) as error:
        assessment_openai.complete_json("s", "u")
    assert error.value.code == "invalid_json"
    monkeypatch.setattr(settings, "openai_api_key", SecretStr(""))
    with pytest.raises(assessment_openai.OpenAIUnavailable) as error:
        assessment_openai.complete_json("s", "u")
    assert error.value.code == "not_configured"
