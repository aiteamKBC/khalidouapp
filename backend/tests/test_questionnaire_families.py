# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024: a test's family setting, the AI lock and its copies; the People tab of a
test labelled anonymous that was given by name. Synthetic data only."""

from uuid import UUID

import pytest

from app.core.config import settings
from app.models.hci_content import HciInstrument
from test_assessment_exam import exam, paper  # noqa: F401
from test_hci_delivery import source
from test_hci_foundation import data, hci_api  # noqa: F401
from test_questionnaire_schedules import answer, attempts, draft, questionnaire


@pytest.fixture()
def h(exam, monkeypatch):
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    return exam


def patch(h, instrument_id, actor="hr", status=200, **body):
    detail = data(h.api("GET", f"/assessments/bank/{instrument_id}"))
    response = h.api(
        "PATCH",
        f"/assessments/bank/tests/{instrument_id}/family",
        actor,
        json={"expected_revision": detail["revision"], **body},
    )
    assert response.status_code == status, response.text
    return response.json()["data"] if status < 300 else response.json()["error"]


def test_hr_sets_the_family_and_leaders_cannot(h):
    test = draft(h, "NEW-1")
    detail = data(h.api("GET", f"/assessments/bank/{test}"))
    assert detail["family"] is None and detail["ai_excluded"] is False
    saved = patch(h, test, family="person", family_group="profile")
    assert saved == {
        "family": "person",
        "family_group": "profile",
        "ai_excluded": False,
        "ai_excluded_locked": False,
        "report": {
            "direction": "neutral",  # a profile is neither good nor bad until HR says so
            "line": 5.5,
            "topics": {},
            "chosen": False,
            "topic_names": ["Topic"],
        },
        "revision": detail["revision"] + 1,
    }
    rows = data(h.api("GET", "/assessments/bank"))
    assert {row["code"]: row["family"] for row in rows}["NEW-1"] == "person"
    assert patch(h, test, family="person", status=422)["code"] == "ASSESSMENT_FAMILY_INVALID"
    assert patch(h, test, family="company", ai_excluded=True)["ai_excluded"] is True
    assert patch(h, test, family="company", ai_excluded=False)["ai_excluded"] is False
    patch(h, test, "lead", 403, family="company")
    an_exam = paper(h, "PY-1", team=None)
    patch(h, an_exam, status=422, family="company")


def test_turnover_and_wellbeing_never_go_to_the_ai_nor_do_their_copies(h):
    turnover = source(h, code="TI")["instrument_id"]
    detail = data(h.api("GET", f"/assessments/bank/{turnover}"))
    assert detail["ai_excluded"] is True and detail["ai_excluded_locked"] is True
    patch(h, turnover, family="company")
    copy = data(h.api("POST", f"/assessments/bank/{turnover}/copy", json={"code": "STAY-2"}), 201)
    assert (copy["family"], copy["ai_excluded"]) == ("company", True)
    assert copy["ai_excluded_locked"] is True
    second = data(
        h.api("POST", f"/assessments/bank/{copy['instrument_id']}/copy", json={"code": "STAY-3"}),
        201,
    )
    assert second["ai_excluded"] is True
    refused = patch(h, second["instrument_id"], status=409, family="company", ai_excluded=False)
    assert refused["code"] == "ASSESSMENT_AI_EXCLUDED_LOCKED"
    # A new well-being test starts as a check-in about the person, never sent to the AI.
    made = data(
        h.api(
            "POST",
            "/assessments/bank",
            json={"code": "WB", "title": "W", "track": "open", "assessment_kind": "wellbeing"},
        ),
        201,
    )
    assert (made["family"], made["family_group"]) == ("person", "checkin")
    assert made["ai_excluded"] is True and made["ai_excluded_locked"] is True


def test_people_tab_of_a_test_labelled_anonymous_but_given_by_name(h):
    test = questionnaire(h, "JS")
    with h.factory() as db:
        db.get(HciInstrument, UUID(test)).classification = "anonymous"
        db.get(HciInstrument, UUID(test)).author_admin_user_id = h.admins["lead"].id
        db.commit()
    path = f"/assessments/bank/{test}/people"
    # Nobody was given it by name yet.
    assert h.api("GET", path).status_code == 404
    response = h.api(
        "POST",
        "/assessments/rules/bulk-assign",
        json={"instrument_ids": [test], "team_id": str(h.team_id), "confirmed_reach": 2},
    )
    assert response.status_code == 201, response.text
    answer(h, attempts(h, test)[0].id)
    shown = data(h.api("GET", path))
    assert {row["person"]["name"]: row["status"] for row in shown["rows"]} == {
        "Fixture visible": "submitted",
        "Fixture leader person": "assigned",
    }
    # Who answered, never one person's topic scores.
    assert all(row["sections"] == [] for row in shown["rows"])
    # The leader who wrote it still sees nothing.
    assert h.api("GET", path, "lead").status_code == 404
