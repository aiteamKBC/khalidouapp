# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 016 agent A: the person's assessment report and its AI manager summary.

Black-box over HTTP with synthetic people and papers; OpenAI is replaced by a
stub of ``assessment_openai.complete_json``. Expected values are worked out
by hand from specs/016-ai-reports/contracts.md and the scoring in
test_assessment_station (WEAK -> 6.0 not yet, GOOD -> 8.0 pass).
"""

import json
import random
import string
from datetime import timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from pydantic import SecretStr
from sqlalchemy import select

from app.domain.assessments import report_ai
from app.models import AuditLog, Employee
from app.models.assessments import AssessmentCandidate, AssessmentReportSummary
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_openai
from test_assessment_exam import KEYS, NUMERIC_KEY, exam, paper  # noqa: F401
from test_assessment_station import GOOD, WEAK, approved_code, take
from test_assessment_survey import employee_headers
from test_candidate_admin import cand, candidate_detail  # noqa: F401
from test_candidate_station import Recorder, setup
from test_candidate_station import take as candidate_take
from test_hci_foundation import data, hci_api  # noqa: F401

EN_DISCLAIMER = "AI-assisted reading; not a hiring decision or a psychological assessment."
AR_DISCLAIMER = "قراءة بمساعدة الذكاء الاصطناعي؛ ليست قرار توظيف ولا تقييماً نفسياً."
VALID = {
    "overview": "Solid on most choice questions, with a few topics answered wrongly.",
    "strengths": ["The number question was answered correctly."],
    "needs_checking": ["Two choice questions were answered wrongly."],
    "next_step": "Go through the wrong answers together and agree what to practise.",
}
VALID_AR = {
    "overview": "أداء جيد في أغلب أسئلة الاختيار مع بعض الأخطاء.",
    "strengths": ["سؤال الأرقام أُجيب عنه بشكل صحيح."],
    "needs_checking": ["بعض أسئلة الاختيار تحتاج مراجعة."],
    "next_step": "مراجعة الإجابات الخاطئة معاً والاتفاق على ما يجب التدرب عليه.",
}


@pytest.fixture()
def ai(monkeypatch):
    """A configured model and a stub of OpenAI: ``ai.replies`` are returned in order."""
    from app.core.config import settings

    monkeypatch.setattr(settings, "openai_api_key", SecretStr("sk-synthetic"))
    monkeypatch.setattr(settings, "openai_report_model", "report-model")
    monkeypatch.setattr(settings, "openai_plan_model", "")

    class Stub:
        replies: list = []
        calls: list = []

    stub = Stub()
    stub.replies, stub.calls = [], []

    def complete_json(system, user, **kwargs):
        stub.calls.append({"system": system, "user": user, **kwargs})
        reply = stub.replies.pop(0) if stub.replies else VALID
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(assessment_openai, "complete_json", complete_json)
    return stub


def report(h, employee_id, actor="hr", status=200, attempt_ids=None, language="en"):
    params = [("language", language)] + [("attempt_ids", str(a)) for a in attempt_ids or []]
    response = h.api("GET", f"/assessments/people/{employee_id}/report", actor, params=params)
    assert response.status_code == status, response.text
    return response.json()["data"] if status == 200 else response.json()


def summarise(h, employee_id, attempt_ids, language="en", status=200, actor="hr"):
    response = h.api(
        "POST",
        f"/assessments/people/{employee_id}/report/summary",
        actor,
        json={"attempt_ids": [str(a) for a in attempt_ids], "language": language},
    )
    assert response.status_code == status, response.text
    return response.json()["data"] if status == 200 else response.json()


def taken(h, who="visible", answers=WEAK, **kwargs):
    # Letters only: the title reaches the AI and must not add digit strings.
    letters = "".join(random.choices(string.ascii_uppercase, k=6))
    instrument = paper(h, f"RP-{letters}", level=1, **kwargs)
    _, code = approved_code(h, who, instrument)
    attempt_id, _ = take(h, who, code, answers)
    return attempt_id


def mark_all(h, attempt_id, given, feedback=""):
    queue = h.api("GET", "/assessments/marking", "hr").json()["data"]
    entry = next(row for row in queue if row["attempt_id"] == attempt_id)
    response = h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/marks",
        "hr",
        json={
            "expected_revision": entry["revision"],
            "marks": [{"item_id": key, "mark": mark} for key, mark in given.items()],
            "feedback": feedback,
        },
    )
    assert response.status_code == 200, response.text


def emp(h, who="visible"):
    return h.employees[who].id


def audits(h, action):
    with h.factory() as db:
        return list(db.scalars(select(AuditLog).where(AuditLog.action == action)))


def summary_rows(h, employee_id):
    with h.factory() as db:
        return list(
            db.scalars(
                select(AssessmentReportSummary)
                .where(AssessmentReportSummary.employee_id == employee_id)
                .order_by(AssessmentReportSummary.generated_at)
            )
        )


# ---- the view -------------------------------------------------------------------------


def test_hr_gets_the_view_with_tiles_from_saved_results(exam, ai):
    h = exam
    weak = taken(h, answers=WEAK)
    good = taken(h, answers=GOOD)
    body = report(h, emp(h))
    assert body["person"] == {
        "id": str(emp(h)),
        "name": "Fixture visible",
        "kind": "employee",
        "role": "Engineer",
        "team": "Fixture team",
    }
    assert body["language"] == "en"
    assert {row["attempt_id"] for row in body["attempts"]} == {weak, good}
    assert all(row["released"] and row["selected"] for row in body["attempts"])
    with h.factory() as db:
        saved = {
            str(row.id): (float(row.score_total), row.passed)
            for row in db.scalars(
                select(HciAssignment).where(HciAssignment.id.in_([UUID(weak), UUID(good)]))
            )
        }
    tiles = {tile["attempt_id"]: tile for tile in body["tiles"]}
    assert {key: (tile["score_total"], tile["passed"]) for key, tile in tiles.items()} == saved
    assert saved == {weak: (6.0, False), good: (8.0, True)}
    assert tiles[weak]["pass_mark"] == 8.0
    assert {row["name"]: row["score"] for row in tiles[good]["sections"]} == {
        "All questions": 8.0,
        "Numbers": 10.0,
    }
    # Sheets are the HR answer sheet: keys included, one per selected attempt.
    assert len(body["sheets"]) == 2
    assert all(sheet["keys_included"] for sheet in body["sheets"])
    assert {row["item_id"]: row["correct_answer"] for row in body["sheets"][0]["items"]} == KEYS
    assert body["review_notes"] == []
    assert body["summary"] is None
    assert body["ai"] == {"configured": True}
    assert body["footer"]["disclaimer"] == EN_DISCLAIMER
    assert body["footer"]["confidentiality"].startswith("Confidential.")
    # One audit row for the view, none per sheet.
    assert len(audits(h, "assessment_report_viewed")) == 1
    assert audits(h, "assessment_answer_sheet_viewed") == []

    only_good = report(h, emp(h), attempt_ids=[good])
    assert [tile["attempt_id"] for tile in only_good["tiles"]] == [good]
    assert {row["attempt_id"]: row["selected"] for row in only_good["attempts"]} == {
        weak: False,
        good: True,
    }


def test_only_hr_may_read_or_generate(cand, ai):
    h = cand
    taken(h)
    # Team leader of the person's team: 403, for the view and the summary.
    assert report(h, emp(h), actor="lead", status=403)["error"]["code"] == (
        "ASSESSMENTS_HR_REQUIRED"
    )
    assert summarise(h, emp(h), [uuid4()], actor="lead", status=403)
    # The employee's portal token and a candidate's exam token are refused.
    path = f"/api/v1/assessments/people/{emp(h)}/report"
    assert h.client.get(path, headers=employee_headers(h, "visible")).status_code in (401, 403)
    candidate, password = setup(h, exams=[h.paper_a])
    token = data(
        Recorder(h)("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )["session_token"]
    refused = h.client.get(path, headers={"Authorization": f"Bearer {token}"})
    assert refused.status_code in (401, 403)
    refused = h.client.post(
        path + "/summary",
        headers={"Authorization": f"Bearer {token}"},
        json={"attempt_ids": [str(uuid4())], "language": "en"},
    )
    assert refused.status_code in (401, 403)
    assert ai.calls == []


def test_unknown_person_is_not_found(exam, ai):
    report(exam, uuid4(), status=404)


# ---- review notes ------------------------------------------------------------------------


def test_review_notes_for_no_key_mark_differs_awaiting_and_unreleased(exam, ai):
    h = exam
    # Person-marked test: Q1 (right) gets 0 and Q2 (wrong) gets 1; W1 has no key.
    marked = taken(h, answers={**WEAK, "W1": "My design"}, free_text=True, marker_mode="human")
    mark_all(h, marked, {"Q1": 0, "Q2": 1, "Q3": 1, "Q4": 0, "Q5": 1, "W1": 3})
    # Still waiting for a person.
    waiting = taken(h, answers={**WEAK, "W1": "Draft"}, free_text=True, marker_mode="human")
    # Scored but held for HR review.
    held = taken(h, answers=GOOD)
    with h.factory() as db:
        row = db.get(HciAssignment, UUID(held))
        row.result_held_at, row.result_released_at = row.result_released_at, None
        db.commit()

    body = report(h, emp(h))
    assert [tile["attempt_id"] for tile in body["tiles"]] == [marked]
    states = {row["attempt_id"]: (row["state"], row["released"]) for row in body["attempts"]}
    assert states == {
        marked: ("released", True),
        waiting: ("awaiting_marking", False),
        held: ("held_for_review", False),
    }
    notes = sorted(
        (note["kind"], note["attempt_id"], note["item_number"]) for note in body["review_notes"]
    )
    assert notes == sorted(
        [
            ("mark_differs", marked, 1),
            ("mark_differs", marked, 2),
            ("no_key", marked, 6),
            ("awaiting", waiting, None),
            ("unreleased", waiting, None),
            ("unreleased", held, None),
        ]
    )
    no_key = next(note for note in body["review_notes"] if note["kind"] == "no_key")
    assert no_key["text"] == "Question 6 has no answer key; its mark was given by a person."

    arabic = report(h, emp(h), language="ar")
    texts = {note["kind"]: note["text"] for note in arabic["review_notes"]}
    assert texts["mark_differs"].startswith("السؤال ")
    assert arabic["footer"]["disclaimer"] == AR_DISCLAIMER

    # Only released attempts can be selected: asking for the held one selects nothing.
    nothing = report(h, emp(h), attempt_ids=[held, waiting])
    assert nothing["tiles"] == [] and nothing["sheets"] == []
    assert summarise(h, emp(h), [held, waiting], status=409)["error"]["code"] == (
        "REPORT_NOTHING_RELEASED"
    )
    assert ai.calls == []


# ---- the AI summary ------------------------------------------------------------------------


def test_payload_carries_no_personal_details_ids_or_keys(cand, ai):
    h = cand
    candidate, password = setup(h, exams=[h.paper_a])
    call = Recorder(h)
    token = data(
        call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )["session_token"]
    listed = data(call("GET", "/exams", token))
    candidate_take(call, token, listed["exams"][0]["request_id"], answers=WEAK)
    attempt_id = candidate_detail(h, candidate["id"])["exams"][0]["attempt_id"]
    with h.factory() as db:
        person = db.get(Employee, UUID(candidate["id"]))
        code, email = person.employee_code, person.email

    body = summarise(h, candidate["id"], [attempt_id])
    assert body["person"]["kind"] == "candidate"
    assert body["person"]["role"] == "Python developer"
    assert len(ai.calls) == 1
    call_args = ai.calls[0]
    assert call_args["model"] == "report-model"
    assert call_args["schema_name"] == "assessment_report"
    assert call_args["schema"] == report_ai.REPLY_SCHEMA
    user = call_args["user"]
    payload = json.loads(user)
    for secret in (
        email,
        code,
        "+20 100 000 0000",
        "100 000 0000",
        candidate["name"],
        candidate["id"],
        attempt_id,
        str(h.paper_a),
        str(h.company_id),
    ):
        assert secret not in user, secret
    assert NUMERIC_KEY not in user
    for forbidden in ("correct_answer", "answer_text", "stimulus_asset_id", "item_id", '"id"'):
        assert forbidden not in user
    questions = payload["tests"][0]["questions"]
    assert [row["outcome"] for row in questions] == [
        "correct",
        "wrong",
        "correct",
        "wrong",
        "correct",
    ]
    assert payload["tests"][0]["score_total"] == 6.0
    assert payload["tests"][0]["pass_mark"] == 8.0


def test_invented_number_is_rejected_and_retried_once(exam, ai):
    h = exam
    attempt = taken(h)
    ai.replies = [{**VALID, "overview": "Scored 73 overall, a weak result."}, VALID]
    body = summarise(h, emp(h), [attempt])
    assert len(ai.calls) == 2
    assert body["summary"]["text"] == VALID
    assert body["summary"]["stale"] is False
    assert body["summary"]["generated_by"] == "Fixture hr"
    assert body["summary"]["attempt_ids"] == [attempt]


def test_retry_tells_the_ai_why_its_reply_was_refused(exam, ai):
    h = exam
    attempt = taken(h)
    ai.replies = [{**VALID, "overview": "Scored 73 overall, a weak result."}, VALID]
    summarise(h, emp(h), [attempt])
    assert "refused" not in ai.calls[0]["user"]
    assert "Your previous reply was refused: overview states a number" in ai.calls[1]["user"]
    assert "73" not in ai.calls[1]["user"]  # the reason never echoes the reply


def _sentence(words: int, end: str = ".") -> str:
    """``words`` words of plain text ending in ``end``."""
    return " ".join(["steady"] * (words - 1) + ["work" + end])


def test_text_up_to_one_and_a_half_times_the_limit_is_kept_whole(exam, ai):
    h = exam
    attempt = taken(h)
    long = {
        **VALID,
        "overview": "  " + _sentence(105).replace(" ", "  ", 3) + " ",  # 1.5 x 70
        "strengths": [_sentence(37), "Two.", "Three."],  # 37 = int(1.5 x 25)
        "needs_checking": [_sentence(30, "")],  # no closing stop: kept as written
        "next_step": _sentence(60),  # 1.5 x 40
    }
    ai.replies = [long]
    text = summarise(h, emp(h), [attempt])["summary"]["text"]
    assert len(ai.calls) == 1
    assert text["overview"] == _sentence(105)  # only the whitespace is normalised
    assert text["strengths"] == [_sentence(37), "Two.", "Three."]
    assert text["needs_checking"] == [_sentence(30, "")]
    assert text["next_step"] == _sentence(60)
    for value in (text["overview"], text["next_step"], *text["strengths"], *text["needs_checking"]):
        assert "\u2026" not in value


def test_text_past_one_and_a_half_times_the_limit_is_refused_and_retried(exam, ai):
    h = exam
    attempt = taken(h)
    ai.replies = [{**VALID, "overview": _sentence(111, " secretword.")}, VALID]  # 1.6 x 70
    body = summarise(h, emp(h), [attempt])
    assert len(ai.calls) == 2
    assert body["summary"]["text"] == VALID
    retry = ai.calls[1]["user"]
    assert "Your previous reply was refused: overview is longer than 70 words." in retry
    assert "secretword" not in retry  # the reason never echoes the reply


def test_four_points_are_refused_then_retried(exam, ai):
    h = exam
    attempt = taken(h)
    ai.replies = [{**VALID, "strengths": ["One.", "Two.", "Three.", "Four."]}, VALID]
    body = summarise(h, emp(h), [attempt])
    assert len(ai.calls) == 2
    assert body["summary"]["text"] == VALID
    retry = ai.calls[1]["user"]
    assert "Your previous reply was refused: strengths has more than 3 points." in retry
    assert "Four." not in retry


def test_two_bad_replies_give_502_and_keep_the_old_summary(exam, ai):
    h = exam
    attempt = taken(h)
    first = summarise(h, emp(h), [attempt])["summary"]
    ai.replies = [
        {**VALID, "next_step": "Retest in ٤٥ days."},  # Arabic-Indic 45: not in the data
        assessment_openai.OpenAIUnavailable("timeout"),
    ]
    failed = summarise(h, emp(h), [attempt], status=502)
    assert failed["error"]["code"] == "REPORT_AI_FAILED"
    assert len(ai.calls) == 3
    after = report(h, emp(h))["summary"]
    assert after["id"] == first["id"] and after["text"] == VALID and after["history"] == []
    rows = summary_rows(h, emp(h))
    assert len(rows) == 1 and rows[0].superseded_at is None
    assert len(audits(h, "assessment_report_summary_generated")) == 1


def test_forbidden_words_are_rejected(exam, ai):
    h = exam
    attempt = taken(h)
    ai.replies = [
        {**VALID, "next_step": "We would not hire on this result."},
        {**VALID, "overview": "تظهر النتائج شخصية هادئة."},
    ]
    assert summarise(h, emp(h), [attempt], status=502)["error"]["code"] == "REPORT_AI_FAILED"
    assert summary_rows(h, emp(h)) == []


def test_regenerate_supersedes_and_keeps_history(exam, ai):
    h = exam
    attempt = taken(h)
    first = summarise(h, emp(h), [attempt])["summary"]
    second = summarise(h, emp(h), [attempt])["summary"]
    assert second["id"] != first["id"]
    assert [row["id"] for row in second["history"]] == [first["id"]]
    rows = summary_rows(h, emp(h))
    assert len(rows) == 2
    assert rows[0].superseded_at is not None and rows[1].superseded_at is None
    # The stored text is sealed, never plain.
    assert VALID["overview"] not in rows[1].encrypted_result
    logged = audits(h, "assessment_report_summary_generated")
    assert len(logged) == 2
    for row in logged:
        assert set(row.details) == {"attempt_ids", "language", "model"}
        assert row.details["attempt_ids"] == [attempt] and row.details["model"] == "report-model"
        assert VALID["overview"] not in json.dumps(row.details)


def test_stale_after_a_mark_change_or_other_attempts(exam, ai):
    h = exam
    weak = taken(h, answers=WEAK)
    good = taken(h, answers=GOOD)
    summarise(h, emp(h), [weak])
    assert report(h, emp(h), attempt_ids=[weak])["summary"]["stale"] is False
    # Different attempts selected (here: all released).
    assert report(h, emp(h))["summary"]["stale"] is True
    assert report(h, emp(h), attempt_ids=[good])["summary"]["stale"] is True
    # Another language.
    assert report(h, emp(h), attempt_ids=[weak], language="ar")["summary"]["stale"] is True
    # The saved result changes (a re-mark raises the revision and the total).
    with h.factory() as db:
        row = db.get(HciAssignment, UUID(weak))
        row.score_total, row.revision = Decimal("7.0"), row.revision + 1
        db.commit()
    assert report(h, emp(h), attempt_ids=[weak])["summary"]["stale"] is True


def test_arabic_summary_is_stored_with_the_arabic_footer(exam, ai):
    h = exam
    attempt = taken(h)
    ai.replies = [VALID_AR]
    body = summarise(h, emp(h), [attempt], language="ar")
    assert body["language"] == "ar"
    assert body["summary"]["language"] == "ar" and body["summary"]["text"] == VALID_AR
    assert body["summary"]["stale"] is False
    assert body["footer"]["disclaimer"] == AR_DISCLAIMER
    assert "Arabic" in ai.calls[0]["system"]
    assert summary_rows(h, emp(h))[0].language == "ar"


def test_not_configured_gives_503(exam, ai, monkeypatch):
    from app.core.config import settings

    h = exam
    attempt = taken(h)
    monkeypatch.setattr(settings, "openai_report_model", "")
    assert report(h, emp(h))["ai"] == {"configured": False}
    failed = summarise(h, emp(h), [attempt], status=503)
    assert failed["error"]["code"] == "REPORT_AI_NOT_CONFIGURED"
    # The plan model is the fallback.
    monkeypatch.setattr(settings, "openai_plan_model", "plan-model")
    assert summarise(h, emp(h), [attempt])["summary"]["model"] == "plan-model"
    assert ai.calls[-1]["model"] == "plan-model"


# ---- pure rules ----------------------------------------------------------------------------


PAYLOAD = {"tests": [{"score_total": 6.0, "pass_mark": 8.0, "questions": [{"number": 12}]}]}


def test_validate_reply_digits_words_and_limits():
    ok = report_ai.validate_reply(VALID, PAYLOAD)
    assert ok == VALID
    # Numbers present in the data pass, in any digit system.
    assert report_ai.validate_reply({**VALID, "overview": "Question 12 scored 6."}, PAYLOAD)
    assert report_ai.validate_reply({**VALID, "overview": "السؤال ١٢ والسؤال ۸."}, PAYLOAD)
    bad = [
        {**VALID, "overview": "About 75 percent."},
        {**VALID, "overview": "نحو ٧٥ بالمئة."},
        {**VALID, "overview": "Nearly ۹ out of ten."},
        {**VALID, "next_step": "Do not hire yet."},
        {**VALID, "next_step": "Hiring is not advised."},
        {**VALID, "next_step": "Reject the application."},
        {**VALID, "next_step": "Check the IQ first."},
        {**VALID, "next_step": "A psychological review would help."},
        {**VALID, "next_step": "Good personality fit."},
        {**VALID, "next_step": "لا ننصح بالتوظيف."},
        {**VALID, "next_step": "نقترح تعيينه."},
        {**VALID, "next_step": "يُنصح برفض الطلب."},
        {**VALID, "next_step": "حالته النفسية جيدة."},
        {**VALID, "overview": ""},
        {key: value for key, value in VALID.items() if key != "next_step"},
        {**VALID, "extra": "x"},
        {**VALID, "strengths": "not a list"},
        "not an object",
    ]
    for reply in bad:
        with pytest.raises(ValueError):
            report_ai.validate_reply(reply, PAYLOAD)
    # Up to 1.5x a limit is kept whole; past it, or a fourth point, is refused.
    whole = {
        **VALID,
        "overview": " ".join(["word"] * 105),
        "strengths": [" ".join(["word"] * 37), "b", "c"],
        "needs_checking": ["An unfinished point with no stop"],
        "next_step": " ".join(["word"] * 60),
    }
    assert report_ai.validate_reply(whole, PAYLOAD) == whole
    refused = [
        ({**VALID, "overview": " ".join(["word"] * 106)}, "overview is longer than 70 words"),
        ({**VALID, "strengths": [" ".join(["word"] * 38)]}, "strengths is longer than 25 words"),
        (
            {**VALID, "needs_checking": [" ".join(["word"] * 38)]},
            "needs_checking is longer than 25 words",
        ),
        ({**VALID, "next_step": " ".join(["word"] * 61)}, "next_step is longer than 40 words"),
        ({**VALID, "strengths": ["a", "b", "c", "d"]}, "strengths has more than 3 points"),
        (
            {**VALID, "needs_checking": ["a", "b", "c", "d"]},
            "needs_checking has more than 3 points",
        ),
    ]
    for reply, reason in refused:
        with pytest.raises(ValueError) as caught:
            report_ai.validate_reply(reply, PAYLOAD)
        assert str(caught.value) == reason
    assert "Write complete sentences; stay within the word limits." in report_ai.system_prompt("en")
    assert "at most 70 words" in report_ai.system_prompt("ar")


def test_build_payload_drops_ids_keys_and_pictures():
    sheet = {
        "attempt_id": "a-1",
        "person": {"id": "p-1", "name": "N", "code": "C-9"},
        "exam": {"instrument_id": "i-1", "code": "X1", "title": "T", "level": 2},
        "language": "en",
        "pass_mark": 8.0,
        "score_total": 6.0,
        "passed": False,
        "sections": [{"name": "S", "score": 6.0}],
        "feedback": "Well done",
        "items": [
            {
                "number": 1,
                "item_id": "Q1",
                "kind": "single_choice",
                "section": "S",
                "prompt": "P",
                "stimulus_asset_id": "img-1",
                "answer": "A",
                "answer_text": "Opt",
                "outcome": "wrong",
                "correct_answer": "B",
                "correct_answer_text": "OptB",
                "feedback": "",
            },
            {
                "number": 2,
                "item_id": "W1",
                "kind": "free_text",
                "prompt": "W",
                "outcome": "marked",
                "mark": 3.0,
                "mark_min": 0,
                "mark_max": 4,
                "feedback": "Clear",
            },
        ],
    }
    payload = report_ai.build_payload([sheet], "en")
    text = json.dumps(payload)
    for leaked in ("a-1", "p-1", "C-9", "i-1", "X1", "img-1", "Opt", '"N"', "Q1", "W1"):
        assert leaked not in text, leaked
    assert payload["tests"][0]["questions"] == [
        {"number": 1, "section": "S", "question": "P", "outcome": "wrong"},
        {
            "number": 2,
            "section": "",
            "question": "W",
            "outcome": "marked",
            "mark": 3.0,
            "mark_range": [0.0, 4.0],
            "feedback": "Clear",
        },
    ]


# ---- spec 019: the stored summary alone (Results side panel) -------------------------


def stored(h, employee_id, actor="hr", status=200):
    response = h.api("GET", f"/assessments/people/{employee_id}/summary", actor)
    assert response.status_code == status, response.text
    return response.json()["data"]["summary"] if status == 200 else response.json()["error"]["code"]


def test_stored_summary_reads_without_generating_and_flags_stale(exam, ai):
    h = exam
    weak = taken(h, answers=WEAK)
    # Nothing stored yet: null, and the AI is never asked.
    assert stored(h, emp(h)) is None
    assert ai.calls == []
    summarise(h, emp(h), [weak])
    calls = len(ai.calls)
    body = stored(h, emp(h))
    assert len(ai.calls) == calls
    assert body["text"] == VALID
    assert body["language"] == "en" and body["generated_at"]
    assert body["attempt_ids"] == [weak]
    # Same text and staleness as the full report with its default selection.
    full = report(h, emp(h))["summary"]
    assert body["stale"] is full["stale"] is False
    assert (body["id"], body["generated_by"]) == (full["id"], full["generated_by"])
    # Another released attempt: the default selection differs, so it is stale.
    taken(h, answers=GOOD)
    assert stored(h, emp(h))["stale"] is True
    assert len(summary_rows(h, emp(h))) == 1
    # Audited like the report view, once per read.
    assert len(audits(h, "assessment_report_summary_viewed")) == 3


def test_stored_summary_access(cand, ai):
    h = cand
    attempt = taken(h)
    summarise(h, emp(h), [attempt])
    # HR only, as the report: the person's own team leader is refused.
    assert stored(h, emp(h), "lead", 403) == "ASSESSMENTS_HR_REQUIRED"
    assert stored(h, emp(h), "empty", 403) in {"ASSESSMENTS_HR_REQUIRED", "ASSESSMENTS_FORBIDDEN"}
    assert stored(h, uuid4(), status=404) == "ASSESSMENTS_NOT_FOUND"
    # Another company's admin never finds the person.
    assert stored(h, emp(h), "foreign", 404) == "ASSESSMENTS_NOT_FOUND"
    path = f"/api/v1/assessments/people/{emp(h)}/summary"
    assert h.client.get(path, headers=employee_headers(h, "visible")).status_code in (401, 403)
    # A candidate past retention is not found.
    candidate, _ = setup(h, exams=[h.paper_a])
    with h.factory() as db:
        row = db.scalar(
            select(AssessmentCandidate).where(
                AssessmentCandidate.employee_id == UUID(candidate["id"])
            )
        )
        row.delete_after = core.now() - timedelta(minutes=1)
        db.commit()
    assert stored(h, candidate["id"], status=404) == "ASSESSMENTS_NOT_FOUND"
    assert ai.calls[1:] == []
