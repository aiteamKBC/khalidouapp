# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 8: the detailed report over an invented set of questionnaires.

The codes, topics and scales are made up on purpose: nothing may depend on the
questionnaires of one round. Synthetic people only.
"""

import pytest
from sqlalchemy import select

from app.core.hci_private import seal
from app.models import AuditLog
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciScoringDefinition
from app.services import assessment_report_render as render
from questionnaire_seed import World
from test_assessment_exam import exam  # noqa: F401
from test_hci_foundation import hci_api  # noqa: F401
from test_month_report import printed, words  # noqa: F401

URL = "/assessments/company-insights/report.pdf"
NAMES = "/assessments/company-insights/report-with-names.pdf"
PEOPLE = ("Ana", "Ben", "Cem", "Dia", "Eli")


def questions(world, test):
    """Two scale questions of the topic Canteen; the second is worded the other way round."""
    with world.h.factory() as db:
        version = db.get(HciContentVersion, test[1])
        version.items = [
            {
                "original_id": key,
                "kind": "scale",
                "prompt": prompt,
                "prompt_ar": "",
                "section": "Canteen",
                "scale_min": 1,
                "scale_max": 10,
                "allow_na": True,
            }
            for key, prompt in (("Q1", "The food is good."), ("Q2", "The queue is too long."))
        ]
        db.add(
            HciScoringDefinition(
                company_id=world.company_id,
                version_id=version.id,
                encrypted_rules=seal(
                    {
                        "dimensions": [
                            {
                                "name": "Canteen",
                                "item_ids": ["Q1", "Q2"],
                                "reverse_ids": ["Q2"],
                                "method": "mean",
                            }
                        ]
                    },
                    world.company_id,
                    version.id,
                    "scoring",
                ),
                source_reference="Synthetic",
                source_fingerprint="0" * 64,
            )
        )
        db.commit()


@pytest.fixture()
def world(exam):
    """Five people in one team answer ZCANTEEN (1 to 5) and ZNOISE (low is good).

    Canteen  Ana 2 (3.25 of 10, strong), Ben 3 (5.5, at the line), Cem 4, Dia 5, Eli 5
    Noise    Ana 8 (3 of 10, strong), Ben 2, Cem 2, Dia 2; Eli has not answered
    ZTRAIT   a profile: Ana 1, never a concern
    """
    world = World(exam)
    world.canteen = world.test("ZCANTEEN", title="Lunch survey")
    world.noise = world.test(
        "ZNOISE",
        "person",
        "checkin",
        title="Noise check",
        report_settings={"direction": "lower", "line": 5.5, "topics": {}},
    )
    world.trait = world.test("ZTRAIT", "person", "profile", title="Traits")
    world.mood = world.test("ZMOOD", "person", "checkin", title="Mood", assessment_kind="wellbeing")
    questions(world, world.canteen)
    world.people = {
        name: world.person(f"Zzperson {name}", exam.team_id, job_title="Cook") for name in PEOPLE
    }
    given = {"Ana": ("na", 9), "Ben": (4, 6), "Cem": (6, 5), "Dia": (8, 2), "Eli": (9, 1)}
    for name, score in zip(PEOPLE, (2, 3, 4, 5, 5), strict=True):
        first, second = given[name]
        world.answer(
            world.canteen,
            world.people[name],
            "2026-11-10T10:00",
            {"Canteen": score},
            scale=(1, 5),
            answers={"Q1": first, "Q2": second},
            seconds=1 if name == "Ben" else 600,
        )
    for name, score in {"Ana": 8, "Ben": 2, "Cem": 2, "Dia": 2}.items():
        world.answer(world.noise, world.people[name], "2026-11-11T10:00", {"Noise": score})
    campaign = world.campaign(world.noise, "2026-11-01T09:00", "2026-11-28T09:00")
    world.attempt(campaign, world.people["Eli"])
    world.answer(world.trait, world.people["Ana"], "2026-11-12T10:00", {"Bold": 1})
    world.answer(world.mood, world.people["Ana"], "2026-11-12T10:00", {"Mood": 1})
    world.run("2026-12-02T12:00")
    yield world
    world.close()


def test_the_shared_report_covers_every_questionnaire_and_names_nobody(world, printed):
    response = world.h.api("GET", f"{URL}?period=2026-11")
    assert response.status_code == 200, response.text
    text = words(printed[0])
    assert "Zzperson" not in printed[0]
    # 19 / 5 = 3.8; sorted 2 3 4 5 5: median 4.0; of 10: 3.25 5.5 7.75 10 10.
    assert "Canteen 5 3.8 4.0 1 2" in text
    # (8 + 2 + 2 + 2) / 4 = 3.5, and the check-in is in the report too.
    assert "Noise 4 3.5 2.0 3 1" in text
    # One person has the profile result: nothing of it is shown.
    assert "Bold 1 few few few few" in text
    # Food: 4 + 6 + 8 + 9 = 27 / 4 = 6.8 (half up), one "does not apply".
    assert "The food is good. Canteen 6.8 4" in text
    # Queue turned round (11 - answer): 2 + 5 + 6 + 9 + 10 = 32 / 5 = 6.4.
    assert "The queue is too long. \u21ba Canteen 6.4 5" in text
    assert "was chosen 1 times" in text
    # Low is good for noise: 11 - 3.5 = 7.5; canteen 1 + 2.8 x 9 / 4 = 7.3.
    assert "Strongest topics 3.5 Noise check: Noise (low is good)" in text
    assert "Noise check bad 5.5" in text and "Lunch survey good (not set by HR) 5.5" in text
    for private in ("first priority", "People who may need attention", "With names"):
        assert private not in text


def test_the_report_with_names(world, printed):
    h = world.h
    response = h.api("GET", f"{NAMES}?period=2026-11", "owner")
    assert response.status_code == 200, response.text
    assert "2026-11-with-names.pdf" in response.headers["content-disposition"]
    text = words(printed[0])
    attention = text[text.index("People who may need attention") :]
    first, second = attention.index("First priority"), attention.index("Light check")
    assert first < attention.index("Zzperson Ana") < second < attention.index("Zzperson Ben")
    assert "Lunch survey: Canteen 2.0 (strong)" in attention
    assert "Noise check: Noise 8.0 (strong)" in attention
    # A profile is never a reason for concern.
    assert "Bold" not in attention
    # Ben answered two questions in one second.
    assert "Lunch survey : answered too fast" in attention
    assert "Zzperson Eli Cook, Fixture team 1 of 2 answered. Left: Noise check" in attention
    assert "HR and General Admin only" in printed[0]
    with h.factory() as db:
        actions = set(db.scalars(select(AuditLog.action)))
    assert "assessment_month_names_report_downloaded" in actions
    assert "assessment_month_report_downloaded" not in actions


def test_who_may_download_names_and_well_being(world, printed):
    h = world.h
    assert h.api("GET", NAMES, "lead").status_code == 403
    assert printed == []
    # The super admin sees well-being; HR without the grant gets a report that says so.
    assert h.api("GET", NAMES, "owner").status_code == 200
    assert "Mood" in printed[0]
    assert h.api("GET", NAMES, "hr").status_code == 200
    assert "Mood" not in printed[1] and "Well-being is left out" in printed[1]


def test_arabic(world, printed):
    assert world.h.api("GET", f"{NAMES}?period=2026-11&language=ar", "owner").status_code == 200
    text = words(printed[0])
    assert "أشخاص قد يحتاجون إلى اهتمام" in text and "All figures" not in text


def test_hr_sets_what_a_score_means(world, printed):
    h, identity = world.h, world.noise[0]
    path = f"/assessments/bank/tests/{identity}/family"
    body = {"family": "person", "family_group": "checkin", "expected_revision": 1}
    report = {"direction": "neutral", "line": 4, "topics": {"Noise": "higher"}}
    saved = h.api("PATCH", path, json={**body, "report": report})
    assert saved.status_code == 200, saved.text
    assert saved.json()["data"]["report"] == {**report, "chosen": True, "topic_names": []}
    # Left out: the setting stays.
    again = h.api("PATCH", path, json={**body, "expected_revision": 2})
    assert again.json()["data"]["report"]["line"] == 4
    for bad in ({"direction": "up"}, {"line": 11}, {"topics": {"Noise": "sideways"}}):
        refused = h.api(
            "PATCH", path, json={**body, "expected_revision": 3, "report": {**report, **bad}}
        )
        assert refused.status_code == 422
    with h.factory() as db:
        assert db.get(HciInstrument, identity).report_settings == report


def test_a_real_pdf_with_names(world):
    try:
        render._weasyprint()
    except Exception:  # noqa: BLE001 - the print library is not on every machine
        pytest.skip("WeasyPrint is not installed here")
    for language in ("en", "ar"):
        response = world.h.api("GET", f"{NAMES}?language={language}", "owner")
        assert response.status_code == 200 and response.content.startswith(b"%PDF-")


def test_the_ai_text_is_printed_marked_when_old_and_never_asked_for(world, printed, monkeypatch):
    from app.models.questionnaires import AssessmentPeriodReading
    from app.services import assessment_openai
    from app.services.assessment_company_insights import parse_period

    def refuse(*_args, **_kwargs):
        raise AssertionError("printing must not call the model")

    monkeypatch.setattr(assessment_openai, "complete_json", refuse)
    point = [{"text": "Keep an eye on <b>lunch</b>."}]
    with world.h.factory() as db:
        for scope, language, summary in (
            ("company", "en", "Lunch is the weak point."),
            (str(world.h.team_id), "en", "The team waits too long."),
            ("company", "ar", "الغداء هو النقطة الضعيفة."),
        ):
            team = None if scope == "company" else world.h.team_id
            db.add(
                AssessmentPeriodReading(
                    company_id=world.company_id,
                    kind="team_month" if team else "company_month",
                    period=parse_period("2026-11"),
                    scope_key=scope,
                    team_id=team,
                    language=language,
                    state="ready",
                    fingerprint="older figures",
                    result={"summary": summary, "changes": [], "stands_out": [], "watch": point},
                )
            )
        db.commit()
    assert world.h.api("GET", f"{URL}?period=2026-11").status_code == 200
    text = words(printed[0])
    assert "Lunch is the weak point." in text and "The team waits too long." in text
    assert "Some figures changed after this text was written." in text
    assert "&lt;b&gt;lunch&lt;/b&gt;" in printed[0]
    assert "الغداء" not in printed[0]
