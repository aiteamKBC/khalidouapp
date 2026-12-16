# ruff: noqa: F811  (pytest fixtures imported from the exam and station tests)
"""Spec 020 part 3: corrections to a released result and re-mark from current keys.

Synthetic people and papers only. Expected values are worked out by hand from
the release formula (contracts 013/020), not read back from the code:

- The synthetic exam has Q1-Q4 (choices, keys A B C D), Q5 (numeric, 0.75)
  and the written W1 marked 0-4 (mixed marking). GOOD answers Q3 wrong, so a
  W1 mark of 3 releases (4 + 3/4) / 6 x 10 = 7.92 -> 7.9, not yet (pass 8.0).
- Correct W1 to 1: (4 + 1/4) / 6 x 10 = 7.08 -> 7.1; Writing 1/4 -> 2.5.
- Then Q3 to 1 (a keyed override): (5 + 1/4) / 6 x 10 = 8.75 -> 8.8, passed;
  "All questions" (Q1-Q5) 5/5 -> 10.0.
"""

import json
from types import SimpleNamespace
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.core.hci_private import unseal
from app.core.security import create_jwt_token
from app.domain.assessments import remark as remark_rules
from app.models import AdminUser
from app.models.assessments import AssessmentMarkCorrection
from app.models.hci_delivery import HciAssignment
from app.models.audit_log import AuditLog
from app.services import assessment_overview, assessment_report
from test_assessment_exam import KEYS, exam, paper  # noqa: F401
from test_assessment_station import GOOD, approved_code, error, my_results, take
from test_hci_foundation import data, hci_api  # noqa: F401

from datetime import timedelta

REASON = "SECRET-REASON-7781 marked against the wrong rubric"


def released_attempt(h, code="PY-C", w1="My design answer", w1_mark=3):
    one = paper(h, code, level=1, free_text=True, marker_mode="mixed")
    _, exam_code = approved_code(h, "visible", one)
    attempt_id, _ = take(h, "visible", exam_code, {**GOOD, "W1": w1})
    queue = data(h.api("GET", "/assessments/marking"))
    entry = next(e for e in queue if e["attempt_id"] == attempt_id)
    released = data(
        h.api(
            "POST",
            f"/assessments/attempts/{attempt_id}/marks",
            json={
                "expected_revision": entry["revision"],
                "marks": [{"item_id": "W1", "mark": w1_mark}],
            },
        )
    )
    assert released["state"] == "released"
    return one, attempt_id


def general_admin_headers(h):
    """A general admin with company scope who is not the Super Admin."""
    with h.factory() as db:
        admin = AdminUser(
            company_id=h.company_id,
            name="Fixture general",
            email="general@example.invalid",
            password_hash="unused",
            role="general_admin",
            data_scope="company",
            is_super_admin=False,
            permission_mode="role",
        )
        db.add(admin)
        db.commit()
        token = create_jwt_token(
            subject=admin.id,
            company_id=admin.company_id,
            token_type="access",
            expires_delta=timedelta(minutes=30),
            extra_claims={"role": admin.role},
        )
    return {"Authorization": f"Bearer {token}"}


def correction_view(h, attempt_id, actor="hr"):
    return data(h.api("GET", f"/assessments/attempts/{attempt_id}/correction", actor))


def post_correction(h, attempt_id, revision, marks, actor="hr", **extra):
    return h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/corrections",
        actor,
        json={"expected_revision": revision, "reason": REASON, "marks": marks, **extra},
    )


def sealed_result(h, attempt_id):
    with h.factory() as db:
        attempt = db.scalar(
            select(HciAssignment)
            .options(undefer(HciAssignment.encrypted_result))
            .where(HciAssignment.id == UUID(attempt_id))
        )
        return attempt, unseal(attempt.encrypted_result, h.company_id, attempt.id, "result")


def publish_version(h, instrument_id, items, keys, dimensions, label):
    """Publish another version of a synthetic paper through the HCI content API."""
    version = data(
        h.request(
            "POST",
            f"/content/instruments/{instrument_id}/versions",
            json={
                "label": label,
                "source": {
                    "document_name": "Synthetic exam",
                    "source_version": label,
                    "sha256": "d" * 64,
                    "scientific_references": ["Synthetic"],
                    "instructions": "Answer every question.",
                },
                "items": items,
            },
        ),
        201,
    )
    current = data(
        h.request(
            "PUT",
            f"/content/versions/{version['id']}/assessor?expected_revision=1",
            json={
                "scoring_methodology": "Synthetic method",
                "answer_keys": [{"item_id": k, "answer": v} for k, v in keys.items()],
            },
        )
    )
    current = data(
        h.request(
            "PUT",
            f"/versions/{version['id']}/scoring",
            json={
                "expected_revision": current["revision"],
                "source_reference": "Synthetic scoring",
                "keys": keys,
                "dimensions": dimensions,
            },
        )
    )
    current = data(
        h.request(
            "POST",
            f"/content/versions/{version['id']}/actions/submit",
            json={"expected_revision": current["revision"]},
        )
    )
    data(
        h.request(
            "POST",
            f"/content/versions/{version['id']}/publish",
            json={
                "expected_revision": current["revision"],
                "source_fidelity_confirmed": True,
                "rights_confirmed": True,
                "approval_reference": "Synthetic approval",
            },
        )
    )
    return version["id"]


def v2_items(w1_kind="single_choice"):
    """Q1-Q5 as before; W1 is a choice question now (key B)."""
    items = [
        {
            "original_id": f"Q{i}",
            "prompt": f"Synthetic question {i}",
            "kind": "single_choice",
            "choices": [{"id": c, "text": f"Option {c}"} for c in "ABCD"],
        }
        for i in range(1, 5)
    ]
    items.append({"original_id": "Q5", "prompt": "Type three quarters", "kind": "numeric_entry"})
    if w1_kind == "single_choice":
        items.append(
            {
                "original_id": "W1",
                "prompt": "Pick your design",
                "kind": "single_choice",
                "choices": [{"id": c, "text": f"Design {c}"} for c in "ABCD"],
            }
        )
    dimensions = [
        {
            "name": "All questions",
            "item_ids": [f"Q{i}" for i in range(1, 6)] + ["W1"],
            "method": "objective",
        }
    ]
    return items, dimensions


# ---- pure rules -------------------------------------------------------------------


CHOICE = {
    "original_id": "W1",
    "kind": "single_choice",
    "choices": [{"id": c, "text": f"Design {c}"} for c in "ABCD"],
}


@pytest.mark.parametrize(
    ("answer", "verdict"),
    [
        ("B", True),  # the key's option letter
        ("b", True),  # lower case
        ("   b  ", True),  # extra spaces
        ("design b", True),  # exactly one option's text, case folded
        ("A", False),  # another valid option: cleanly wrong, not a person's call
        ("  d ", False),
        ("Design C", False),
        ("Z", None),  # a letter with no option
        ("a b", None),  # several letters
        ("I think B because", None),  # prose
        ("", None),
        (None, None),
    ],
)
def test_typed_answer_names_one_option_after_trim_and_case_fold(answer, verdict):
    assert remark_rules.typed_answer_verdict(CHOICE, answer, "B") is verdict
    assert remark_rules.typed_answer_matches(CHOICE, answer, "B") is (verdict is True)


def test_two_options_with_the_same_text_name_neither():
    twins = {**CHOICE, "choices": [{"id": "A", "text": "Same"}, {"id": "B", "text": "same"}]}
    assert remark_rules.typed_option(twins, "same") is None
    assert remark_rules.typed_option(twins, "b") == "B"


def test_remark_item_statuses():
    from decimal import Decimal

    zero, one, four = Decimal(0), Decimal(1), Decimal(4)
    common = {"low": zero, "high": four, "latest_key": "B"}
    # Written then, a choice now: a match earns the full mark of its range.
    assert remark_rules.remark_item(
        then_kind="free_text",
        person_marked=True,
        before=one,
        answer=" b ",
        latest_item=CHOICE,
        **common,
    ) == ("changed", four)
    # A different valid letter is wrong: the lowest mark, not needs_person.
    assert remark_rules.remark_item(
        then_kind="free_text",
        person_marked=True,
        before=one,
        answer=" A ",
        latest_item=CHOICE,
        **common,
    ) == ("changed", zero)
    assert remark_rules.remark_item(
        then_kind="free_text",
        person_marked=True,
        before=one,
        answer="maybe b",
        latest_item=CHOICE,
        **common,
    ) == ("needs_person", one)
    # Written now: never re-marked.
    assert remark_rules.remark_item(
        then_kind="free_text",
        person_marked=True,
        before=one,
        answer="b",
        latest_item={"original_id": "W1", "kind": "free_text"},
        **common,
    ) == ("written_unchanged", one)
    assert remark_rules.remark_item(
        then_kind="single_choice",
        person_marked=False,
        before=zero,
        answer="A",
        latest_item=None,
        low=zero,
        high=one,
        latest_key="A",
    ) == ("not_in_latest", zero)
    # A keyed choice is marked from the new key: right now.
    assert remark_rules.remark_item(
        then_kind="single_choice",
        person_marked=False,
        before=zero,
        answer="A",
        latest_item={**CHOICE, "original_id": "Q3"},
        low=zero,
        high=one,
        latest_key="A",
        then_item={**CHOICE, "original_id": "Q3"},
    ) == ("changed", one)
    numeric = {"original_id": "Q5", "kind": "numeric_entry"}
    assert remark_rules.typed_answer_matches(numeric, " 3/4 ", "0.75") is True
    assert remark_rules.typed_answer_verdict(numeric, "0.5", "0.75") is False
    assert remark_rules.typed_answer_verdict(numeric, "three quarters", "0.75") is None


def _options(*texts):
    return {
        "original_id": "Q1",
        "kind": "single_choice",
        "choices": [{"id": "ABCDEFGH"[i], "text": t} for i, t in enumerate(texts)],
    }


FROZEN = _options("Red", "Green", "Blue", "Black")


@pytest.mark.parametrize(
    ("latest", "answer", "key", "expected"),
    [
        # Unchanged options: letters compared directly.
        (FROZEN, "B", "B", ("same", 1)),
        (FROZEN, "A", "B", ("changed", 0)),
        # Reordered: "Green" was B, is D now and is the key -> still right.
        (_options("Red", "Blue", "Black", "Green"), "B", "D", ("same", 1)),
        # Reordered: the saved B is "Green", the key D is "Black" now -> wrong.
        (_options("Red", "Blue", "Green", "Black"), "B", "D", ("changed", 0)),
        # Case and spaces in option texts do not matter.
        (_options(" black", "RED ", "green", "Blue"), "B", "C", ("same", 1)),
        # An option was removed or added, or a text changed: a person decides.
        (_options("Red", "Green", "Blue"), "B", "B", ("needs_person", 1)),
        (_options("Red", "Green", "Blue", "Black", "White"), "B", "B", ("needs_person", 1)),
        (_options("Red", "Lime", "Blue", "Black"), "B", "B", ("needs_person", 1)),
        # The saved letter is not one of the frozen options.
        (_options("Black", "Green", "Blue", "Red"), "Z", "B", ("needs_person", 1)),
        # Nothing answered stays wrong whatever the options did.
        (_options("Black", "Green", "Blue", "Red"), None, "B", ("changed", 0)),
    ],
)
def test_choice_answer_follows_its_frozen_option_to_the_latest_version(
    latest, answer, key, expected
):
    from decimal import Decimal

    status, after = remark_rules.remark_item(
        then_kind="single_choice",
        person_marked=False,
        before=Decimal(1),
        low=Decimal(0),
        high=Decimal(1),
        answer=answer,
        latest_item=latest,
        latest_key=key,
        then_item=FROZEN,
    )
    assert (status, after) == (expected[0], Decimal(expected[1]))


def test_letter_only_options_remark_only_when_unchanged():
    from decimal import Decimal

    letters = _options("", "", "", "")
    common = {
        "then_kind": "single_choice",
        "person_marked": False,
        "before": Decimal(0),
        "low": Decimal(0),
        "high": Decimal(1),
        "answer": "C",
        "then_item": letters,
    }
    # Unchanged letter-only question: re-marked from the new key.
    assert remark_rules.remark_item(**common, latest_item=letters, latest_key="C") == (
        "changed",
        Decimal(1),
    )
    # Letter-only options cannot be carried once the options change.
    changed = _options("", "", "", "", "")
    assert remark_rules.remark_item(**common, latest_item=changed, latest_key="C") == (
        "needs_person",
        Decimal(0),
    )


# ---- permissions -------------------------------------------------------------------


def test_only_hr_and_general_admin_reach_corrections(exam):
    h = exam
    _, attempt_id = released_attempt(h)
    base = f"/assessments/attempts/{attempt_id}"
    general = general_admin_headers(h)
    for actor in ("hr", "owner"):
        assert h.api("GET", f"{base}/correction", actor).status_code == 200
    assert h.api("GET", f"{base}/correction", headers=general).status_code == 200
    for actor in ("lead", "empty"):
        for method, path in (
            ("GET", "/correction"),
            ("GET", "/corrections"),
            ("POST", "/remark/preview"),
        ):
            assert error(h.api(method, base + path, actor)) == (403, "ASSESSMENTS_HR_REQUIRED")
        refused = post_correction(h, attempt_id, 1, [{"item_id": "W1", "mark": 1}], actor)
        assert error(refused) == (403, "ASSESSMENTS_HR_REQUIRED")
        remark = h.api(
            "POST",
            f"{base}/remark",
            actor,
            json={"expected_revision": 1, "reason": REASON, "preview_hash": "0" * 64},
        )
        assert error(remark) == (403, "ASSESSMENTS_HR_REQUIRED")
    # An employee has no admin identity at all: the admin routes refuse the token.
    assert h.api("GET", f"{base}/correction", "visible").status_code in (401, 403)
    # Another company's admin is HR there, but the attempt is not his company's.
    assert h.api("GET", f"{base}/correction", "foreign").status_code == 404
    # The answer sheet tells HR it can be corrected, never a leader.
    hr_sheet = data(h.api("GET", f"{base}/answers"))
    lead_sheet = data(h.api("GET", f"{base}/answers", "lead"))
    assert (hr_sheet["can_correct"], hr_sheet["corrected_at"]) == (True, None)
    assert (lead_sheet["can_correct"], lead_sheet["corrected_at"]) == (False, None)


def test_a_result_not_released_cannot_be_corrected(exam):
    h = exam
    one = paper(h, "PY-NR", level=1, free_text=True, marker_mode="mixed")
    _, exam_code = approved_code(h, "visible", one)
    attempt_id, _ = take(h, "visible", exam_code, {**GOOD, "W1": "Waiting"})
    path = f"/assessments/attempts/{attempt_id}/correction"
    assert error(h.api("GET", path)) == (409, "ASSESSMENT_NOT_RELEASED")
    assert data(h.api("GET", f"/assessments/attempts/{attempt_id}/answers"))["can_correct"] is False


# ---- correction ----------------------------------------------------------------------


def test_correction_recalculates_with_the_release_formula_and_keeps_history(exam):
    h = exam
    _, attempt_id = released_attempt(h)
    view = correction_view(h, attempt_id)
    assert view["score_total"] == 7.9 and view["corrected_at"] is None
    items = {row["item_id"]: row for row in view["items"]}
    assert [row["number"] for row in view["items"]] == [1, 2, 3, 4, 5, 6]
    assert items["W1"] == {
        "item_id": "W1",
        "number": 6,
        "kind": "free_text",
        "min_mark": 0.0,
        "max_mark": 4.0,
        "mark_step": 1.0,
        "mark": 3.0,
        "feedback": "",
        "keyed": False,
    }
    assert (items["Q3"]["keyed"], items["Q3"]["mark"], items["Q3"]["max_mark"]) == (True, 0.0, 1.0)
    assert items["Q1"]["mark"] == 1.0

    # Out of range and unknown questions are refused; nothing changes.
    assert error(post_correction(h, attempt_id, view["revision"], [{"item_id": "W1", "mark": 5}]))[
        1
    ] == ("ASSESSMENT_MARK_OUT_OF_RANGE")
    assert error(
        post_correction(h, attempt_id, view["revision"], [{"item_id": "Q1", "mark": 1.5}])
    ) == (422, "ASSESSMENT_MARK_OUT_OF_RANGE")
    # Off the marking step (W1 moves in whole marks) or a keyed half mark: refused.
    assert error(
        post_correction(h, attempt_id, view["revision"], [{"item_id": "W1", "mark": 2.5}])
    ) == (422, "ASSESSMENT_MARK_OFF_STEP")
    assert error(
        post_correction(h, attempt_id, view["revision"], [{"item_id": "Q3", "mark": 0.5}])
    ) == (422, "ASSESSMENT_MARK_OFF_STEP")
    assert items["Q3"]["mark_step"] == 1.0
    assert error(
        post_correction(h, attempt_id, view["revision"], [{"item_id": "Z9", "mark": 1}])
    ) == (422, "ASSESSMENT_MARK_UNKNOWN_ITEM")
    assert error(
        post_correction(h, attempt_id, view["revision"], [{"item_id": "W1", "mark": 3}])
    ) == (422, "ASSESSMENT_CORRECTION_EMPTY")
    short = h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/corrections",
        json={"expected_revision": view["revision"], "reason": "no", "marks": []},
    )
    assert short.status_code in (400, 422)

    # W1 3 -> 1: (4 + 0.25) / 6 x 10 = 7.08 -> 7.1, not yet; Writing 2.5.
    first = data(
        post_correction(
            h,
            attempt_id,
            view["revision"],
            [{"item_id": "W1", "mark": 1, "feedback": "Only one trade-off."}],
        )
    )
    assert (first["score_total"], first["passed"]) == (7.1, False)
    assert first["revision"] == view["revision"] + 1 and first["corrected_at"]
    mine = my_results(h)["results"][0]
    assert mine["score_total"] == 7.1
    assert {row["name"]: row["score"] for row in mine["sections"]}["Writing"] == 2.5

    # Stale revision: 409, nothing written.
    stale = post_correction(h, attempt_id, view["revision"], [{"item_id": "W1", "mark": 2}])
    assert error(stale) == (409, "HCI_REVISION_CONFLICT")

    # A keyed question corrected to right: (5 + 0.25) / 6 x 10 = 8.75 -> 8.8, passed.
    second = data(
        post_correction(
            h,
            attempt_id,
            first["revision"],
            [{"item_id": "Q3", "mark": 1}],
            feedback="Corrected after review.",
        )
    )
    assert (second["score_total"], second["passed"]) == (8.8, True)
    assert {row["item_id"]: row["mark"] for row in second["items"]}["Q3"] == 1.0
    attempt, result = sealed_result(h, attempt_id)
    assert result["key_overrides"] == {"Q3": "1.00"}
    assert result["marks"]["W1"] == "1.00"
    assert result["item_feedback"]["W1"] == "Only one trade-off."
    assert float(attempt.score_total) == 8.8 and attempt.passed is True
    assert attempt.result_corrected_at is not None
    mine = my_results(h)["results"][0]
    assert (mine["score_total"], mine["passed"], mine["feedback"]) == (
        8.8,
        True,
        "Corrected after review.",
    )
    assert {row["name"]: row["score"] for row in mine["sections"]}["All questions"] == 10.0
    # The answer sheet shows the corrected keyed mark to HR.
    sheet = data(h.api("GET", f"/assessments/attempts/{attempt_id}/answers"))
    q3 = next(item for item in sheet["items"] if item["item_id"] == "Q3")
    assert (q3["outcome"], q3["mark"]) == ("correct", 1.0)
    assert sheet["corrected_at"] and sheet["score_total"] == 8.8

    # History: newest first, one row per changed question, sealed reason.
    rows = data(h.api("GET", f"/assessments/attempts/{attempt_id}/corrections"))
    assert [(r["kind"], r["item_id"], r["number"]) for r in rows] == [
        ("correction", "Q3", 3),
        ("correction", "W1", 6),
    ]
    assert (rows[0]["old_mark"], rows[0]["new_mark"]) == (0.0, 1.0)
    assert (rows[0]["old_total"], rows[0]["new_total"]) == (7.1, 8.8)
    assert (rows[1]["old_mark"], rows[1]["new_mark"]) == (3.0, 1.0)
    assert (rows[1]["old_total"], rows[1]["new_total"]) == (7.9, 7.1)
    assert rows[0]["batch_id"] != rows[1]["batch_id"]
    assert rows[0]["reason"] == REASON and rows[0]["by"]["name"] == "Fixture hr"
    with h.factory() as db:
        stored = db.scalars(select(AssessmentMarkCorrection)).all()
        assert len(stored) == 2 and all(REASON not in row.encrypted_reason for row in stored)
        audits = db.scalars(
            select(AuditLog).where(AuditLog.action == "assessments.result.corrected")
        ).all()
        assert len(audits) == 2
        # Ids and counts only: no reason, no marks.
        assert all(REASON not in json.dumps(row.details) for row in audits)
        assert all(
            "mark" not in key or key == "marks_changed" for row in audits for key in row.details
        )


def test_person_views_never_include_history_or_correct_answers(exam):
    h = exam
    _, attempt_id = released_attempt(h)
    view = correction_view(h, attempt_id)
    data(post_correction(h, attempt_id, view["revision"], [{"item_id": "Q3", "mark": 1}]))
    for payload in (
        my_results(h),
        data(h.api("GET", "/employee-portal/assessments/catalogue", "visible")),
    ):
        text = json.dumps(payload)
        assert REASON not in text
        for field in ("key_overrides", "remark_keys", "corrected_at", "correct_answer", "history"):
            assert field not in text
    # The leader's sheet: no correction date, no history, no correct answers.
    lead = data(h.api("GET", f"/assessments/attempts/{attempt_id}/answers", "lead"))
    assert lead["corrected_at"] is None and lead["can_correct"] is False
    assert REASON not in json.dumps(lead)
    assert all("correct_answer" not in item for item in lead["items"])


def test_correction_and_remark_make_a_stored_summary_stale(exam):
    h = exam
    _, attempt_id = released_attempt(h)

    def attempt_row():
        with h.factory() as db:
            return db.scalar(
                select(HciAssignment)
                .options(undefer(HciAssignment.encrypted_result))
                .where(HciAssignment.id == UUID(attempt_id))
            )

    before = attempt_row()
    summary = SimpleNamespace(
        attempt_ids=[str(before.id)],
        language="en",
        fingerprint=assessment_report.fingerprint([before]),
    )
    assert assessment_report.is_stale(summary, {before.id: before}, [before.id], "en") is False
    view = correction_view(h, attempt_id)
    data(post_correction(h, attempt_id, view["revision"], [{"item_id": "W1", "mark": 2}]))
    after = attempt_row()
    assert assessment_report.is_stale(summary, {after.id: after}, [after.id], "en") is True

    # A summary made after the correction goes stale again after a re-mark.
    summary.fingerprint = assessment_report.fingerprint([after])
    instrument_id = data(h.api("GET", f"/assessments/attempts/{attempt_id}/answers"))["exam"][
        "instrument_id"
    ]
    items, dimensions = v2_items()
    publish_version(h, instrument_id, items, {**KEYS, "Q3": "A", "W1": "B"}, dimensions, "v2")
    preview = data(h.api("POST", f"/assessments/attempts/{attempt_id}/remark/preview"))
    data(
        h.api(
            "POST",
            f"/assessments/attempts/{attempt_id}/remark",
            json={
                "expected_revision": preview["revision"],
                "reason": REASON,
                "preview_hash": preview["preview_hash"],
            },
        )
    )
    remarked = attempt_row()
    assert assessment_report.is_stale(summary, {remarked.id: remarked}, [remarked.id], "en") is True


def test_results_list_and_overview_read_the_corrected_score(exam):
    h = exam
    _, attempt_id = released_attempt(h)

    def listed():
        rows = data(h.api("GET", "/assessments/results", params={"page_size": 100}))
        return next(row for row in rows if row["attempt_id"] == attempt_id)

    def overview():
        # The overview keeps a 60 second cache by design; expire it as time would.
        assessment_overview.clear_cache()
        return data(h.api("GET", "/assessments/overview/stats"))["tiles"]["average_score"]["value"]

    assert listed()["score_total"] == 7.9
    assert overview() == 7.9
    view = correction_view(h, attempt_id)
    data(post_correction(h, attempt_id, view["revision"], [{"item_id": "Q3", "mark": 1}]))
    # (5 + 0.75) / 6 x 10 = 9.58 -> 9.6
    assert listed()["score_total"] == 9.6
    assert overview() == 9.6


# ---- re-mark from the current keys ------------------------------------------------------


def test_remark_preview_and_apply_from_the_latest_keys(exam):
    h = exam
    instrument_id, attempt_id = released_attempt(h, "PY-RM", w1="   b  ", w1_mark=1)
    # Before v2 everything is re-marked from the same keys: nothing to change.
    same = data(h.api("POST", f"/assessments/attempts/{attempt_id}/remark/preview"))
    statuses = {row["item_id"]: row["status"] for row in same["rows"]}
    assert statuses == {
        "Q1": "same",
        "Q2": "same",
        "Q3": "same",
        "Q4": "same",
        "Q5": "same",
        "W1": "written_unchanged",
    }
    assert same["before_total"] == same["after_total"]
    nothing = h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/remark",
        json={
            "expected_revision": same["revision"],
            "reason": REASON,
            "preview_hash": same["preview_hash"],
        },
    )
    assert error(nothing) == (422, "ASSESSMENT_REMARK_NOTHING")

    # v2: Q3's key is A now (GOOD answered A) and W1 is a choice with key B.
    items, dimensions = v2_items()
    v2 = publish_version(h, instrument_id, items, {**KEYS, "Q3": "A", "W1": "B"}, dimensions, "v2")
    preview = data(h.api("POST", f"/assessments/attempts/{attempt_id}/remark/preview"))
    assert preview["to_version"] == v2 and preview["from_version"] != v2
    rows = {row["item_id"]: row for row in preview["rows"]}
    assert (rows["Q3"]["before"], rows["Q3"]["after"], rows["Q3"]["status"]) == (
        0.0,
        1.0,
        "changed",
    )
    # "   b  " typed to a written question matches option B after trim + case fold.
    assert (rows["W1"]["before"], rows["W1"]["after"], rows["W1"]["max"]) == (1.0, 4.0, 4.0)
    assert rows["W1"]["status"] == "changed"
    assert rows["Q1"]["status"] == "same"
    # Before: (4 + 0.25) / 6 = 7.1; after: 6 of 6 = 10.0.
    assert (preview["before_total"], preview["after_total"]) == (7.1, 10.0)
    assert "B" not in json.dumps([row.get("key") for row in preview["rows"]])

    # A newer version lands after the preview: the hash no longer matches.
    publish_version(h, instrument_id, items, {**KEYS, "Q3": "B", "W1": "B"}, dimensions, "v3")
    stale = h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/remark",
        json={
            "expected_revision": preview["revision"],
            "reason": REASON,
            "preview_hash": preview["preview_hash"],
        },
    )
    assert error(stale) == (409, "ASSESSMENT_REMARK_CHANGED")
    assert correction_view(h, attempt_id)["score_total"] == 7.1

    fresh = data(h.api("POST", f"/assessments/attempts/{attempt_id}/remark/preview"))
    rows = {row["item_id"]: row for row in fresh["rows"]}
    assert rows["Q3"]["status"] == "same" and rows["W1"]["status"] == "changed"
    # (4 + 1) / 6 x 10 = 8.33 -> 8.3
    assert fresh["after_total"] == 8.3
    applied = data(
        h.api(
            "POST",
            f"/assessments/attempts/{attempt_id}/remark",
            json={
                "expected_revision": fresh["revision"],
                "reason": REASON,
                "preview_hash": fresh["preview_hash"],
            },
        )
    )
    assert (applied["score_total"], applied["passed"]) == (8.3, True)
    history = data(h.api("GET", f"/assessments/attempts/{attempt_id}/corrections"))
    assert [(row["kind"], row["item_id"], row["old_mark"], row["new_mark"]) for row in history] == [
        ("remark", "W1", 1.0, 4.0)
    ]
    with h.factory() as db:
        row = db.scalar(select(AssessmentMarkCorrection))
        assert row.keys_version_id is not None and str(row.keys_version_id) != v2


def test_an_answer_that_does_not_match_needs_a_person(exam):
    h = exam
    instrument_id, attempt_id = released_attempt(h, "PY-NP", w1="I would pick b", w1_mark=2)
    items, dimensions = v2_items()
    publish_version(h, instrument_id, items, {**KEYS, "W1": "B"}, dimensions, "v2")
    preview = data(h.api("POST", f"/assessments/attempts/{attempt_id}/remark/preview"))
    w1 = next(row for row in preview["rows"] if row["item_id"] == "W1")
    assert (w1["status"], w1["before"], w1["after"]) == ("needs_person", 2.0, 2.0)
    assert preview["before_total"] == preview["after_total"]


def test_a_different_valid_letter_is_marked_wrong_not_sent_to_a_person(exam):
    h = exam
    instrument_id, attempt_id = released_attempt(h, "PY-WL", w1=" c ", w1_mark=2)
    items, dimensions = v2_items()
    publish_version(h, instrument_id, items, {**KEYS, "W1": "B"}, dimensions, "v2")
    preview = data(h.api("POST", f"/assessments/attempts/{attempt_id}/remark/preview"))
    w1 = next(row for row in preview["rows"] if row["item_id"] == "W1")
    assert (w1["status"], w1["before"], w1["after"]) == ("changed", 2.0, 0.0)
    # Before: (4 + 2/4) / 6 = 7.5; after: 4 / 6 = 6.67 -> 6.7.
    assert (preview["before_total"], preview["after_total"]) == (7.5, 6.7)


def test_reordered_options_keep_right_answers_and_removed_options_need_a_person(exam):  # noqa: F811
    h = exam
    instrument_id, attempt_id = released_attempt(h, "PY-RO", w1="b", w1_mark=2)
    items, _ = v2_items(w1_kind="none")
    dimensions = [
        {"name": "All questions", "item_ids": [f"Q{i}" for i in range(1, 6)], "method": "objective"}
    ]
    by_id = {item["original_id"]: item for item in items}
    # Q1 (answered A = "Option A", right): options reversed, the key follows to D.
    by_id["Q1"]["choices"] = [
        {"id": letter, "text": f"Option {text}"} for letter, text in zip("ABCD", "DCBA")
    ]
    # Q2 (answered B): option D removed.
    by_id["Q2"]["choices"] = [{"id": c, "text": f"Option {c}"} for c in "ABC"]
    publish_version(h, instrument_id, items, {**KEYS, "Q1": "D"}, dimensions, "v2")
    preview = data(h.api("POST", f"/assessments/attempts/{attempt_id}/remark/preview"))
    rows = {row["item_id"]: row for row in preview["rows"]}
    assert (rows["Q1"]["status"], rows["Q1"]["after"]) == ("same", 1.0)
    assert (rows["Q2"]["status"], rows["Q2"]["after"]) == ("needs_person", 1.0)
    assert rows["W1"]["status"] == "not_in_latest"
    assert preview["before_total"] == preview["after_total"]


def test_export_counts_and_report_outcomes_follow_a_keyed_correction(exam):
    from app.services import assessment_export_data as export
    from app.services import assessment_report_render as render
    from app.services.assessment_access import access_for

    h = exam
    _, attempt_id = released_attempt(h, "PY-EX")
    view = correction_view(h, attempt_id)
    # Q3 (wrong by the frozen key) to right; Q1 (right) to wrong.
    data(
        post_correction(
            h,
            attempt_id,
            view["revision"],
            [{"item_id": "Q3", "mark": 1}, {"item_id": "Q1", "mark": 0}],
        )
    )
    sheet = data(h.api("GET", f"/assessments/attempts/{attempt_id}/answers"))
    outcomes = {item["item_id"]: item["outcome"] for item in sheet["items"]}
    assert (outcomes["Q3"], outcomes["Q1"], outcomes["W1"]) == ("correct", "wrong", "marked")
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins["hr"].id))
        body = export.collect(db, access, {"source": "results"})
        report = assessment_report.build_report(db, access, h.employees["visible"].id, None)
    row = next(
        attempt
        for person in body["people"]
        for attempt in person["attempts"]
        if attempt["attempt_id"] == attempt_id
    )
    # Q2, Q3, Q4, Q5 right; Q1 wrong; W1 marked by a person; nothing blank.
    expected = {"correct": 4, "wrong": 1, "not_answered": 0, "person_marked": 1, "ai_marked": 0}
    assert {key: row[key] for key in expected} == expected == export.counts(sheet["items"])
    # (Q2..Q5 = 4 + Q1 0 + W1 0.75) / 6 x 10 = 7.92 -> 7.9
    assert row["score"] == 7.9 == sheet["score_total"]
    built = next(s for s in report["sheets"] if s["attempt_id"] == attempt_id)
    questions = {q["n"]: q["outcome"] for q in render._sheet_view(built, {})["questions"]}
    assert [questions[n] for n in range(1, 7)] == [
        outcomes[key] for key in ("Q1", "Q2", "Q3", "Q4", "Q5", "W1")
    ]
