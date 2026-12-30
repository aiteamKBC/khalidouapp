# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 4C: the AI personal analysis, its criteria and its privacy.

OpenAI is always faked. "Now" is 20 March 2030. Expected values are worked out
by hand from the scores each test writes.
"""

import json
import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from app.core.config import settings
from app.domain.assessments import ai_criteria, personal_ai
from app.domain.assessments.arabic import arabic_for
from app.domain.hci import privacy
from app.models import AuditLog, Employee
from app.models.assessments import AssessmentEmployeeSetting
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.models.questionnaires import AssessmentPersonalAnalysis
from app.services import (
    assessment_openai,
    assessment_personal_analysis,
    hci_attempts,
    questionnaire_results,
)
from questionnaire_seed import World
from test_assessment_exam import exam  # noqa: F401
from test_assessment_open import enabled, hci_me, roll  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

PORTAL = "/employee-portal/assessments/questionnaires"


class Clock:
    value = datetime(2030, 3, 20, 12, 0, tzinfo=UTC)

    def __call__(self):
        return self.value


class FakeModel:
    """Answers with ``replies`` in turn, then with a good text in the asked language."""

    def __init__(self):
        self.replies, self.calls = [], []

    def __call__(self, system, user, **options):
        self.calls.append((system, user, options))
        reply = self.replies.pop(0) if self.replies else None
        if isinstance(reply, Exception):
            raise reply
        return reply or good('"output_language": "ar"' in system, changes=told(system))


FIRST_CHANGE = {
    "test": "Role clarity",
    "topic": "Goals",
    "direction": "first",
    "text": "You answered Goals for the first time.",
}


def told(system):
    """One honest change per move in the data the model was given."""
    block = json.loads(system.split("PERSON DATA:\n")[1].split("\n\nOUTPUT FORMAT")[0])
    return [
        {
            **{key: move[key] for key in ("test", "topic", "direction")},
            "text": f"{move['topic']}: {move['direction']}.",
        }
        for move in block["moves"][:6]
    ]


def good(arabic=False, **changes):
    if arabic:
        body = {
            "overview": "تميل إلى الأفكار الجديدة وتفضّل خطة واضحة.",
            "strengths": ["تتعلم بسرعة.", "تنظّم عملك جيداً."],
            "working_style": "قد تفضّل العمل على مهمة واحدة في كل مرة.",
            "suits_him": ["المهام التي تحتاج إلى أفكار جديدة.", "بيئة عمل هادئة."],
            "growth_areas": ["طلب الملاحظات في وقت مبكر."],
            "next_steps": ["اختر مهمة واحدة وخطط لها.", "اطلب ملاحظة واحدة."],
            "changes": [FIRST_CHANGE],
        }
    else:
        body = {
            "overview": "You tend to enjoy new ideas and prefer a clear plan.",
            "strengths": ["You learn quickly.", "You keep your work in order."],
            "working_style": "You may prefer one task at a time.",
            "suits_him": ["Tasks that need new ideas.", "A quiet place to work."],
            "growth_areas": ["Ask for feedback early."],
            "next_steps": ["Pick one task and plan it.", "Ask for one piece of feedback."],
            "changes": [FIRST_CHANGE],
        }
    return {**body, **changes}


@pytest.fixture()
def world(exam, monkeypatch):
    clock = Clock()
    for module in (questionnaire_results, assessment_personal_analysis):
        monkeypatch.setattr(module, "now", clock)
    model = FakeModel()
    monkeypatch.setattr(assessment_openai, "complete_json", model)
    monkeypatch.setattr(settings, "openai_plan_model", "plan-model")
    monkeypatch.setattr(settings, "openai_personal_model", "")
    monkeypatch.setattr(settings, "openai_api_key", SecretStr("sk-test-not-real"))
    world = World(exam)
    world.clock, world.model, world.me = clock, model, exam.employees["visible"].id
    return world


def answer(world, code="RCL", month="2030-03", scores=None, group="checkin", **values):
    test = world.test(code, values.pop("family", "person"), group, **values)
    attempt = world.answer(test, world.me, f"{month}-05T10:00", scores or {"Goals": 7.3})
    return test, attempt


def note(world, attempt_id):
    with world.h.factory() as db:
        assessment_personal_analysis.note_submission(db, db.get(HciAssignment, attempt_id))
        db.commit()


def work(world, limit=5):
    with world.h.factory() as db:
        return assessment_personal_analysis.run_due(db, world.h.company_id, limit)


def rows(world):
    with world.h.factory() as db:
        return list(
            db.scalars(
                select(AssessmentPersonalAnalysis).order_by(AssessmentPersonalAnalysis.created_at)
            )
        )


def analysis(world, actor="visible"):
    return data(world.h.api("GET", PORTAL, actor))["analysis"]


def ask_hr(world, actor="hr", status=200):
    return data(world.h.api("POST", f"/assessments/people/{world.me}/analysis", actor), status)


# ---- what is sent --------------------------------------------------------------------------


def test_the_payload_holds_only_what_is_allowed(world):
    h = world.h
    with h.factory() as db:
        person = db.get(Employee, world.me)
        person.name, person.email = "Mariam Adel", "mariam.adel@example.invalid"
        person.employee_code, person.job_title = "KC-0417", "Designer (Mariam Adel, KC-0417)"
        db.commit()
    answer(world, "RCL", "2030-02", {"Goals": 5.0, "Limits": None}, title="Role clarity")
    # Turnover intention moved into the personal family is still never sent.
    answer(world, "TI", scores={"Intention to leave": 9.1}, ai_excluded=True, title="Plans to stay")
    # The setting was lost, the topic itself still keeps it out.
    answer(world, "TI-COPY", scores={"Intention to leave": 9.2}, title="Copy")
    answer(world, "WELLBEING", scores={"Energy": 9.3}, ai_excluded=True)
    # Well-being by its kind only, without the setting.
    answer(world, "CARE", scores={"Energy": 9.4}, assessment_kind="wellbeing")
    answer(world, "OJ", scores={"Respect": 9.6}, family="company", group=None)
    ask_hr(world)
    assert work(world)["processed"] == {"ready": 1}
    ((system, user, options),) = world.model.calls
    block = json.loads(system.split("PERSON DATA:\n")[1].split("\n\nOUTPUT FORMAT")[0])
    assert block == {
        "person": {"team": "Fixture team", "job_title": "Designer"},
        "output_language": "en",
        "analysis_month": "2030-03",
        "last_analysis_month": None,
        "tests": [
            {
                "test": "Role clarity",
                "kind": "checkin",
                "results": [
                    {
                        "month": "2030-02",
                        "new": True,
                        "topics": [
                            {"topic": "Goals", "score": 5.0, "scale_min": 1, "scale_max": 10}
                        ],
                    }
                ],
            }
        ],
        "moves": [],
    }
    sent = system + user
    for private in (
        "Mariam",
        "Adel",
        "example.invalid",
        "KC-0417",
        str(world.me),
        str(h.company_id),
        "Intention to leave",
        "Plans to stay",
        "Energy",
        "Respect",
        "9.1",
        "9.2",
        "9.3",
        "9.4",
        "9.6",
        "Q1",
    ):
        assert private not in sent
    assert options["model"] == "plan-model"


def test_check_data_refuses_any_other_field():
    block = {
        "person": {"team": None, "job_title": "Designer"},
        "output_language": "en",
        "analysis_month": "2030-03",
        "last_analysis_month": None,
        "tests": [
            {
                "test": "Role clarity",
                "kind": "checkin",
                "results": [
                    {
                        "month": "2030-03",
                        "new": True,
                        "topics": [{"topic": "Goals", "score": 5, "scale_min": 1, "scale_max": 10}],
                    }
                ],
            }
        ],
        "moves": [],
    }
    personal_ai.check_data(block)

    def broken(change):
        copy = json.loads(json.dumps(block))
        change(copy)
        with pytest.raises(ValueError):
            personal_ai.check_data(copy)

    broken(lambda b: b.update(employee_id="x"))
    broken(lambda b: b["person"].update(name="x"))
    broken(lambda b: b["tests"][0].update(code="RCL"))
    broken(lambda b: b["tests"][0]["results"][0].update(answers={}))
    broken(lambda b: b["tests"][0]["results"][0]["topics"][0].update(topic="Turnover intention"))
    broken(lambda b: b["tests"][0].update(test="استبيان الرفاه"))


def test_labels_lose_names_but_keep_the_job():
    clean = personal_ai.clean_label
    assert clean("Mariam's team", ["Mariam Adel"]) == "team"
    assert clean("محاسب أول - مريم عادل", ["مريم عادل"]) == "محاسب أول"
    assert clean("Sales, a@b.co +44 7700 900123", []) == "Sales"
    assert clean("Mariam Adel", ["Mariam Adel"]) is None and clean(None, []) is None


# ---- when it runs ------------------------------------------------------------------------------


def test_a_burst_of_tests_gives_one_analysis(world):
    _test, first = answer(world, "BFT", scores={"Openness": 8.0}, group="profile")
    _test, second = answer(world, "RCL")
    assert analysis(world)["state"] == "none"
    note(world, first)
    world.clock.value += timedelta(minutes=4)
    note(world, second)
    assert [row.state for row in rows(world)] == ["queued"]
    world.clock.value += timedelta(minutes=4)  # eight after the first, four after the second
    assert work(world)["processed"] == {} and analysis(world)["state"] == "queued"
    world.clock.value += timedelta(minutes=1)
    assert work(world)["processed"] == {"ready": 1}
    assert len(world.model.calls) == 1
    view = analysis(world)
    assert (view["state"], view["period"], view["languages"]) == ("ready", "2030-03", ["en"])
    # The first analysis has nothing to compare with.
    assert view["bodies"]["en"] == {**good(), "changes": ""}
    assert work(world)["processed"] == {}


def test_what_hr_asks_for_goes_before_the_automatic_ones(world):
    answer(world, "RCL")
    with world.h.factory() as db:
        other = next(row for key, row in world.h.employees.items() if row.id != world.me)
        db.add(
            AssessmentPersonalAnalysis(
                company_id=world.h.company_id,
                employee_id=other.id,
                period=world.clock().date().replace(day=1),
                state="queued",
                trigger="submit",
                language="en",
                created_at=world.clock() - timedelta(hours=1),
                updated_at=world.clock() - timedelta(hours=1),
            )
        )
        db.commit()
    ask_hr(world)
    work(world, limit=1)
    assert analysis(world)["state"] == "ready"


def test_only_personal_tests_queue_and_a_failure_never_breaks_submission(world, monkeypatch):
    for code, values in (
        ("OJ", {"family": "company", "group": None}),
        ("TI", {"ai_excluded": True}),
        ("WELLBEING", {}),
    ):
        note(world, answer(world, code, **values)[1])
    assert rows(world) == [] and analysis(world)["state"] == "waiting_for_answers"

    from test_questionnaire_periods import personality, submit

    monkeypatch.setattr(
        assessment_personal_analysis, "_queue", lambda *a, **k: (_ for _ in ()).throw(OSError())
    )
    roll(world.h, personality(world.h))
    submit(world.h, None, "visible", {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3})
    assert rows(world) == []


def test_a_real_submission_queues_and_withdrawing_removes_the_text(world):
    from test_questionnaire_periods import personality, submit

    h = world.h
    world.clock.value = datetime.now(UTC)
    roll(h, personality(h))
    attempt = submit(h, None, "visible", {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3})
    assert [row.trigger for row in rows(world)] == ["submit"]
    world.clock.value += timedelta(minutes=6)
    assert work(world)["processed"] == {"ready": 1}
    assert analysis(world)["state"] == "ready"
    with h.factory() as db:
        revision = db.get(HciAssignment, UUID(attempt)).revision
        hci_attempts.withdraw(db, db.get(Employee, world.me), UUID(attempt), revision)
    view = analysis(world)
    assert view["bodies"] == {} and view["state"] == "queued"
    # Nothing is left to read: the waiting row goes and the model is not called.
    world.clock.value += timedelta(minutes=6)
    assert work(world)["processed"] == {"nothing_to_read": 1}
    assert rows(world) == [] and len(world.model.calls) == 1


def test_the_next_analysis_knows_what_is_new(world):
    test, _attempt = answer(world, "RCL", "2030-02", {"Goals": 5.0})
    ask_hr(world)
    work(world)
    world.clock.value += timedelta(days=5)
    latest = world.answer(test, world.me, "2030-03-24T10:00", {"Goals": 6.5})
    note(world, latest)
    world.clock.value += timedelta(minutes=6)
    assert work(world)["processed"] == {"ready": 1}
    system = world.model.calls[1][0]
    block = json.loads(system.split("PERSON DATA:\n")[1].split("\n\nOUTPUT FORMAT")[0])
    assert block["last_analysis_month"] == "2030-03"
    assert [(r["month"], r["new"]) for r in block["tests"][0]["results"]] == [
        ("2030-02", False),
        ("2030-03", True),
    ]
    assert block["moves"] == [
        {
            "test": "Test RCL",
            "topic": "Goals",
            "direction": "rose",
            "before": 5.0,
            "now": 6.5,
        }
    ]
    assert analysis(world)["bodies"]["en"]["changes"] == "Goals: rose."


def moved(before, now, language="en"):
    """A data block where Goals moved from ``before`` to ``now`` since February."""
    data = block(language)
    topic = data["tests"][0]["results"][0]["topics"][0]
    topic["score"] = now
    data["tests"][0]["results"].insert(
        0, {"month": "2030-02", "new": False, "topics": [{**topic, "score": before}]}
    )
    data["moves"] = personal_ai.moves_of(data["tests"], "2030-02")
    personal_ai.check_data(data)
    return data


@pytest.mark.parametrize(
    ("direction", "text", "ok"),
    [
        ("rose", "Goals rose from 4.2 to 7.6.", True),
        ("rose", "ارتفعت الأهداف من ٤٫٢ إلى ٧٫٦.", True),
        # What the real model wrote: a rise told as a fall.
        ("fell", "Your check-in shows lower goals.", False),
        ("rose", "Your check-in shows lower goals.", False),
        ("rose", "انخفضت الأهداف.", False),
        ("rose", "Goals moved from 7.6 to 4.2.", False),
        # Another real one: the reader cannot tell what moved.
        ("rose", "The topic rose.", None),
        ("rose", "ارتفعت درجة هذا الموضوع.", None),
        ("rose", "Goals rose, so this topic is higher.", True),
    ],
)
def test_a_change_told_the_wrong_way_round_is_refused(direction, text, ok):
    change = {"test": "Role clarity", "topic": "Goals", "direction": direction, "text": text}
    data = moved(4.2, 7.6, "ar" if "\u0627" in text else "en")
    reply = good(data["output_language"] == "ar", changes=[change])
    if ok:
        assert personal_ai.validate_reply(reply, data)["changes"] == text
    else:
        with pytest.raises(ValueError, match="name its topic" if ok is None else "direction"):
            personal_ai.validate_reply(reply, data)


def test_every_change_must_be_a_real_move_and_none_may_be_silent():
    data = moved(4.2, 7.6)
    with pytest.raises(ValueError, match="empty"):
        personal_ai.validate_reply(good(changes=[]), data)
    other = {"test": "Role clarity", "topic": "Limits", "direction": "rose", "text": "Limits rose."}
    with pytest.raises(ValueError, match="direction"):
        personal_ai.validate_reply(good(changes=[other]), data)
    rose = {**other, "topic": "Goals", "text": "Goals rose."}
    with pytest.raises(ValueError, match="other way"):
        personal_ai.validate_reply(good(overview="Goals dropped this month.", changes=[rose]), data)
    data["moves"][0]["direction"] = "fell"
    with pytest.raises(ValueError, match="moves"):
        personal_ai.check_data(data)


def test_the_request_names_the_language():
    assert "plain English" in personal_ai.output_request("en")
    assert "Arabic" in personal_ai.output_request("ar")


def test_an_abandoned_claim_is_taken_again_and_a_late_reply_is_dropped(world):
    answer(world)
    ask_hr(world)
    with world.h.factory() as db:
        claim = assessment_personal_analysis._claim(db, world.h.company_id, world.clock())
    assert analysis(world)["state"] == "working" and work(world)["processed"] == {}
    world.clock.value += timedelta(minutes=13)
    assert work(world)["processed"] == {"ready": 1}
    with world.h.factory() as db:
        assert assessment_personal_analysis.process(db, *claim) == "gone"
    assert [row.state for row in rows(world)] == ["ready"]


# ---- the reply ---------------------------------------------------------------------------------------


def test_refused_replies_are_retried_and_never_shown(world, caplog):
    answer(world)
    ask_hr(world)
    world.model.replies = [
        good(overview="You scored 9.8 out of 10 for goals."),
        good(working_style="You are more careful than your colleagues."),
    ]
    with caplog.at_level(logging.DEBUG):
        assert work(world)["processed"] == {"ready": 1}
    assert len(world.model.calls) == 3
    assert "states a number that is not in the data" in world.model.calls[1][1]
    assert "9.8" not in world.model.calls[1][1]
    logged = " ".join(record.getMessage() for record in caplog.records)
    for private in ("9.8", "careful", "new ideas", "Goals", "Fixture visible", "7.3"):
        assert private not in logged


def test_after_three_refusals_the_old_text_stays(world):
    answer(world)
    ask_hr(world)
    work(world)
    world.clock.value += timedelta(hours=1)
    assert ask_hr(world)["state"] == "queued"
    world.model.replies = [good(overview="٩٨ نقطة")] * 3
    assert work(world)["processed"] == {"error": 1}
    view = analysis(world)
    assert view["state"] == "error" and view["bodies"]["en"]["overview"].startswith("You tend")
    assert rows(world)[-1].error_code == "invalid_output"


@pytest.mark.parametrize(
    "changes",
    [
        {"overview": "Your goals rose by 2.3 points."},
        {"overview": "حصلت على ٩ في الأهداف."},
        {"overview": "You reached ninety percent."},
        {"overview": "You scored nine out of ten."},
        {"overview": "word " * 136},
        {"overview": ""},
        {"strengths": ["Only one."]},
        {"strengths": "text"},
        {"next_steps": ["a", "b", "c", "d", "e", "f"]},
        {"extra": "x"},
        {"growth_areas": ["Your well-being needs care."]},
        {"changes": [{**FIRST_CHANGE, "text": "You may want to stay in the company."}]},
        {"changes": "text"},
    ],
)
def test_validator_refuses(changes):
    with pytest.raises(ValueError):
        personal_ai.validate_reply(good(**changes), block())


def block(language="en", last="2030-02"):
    data = {
        "person": {"team": "Design", "job_title": "Designer"},
        "output_language": language,
        "analysis_month": "2030-03",
        "last_analysis_month": last,
        "tests": [
            {
                "test": "Role clarity",
                "kind": "checkin",
                "results": [
                    {
                        "month": "2030-03",
                        "new": True,
                        "topics": [
                            {"topic": "Goals", "score": 7.3, "scale_min": 1, "scale_max": 10}
                        ],
                    }
                ],
            }
        ],
    }
    data["moves"] = personal_ai.moves_of(data["tests"], last)
    return data


def test_validator_keeps_text_whole_and_accepts_numbers_from_the_data():
    text = " ".join(["word"] * 135)  # 1.5 times 90 words is kept whole
    body = personal_ai.validate_reply(good(overview=text), block())
    assert body["overview"] == text
    assert personal_ai.validate_reply(
        good(overview="Goals: 7.3 on a scale of 1 to 10 in March 2030."), block()
    )
    assert personal_ai.validate_reply(good(True, overview="الأهداف: ٧٫٣ من ١٠."), block("ar"))
    with pytest.raises(ValueError, match="language"):
        personal_ai.validate_reply(good(), block("ar"))


def test_arabic_and_both_languages(world):
    answer(world)
    with world.h.factory() as db:
        db.add(
            AssessmentEmployeeSetting(
                company_id=world.h.company_id, employee_id=world.me, plan_language="both"
            )
        )
        db.commit()
    ask_hr(world)
    assert work(world)["processed"] == {"ready": 1}
    assert len(world.model.calls) == 2
    view = analysis(world)
    assert view["languages"] == ["en", "ar"]
    assert view["bodies"]["ar"]["overview"].startswith("تميل")


# ---- who, and not set up ----------------------------------------------------------------------------


def test_everyone_allowed_reads_the_same_text_and_a_leader_none(world):
    answer(world)
    ask_hr(world)
    work(world)
    h, address = world.h, f"/assessments/people/{world.me}"
    mine = analysis(world)
    for actor in ("owner", "hr"):
        assert data(h.api("GET", f"{address}/questionnaires", actor))["analysis"] == mine
    sealed = rows(world)[0].encrypted_result
    assert "new ideas" not in sealed
    calls = [
        ("GET", f"{address}/questionnaires", {}),
        ("POST", f"{address}/analysis", {}),
        ("GET", "/assessments/ai-criteria/personal", {}),
        ("PUT", "/assessments/ai-criteria/personal", {"json": {"body": "x"}}),
        ("POST", "/assessments/ai-criteria/team/reset", {}),
        (
            "POST",
            "/assessments/ai-criteria/personal/test",
            {"json": {"employee_id": str(world.me), "body": "x"}},
        ),
        (
            "POST",
            "/assessments/ai-criteria/team/test",
            {"json": {"team_id": str(h.team_id), "body": "x"}},
        ),
    ]
    for method, path, options in calls:
        assert h.api(method, path, "lead", **options).status_code == 403, path
        assert h.api(method, path, "visible", **options).status_code in (401, 403), path
    assert h.api("POST", f"{address}/analysis", "foreign").status_code == 404


def test_not_set_up_waits_and_falls_back_to_the_plan_model(world, monkeypatch):
    monkeypatch.setattr(settings, "openai_plan_model", "")
    _test, attempt = answer(world)
    note(world, attempt)
    world.clock.value += timedelta(minutes=10)
    assert work(world) == {"enabled": False}
    assert analysis(world)["state"] == "not_configured"
    refused = world.h.api("POST", f"/assessments/people/{world.me}/analysis", "hr")
    assert (refused.status_code, refused.json()["error"]["code"]) == (
        409,
        "ASSESSMENT_AI_NOT_CONFIGURED",
    )
    monkeypatch.setattr(settings, "openai_personal_model", "personal-model")
    assert work(world)["processed"] == {"ready": 1}
    assert world.model.calls[0][2]["model"] == "personal-model"
    assert world.model.calls[0][2]["timeout_seconds"] == 90


def test_no_personal_answers_yet(world):
    refused = world.h.api("POST", f"/assessments/people/{world.me}/analysis", "hr")
    assert refused.json()["error"]["code"] == "ASSESSMENT_AI_NO_ANSWERS"
    assert analysis(world)["state"] == "waiting_for_answers"


# ---- criteria --------------------------------------------------------------------------------------------


def test_criteria_versions_reset_and_test_without_saving(world):
    h, path = world.h, "/assessments/ai-criteria/personal"
    shipped = data(h.api("GET", path))
    assert shipped["current"]["version"] == 0 and shipped["versions"] == []
    assert shipped["current"]["body"] == ai_criteria.DEFAULT_PERSONAL
    saved = data(h.api("PUT", path, json={"body": "  Focus on planning. {{person_data}}  "}))
    assert saved["current"]["version"] == 1 and saved["current"]["author"] == "Fixture hr"
    assert data(h.api("GET", "/assessments/ai-criteria/team"))["current"]["version"] == 0

    answer(world)
    tried = data(
        h.api(
            "POST",
            f"{path}/test",
            json={"employee_id": str(world.me), "body": "Try this instead."},
        )
    )
    assert tried == {"bodies": {"en": {**good(), "changes": ""}}}
    assert "CRITERIA:\nTry this instead.\n" in world.model.calls[0][0]
    assert rows(world) == [] and data(h.api("GET", path))["current"]["version"] == 1

    ask_hr(world)
    work(world)
    system = world.model.calls[1][0]
    # The placeholder typed by HR stays plain text: the data appears once.
    assert "Focus on planning. {{person_data}}" in system and system.count('"analysis_month"') == 1
    assert rows(world)[0].criteria_version == 1

    back = data(h.api("POST", f"{path}/reset"))
    assert (back["current"]["version"], back["current"]["is_default"]) == (2, True)
    assert [row["version"] for row in back["versions"]] == [2, 1]
    assert h.api("PUT", path, json={"body": "   "}).status_code == 422
    assert h.api("GET", "/assessments/ai-criteria/other").status_code == 422
    with h.factory() as db:
        assert (
            db.scalar(
                select(func.count())
                .select_from(AuditLog)
                .where(AuditLog.action.like("assessments.ai_criteria.%"))
            )
            == 3
        )


def test_a_failed_criteria_test_says_so(world):
    answer(world)
    world.model.replies = [assessment_openai.OpenAIUnavailable("timeout")] * 3
    response = world.h.api(
        "POST",
        "/assessments/ai-criteria/personal/test",
        json={"employee_id": str(world.me), "body": "x"},
    )
    assert (response.status_code, response.json()["error"]["code"]) == (
        502,
        "ASSESSMENT_AI_FAILED",
    )


# ---- notices -------------------------------------------------------------------------------------------------


def test_notices_say_who_sees_the_summary_in_both_languages():
    def text(checkin, family, excluded):
        return privacy.notice_text(checkin=checkin, family=family, ai_excluded=excluded)

    assert text(False, "company", False) == privacy.IDENTITY_LINKED_NOTICE
    assert text(False, None, True) == privacy.IDENTITY_LINKED_NOTICE
    for checkin in (False, True):
        told, excluded = text(checkin, "person", False), text(checkin, "person", True)
        assert "AI-assisted summary is produced" in told
        assert "You, HR and General Admin can see it" in told and "leader cannot" in told
        assert "not used for any AI-assisted summary" in excluded
        assert "الذكاء الاصطناعي" in arabic_for(told) and "الإدارة العامة" in arabic_for(told)
        assert "لا تُستخدم" in arabic_for(excluded)


def test_a_new_campaign_of_a_personal_test_carries_the_notice(world):
    from test_questionnaire_periods import personality

    h = world.h
    version = personality(h)
    roll(h, version)
    listed = data(hci_me(h, "GET"))[0]
    assert listed["privacy_notice"] == privacy.PERSONAL_NOTICE
    assert listed["privacy_notice_ar"] == arabic_for(privacy.PERSONAL_NOTICE) != ""
    with h.factory() as db:
        assert db.get(HciInstrument, UUID(version["instrument_id"])).ai_excluded is False
