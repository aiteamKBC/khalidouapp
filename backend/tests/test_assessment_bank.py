"""Spec 013 test bank over HTTP: authorship, key access, versions, preview, copy.

Synthetic people and questions only. Expected values follow spec.md section 3.
"""

from datetime import timedelta
from types import SimpleNamespace

import pytest

from app.core.security import create_jwt_token
from app.models import AdminUser, TeamOwner
from test_hci_foundation import data, hci_api  # noqa: F401

SECRET_RATIONALE = "RATIONALE-MARKER-7731"


@pytest.fixture()
def bank_api(hci_api, monkeypatch):  # noqa: F811
    from app.core.config import settings

    monkeypatch.setattr(settings, "assessments_enabled", True)
    h = hci_api
    with h.factory() as db:
        team_id = db.query(TeamOwner.team_id).filter_by(admin_user_id=h.admins["lead"].id).scalar()
        lead2 = AdminUser(
            company_id=h.company_id,
            name="Fixture lead2",
            email="lead2@example.invalid",
            password_hash="unused",
            role="team_owner",
            data_scope="assigned_teams",
            is_super_admin=False,
            permission_mode="role",
        )
        db.add(lead2)
        db.flush()
        db.add(TeamOwner(team_id=team_id, admin_user_id=lead2.id))
        db.commit()
        h.admins["lead2"] = lead2
        h.team_id = team_id
    h.headers["lead2"] = {
        "Authorization": "Bearer "
        + create_jwt_token(
            subject=lead2.id,
            company_id=lead2.company_id,
            token_type="access",
            expires_delta=timedelta(minutes=30),
            extra_claims={"role": "team_owner"},
        )
    }

    def call(method, path, actor="hr", **kwargs):
        return h.client.request(
            method, "/api/v1/assessments" + path, headers=h.headers[actor], **kwargs
        )

    state = SimpleNamespace(h=h, call=call)
    yield state
    with h.factory() as db:
        db.query(TeamOwner).filter(TeamOwner.admin_user_id == lead2.id).delete()
        db.commit()


def choice_item(identity, section="Logic", **extra):
    return {
        "original_id": identity,
        "prompt": f"Synthetic question {identity}",
        "prompt_ar": f"سؤال {identity}",
        "kind": "single_choice",
        "section": section,
        "choices": [
            {"id": letter, "text": f"Option {letter}", "text_ar": f"خيار {letter}"}
            for letter in "ABCD"
        ],
        **extra,
    }


def create(b, actor="lead", code="PYS-01", **extra):
    body = {"code": code, "title": "Synthetic Python", "track": "exam", "assessment_kind": "exam"}
    return data(b.call("POST", "/bank", actor, json={**body, **extra}), 201)


def save_draft(b, test, actor, items, passages=(), expected=None):
    current = test["current_version"]
    revision = expected if expected is not None else (current["revision"] if current else 0)
    return b.call(
        "PUT",
        f"/bank/{test['instrument_id']}/draft",
        actor,
        json={
            "expected_revision": revision,
            "instructions": "Answer every question.",
            "passages": list(passages),
            "items": items,
        },
    )


def save_keys(b, test, actor, keys):
    version = test["current_version"]
    return b.call(
        "PUT",
        f"/bank/{test['instrument_id']}/versions/{version['id']}/keys",
        actor,
        json={
            "expected_revision": version["revision"],
            "answer_keys": [
                {"item_id": k, "answer": v, "rationale": SECRET_RATIONALE} for k, v in keys.items()
            ],
        },
    )


def ready_test(b, actor="lead", code="PYS-01"):
    test = create(b, actor, code)
    test = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            actor,
            json={"expected_revision": test["revision"], "time_limit_minutes": 30},
        )
    )
    test = data(save_draft(b, test, actor, [choice_item("Q1"), choice_item("Q2")]))
    data(save_keys(b, test, actor, {"Q1": "B", "Q2": "D"}))
    return data(b.call("GET", f"/bank/{test['instrument_id']}", actor))


def publish(b, test, actor):
    return b.call(
        "POST",
        f"/bank/{test['instrument_id']}/publish",
        actor,
        json={"expected_revision": test["current_version"]["revision"]},
    )


def test_feature_flag_hides_the_bank(bank_api, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "assessments_enabled", False)
    response = bank_api.call("GET", "/bank")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ASSESSMENTS_DISABLED"


def test_leader_creates_as_author_and_edits_only_his_tests(bank_api):
    b = bank_api
    test = create(b, "lead")
    assert test["author"]["id"] == str(b.h.admins["lead"].id)
    assert test["state"] == "draft" and test["can_edit"] is True
    assert test["pass_mark"] == 8.0 and test["languages"] == ["en"]
    other = b.call(
        "PATCH",
        f"/bank/{test['instrument_id']}",
        "lead2",
        json={"expected_revision": 1, "title": "Taken over"},
    )
    # Owner decision 13 Dec: another leader's test is "not found" for a leader
    # (was 403 with the test still readable); he can neither read nor edit it.
    assert other.status_code == 404
    assert other.json()["error"]["code"] == "ASSESSMENT_TEST_NOT_FOUND"
    assert save_draft(b, test, "lead2", [choice_item("Q1")]).status_code == 404
    assert b.call("GET", f"/bank/{test['instrument_id']}", "lead2").status_code == 404
    hr = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "hr",
            json={"expected_revision": 1, "pass_mark": 7.5, "level": 2},
        )
    )
    assert hr["pass_mark"] == 7.5 and hr["level"] == 2 and hr["revision"] == 2
    assert (
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "hr",
            json={"expected_revision": 1, "level": 3},
        ).status_code
        == 409
    )
    rows = data(b.call("GET", "/bank?mine=true", "lead2"))
    assert rows == []
    # Owner decision 2026-12-13: a leader's bank holds only the tests he wrote.
    assert data(b.call("GET", "/bank", "lead2")) == []
    assert b.call("GET", f"/bank/{test['instrument_id']}", "lead2").status_code == 404
    assert b.call("GET", f"/bank/{test['instrument_id']}/preview", "lead2").status_code == 404
    assert data(b.call("GET", "/bank?mine=true", "lead"))[0]["can_edit"] is True
    # Another company never sees it; a team owner without teams has no access.
    assert b.call("GET", f"/bank/{test['instrument_id']}", "foreign").status_code == 404
    assert b.call("GET", "/bank", "empty").status_code == 403
    assert (
        b.call(
            "POST",
            "/bank",
            "lead",
            json={"code": "PYS-01", "title": "x", "track": "exam", "assessment_kind": "exam"},
        ).status_code
        == 409
    )


def test_leader_sees_keys_only_on_his_own_draft_and_hr_sees_all(bank_api):
    b = bank_api
    test = ready_test(b, "lead")
    version = test["current_version"]
    keys_path = f"/bank/{test['instrument_id']}/versions/{version['id']}/keys"
    own = data(b.call("GET", keys_path, "lead"))
    assert {k["item_id"]: k["answer"] for k in own["answer_keys"]} == {"Q1": "B", "Q2": "D"}
    # Another leader never receives the keys; since 13 Dec the test itself is
    # "not found" for him, so the keys route refuses before any key is read.
    refused = b.call("GET", keys_path, "lead2")
    assert refused.status_code == 404
    assert refused.json()["error"]["code"] == "ASSESSMENT_TEST_NOT_FOUND"
    assert "answer_keys" not in refused.text
    published = data(publish(b, test, "lead"))
    assert published["state"] == "published"
    after = b.call("GET", keys_path, "lead")
    assert after.status_code == 403  # published keys are HR-only
    assert after.json()["error"]["code"] == "ASSESSMENT_KEYS_FORBIDDEN"
    assert SECRET_RATIONALE not in after.text
    hr = data(b.call("GET", keys_path, "hr"))
    assert {k["item_id"]: k["answer"] for k in hr["answer_keys"]} == {"Q1": "B", "Q2": "D"}
    assert data(b.call("GET", f"/bank/{test['instrument_id']}", "hr"))["can_view_keys"] is True
    lead_view = data(b.call("GET", f"/bank/{test['instrument_id']}", "lead"))
    assert lead_view["can_view_keys"] is False


def test_editing_published_creates_new_draft_version_and_keeps_the_published_one(bank_api):
    b = bank_api
    test = data(publish(b, ready_test(b, "lead"), "lead"))
    published_id = test["current_version"]["id"]
    edited = data(
        save_draft(b, test, "lead", [choice_item("Q1"), choice_item("Q2"), choice_item("Q3")])
    )
    statuses = [(v["sequence"], v["status"]) for v in edited["versions"]]
    assert statuses == [(2, "draft"), (1, "published")]
    assert edited["state"] == "published"
    assert edited["current_version"]["id"] != published_id
    assert edited["current_version"]["item_count"] == 3
    # A leader's new draft does not inherit the published keys he may no longer see.
    new_keys = data(
        b.call(
            "GET",
            f"/bank/{test['instrument_id']}/versions/{edited['current_version']['id']}/keys",
            "lead",
        )
    )
    assert new_keys["answer_keys"] == []
    row = data(b.call("GET", "/bank", "lead"))[0]
    assert row["state"] == "published" and row["has_draft"] is True
    # Publishing the new draft retires the previous published version.
    data(save_keys(b, edited, "lead", {"Q1": "A", "Q2": "A", "Q3": "C"}))
    edited = data(b.call("GET", f"/bank/{test['instrument_id']}", "lead"))
    again = data(publish(b, edited, "lead"))
    assert [(v["sequence"], v["status"]) for v in again["versions"]] == [
        (2, "published"),
        (1, "retired"),
    ]
    # HR editing a published test keeps the keys on the new draft.
    hr_edit = data(
        save_draft(b, again, "hr", [choice_item("Q1"), choice_item("Q2"), choice_item("Q3")])
    )
    hr_keys = data(
        b.call(
            "GET",
            f"/bank/{test['instrument_id']}/versions/{hr_edit['current_version']['id']}/keys",
            "hr",
        )
    )
    assert {k["item_id"] for k in hr_keys["answer_keys"]} == {"Q1", "Q2", "Q3"}


def test_preview_is_the_employee_view_without_keys(bank_api):
    b = bank_api
    test = ready_test(b, "lead")
    # Since 13 Dec another leader cannot preview it at all; HR's preview is
    # still the employee view, with no key or rationale.
    hidden = b.call("GET", f"/bank/{test['instrument_id']}/preview?language=ar", "lead2")
    assert hidden.status_code == 404 and SECRET_RATIONALE not in hidden.text
    preview = b.call("GET", f"/bank/{test['instrument_id']}/preview?language=ar", "hr")
    body = data(preview)
    assert SECRET_RATIONALE not in preview.text
    assert body["language"] == "en"  # test languages are ["en"] until Arabic is enabled
    assert body["available_languages"] == ["en"]
    item = body["items"][0]
    from app.domain.hci.projection import EMPLOYEE_ITEM_FIELDS

    assert set(item) <= EMPLOYEE_ITEM_FIELDS | {"choices", "section"}
    assert item["section"] == "Logic"
    assert "text_ar" not in item["choices"][0] and "answer" not in item
    data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": test["revision"], "languages": ["en", "ar"]},
        )
    )
    arabic = data(b.call("GET", f"/bank/{test['instrument_id']}/preview?language=ar", "lead"))
    assert arabic["language"] == "ar" and arabic["items"][0]["prompt"] == "سؤال Q1"


def test_publish_lists_problems_and_publishes_scoring_the_attempt_engine_reads(bank_api):
    b = bank_api
    test = create(b, "lead", "NUM-01")
    test = data(
        save_draft(
            b,
            test,
            "lead",
            [
                choice_item("Q1"),
                {"original_id": "Q2", "prompt": "1/4 + 1/4", "kind": "numeric_entry"},
            ],
        )
    )
    refused = publish(b, test, "lead")
    assert refused.status_code == 422
    problems = refused.json()["error"]["details"]["problems"]
    assert {"message": "An exam needs a time limit."} in problems
    assert {"item_id": "Q1", "message": "This question has no answer key."} in problems
    bad_key = save_keys(b, test, "lead", {"Q1": "Z"})
    assert bad_key.status_code == 422 and "Z" not in str(bad_key.json()["error"]["details"])
    data(save_keys(b, test, "lead", {"Q1": "C", "Q2": "1/2"}))
    test = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": test["revision"], "time_limit_minutes": 20},
        )
    )
    assert test["current_version"]["problems"] == []
    published = data(publish(b, test, "lead"))
    version_id = published["current_version"]["id"]
    from uuid import UUID

    from sqlalchemy.orm import undefer

    from app.domain.hci.scoring import score_dimensions
    from app.models.hci_content import HciContentVersion
    from app.services.hci_configuration import source_rules

    with b.h.factory() as db:
        version = (
            db.query(HciContentVersion)
            .options(undefer(HciContentVersion.items))
            .get(UUID(version_id))
        )
        rules = source_rules(db, b.h.company_id, version.id, version)
        scored = score_dimensions(version.items, {"Q1": "C", "Q2": "2/4"}, rules)
    assert scored["dimensions"]["Logic"]["score"] == 10.0
    assert scored["dimensions"]["Total"]["score"] == 10.0


def test_copy_sets_author_to_caller_and_copies_keys_only_when_visible(bank_api):
    b = bank_api
    source = data(publish(b, ready_test(b, "hr", "HR-01"), "hr"))
    # A leader cannot copy a test he did not write: it is not in his bank.
    refused = b.call(
        "POST", f"/bank/{source['instrument_id']}/copy", "lead", json={"code": "HR-01-COPY"}
    )
    assert refused.status_code == 404
    own = data(publish(b, ready_test(b, "lead", "LD-01"), "lead"))
    by_lead = data(
        b.call("POST", f"/bank/{own['instrument_id']}/copy", "lead", json={"code": "LD-01-COPY"}),
        201,
    )
    assert by_lead["author"]["id"] == str(b.h.admins["lead"].id)
    assert by_lead["copied_from_instrument_id"] == own["instrument_id"]
    assert by_lead["state"] == "draft" and by_lead["current_version"]["item_count"] == 2
    keys = data(
        b.call(
            "GET",
            f"/bank/{by_lead['instrument_id']}/versions/{by_lead['current_version']['id']}/keys",
            "lead",
        )
    )
    assert keys["answer_keys"] == []  # a leader sees keys of his own drafts only
    by_hr = data(
        b.call(
            "POST", f"/bank/{source['instrument_id']}/copy", "hr", json={"code": "HR-01-HRCOPY"}
        ),
        201,
    )
    keys = data(
        b.call(
            "GET",
            f"/bank/{by_hr['instrument_id']}/versions/{by_hr['current_version']['id']}/keys",
            "hr",
        )
    )
    assert {k["item_id"]: k["answer"] for k in keys["answer_keys"]} == {"Q1": "B", "Q2": "D"}
    # The author of the copy is the caller, so the author-cannot-take rule follows the copy.
    from app.models.hci_content import HciInstrument
    from app.services.assessment_access import is_author_employee

    with b.h.factory() as db:
        lead = db.get(AdminUser, b.h.admins["lead"].id)
        lead.employee_id = b.h.employees["visible"].id
        db.commit()
        copy = db.get(HciInstrument, __import__("uuid").UUID(by_lead["instrument_id"]))
        assert is_author_employee(db, copy, b.h.employees["visible"].id) is True
        original = db.get(HciInstrument, __import__("uuid").UUID(source["instrument_id"]))
        assert is_author_employee(db, original, b.h.employees["visible"].id) is False


def test_team_mapping_from_the_editor_is_hr_only(bank_api):
    b = bank_api
    team = str(b.h.team_id)
    refused = b.call(
        "POST",
        "/bank",
        "lead",
        json={
            "code": "MAP-01",
            "title": "x",
            "track": "exam",
            "assessment_kind": "exam",
            "target_team_ids": [team],
        },
    )
    assert (
        refused.status_code == 403 and refused.json()["error"]["code"] == "ASSESSMENTS_HR_REQUIRED"
    )
    assert b.call("GET", "/bank?search=MAP-01", "hr").json()["data"] == []  # nothing half-created
    test = create(b, "lead", "MAP-01")
    refused = b.call(
        "PATCH",
        f"/bank/{test['instrument_id']}",
        "lead",
        json={"expected_revision": 1, "target_team_ids": [team]},
    )
    assert refused.status_code == 403
    mapped = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "hr",
            json={"expected_revision": 1, "target_team_ids": [team]},
        )
    )
    assert mapped["target_team_ids"] == [team]
    # Echoing the same mapping back is not a change, so the author may still save metadata.
    same = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": 2, "title": "Renamed", "target_team_ids": [team]},
        )
    )
    assert same["title"] == "Renamed" and same["target_team_ids"] == [team]


def test_table_na_and_passage_items_round_trip_and_publish(bank_api):
    b = bank_api
    test = create(b, "lead", "MIX-01", track="open", assessment_kind="questionnaire")
    passage = {"id": "P1", "text": "A synthetic shared passage.", "text_ar": "نص مشترك"}
    items = [
        {
            "original_id": "S1",
            "prompt": "How often?",
            "prompt_ar": "كم مرة؟",
            "kind": "scale",
            "scale_min": 1,
            "scale_max": 10,
            "allow_na": True,
            "section": "Habits",
            "scale_labels": {"min": "Never", "max": "Always", "min_ar": "أبدا", "max_ar": "دائما"},
        },
        {
            **choice_item("Q1", section="Reading"),
            "passage_id": "P1",
            "table": {"headers": ["Year", "Sales"], "rows": [["2025", "10"]]},
            "table_ar": {"headers": ["السنة", "المبيعات"], "rows": [["2025", "10"]]},
        },
    ]
    saved = data(save_draft(b, test, "lead", items, passages=[passage]))
    stored = saved["current_version"]
    assert stored["passages"] == [passage]
    by_id = {item["original_id"]: item for item in stored["items"]}
    assert by_id["S1"]["allow_na"] is True and by_id["S1"]["scale_labels"]["max_ar"] == "دائما"
    assert by_id["Q1"]["table"] == {"headers": ["Year", "Sales"], "rows": [["2025", "10"]]}
    assert by_id["Q1"]["passage_id"] == "P1"
    dangling = save_draft(b, saved, "lead", [{**choice_item("Q9"), "passage_id": "NOPE"}])
    assert dangling.status_code == 422
    assert dangling.json()["error"]["code"] == "ASSESSMENT_INVALID_DRAFT"
    data(save_keys(b, saved, "lead", {"Q1": "A"}))
    saved = data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": saved["revision"], "languages": ["en", "ar"]},
        )
    )
    preview = data(b.call("GET", f"/bank/{test['instrument_id']}/preview?language=ar", "lead"))
    assert preview["available_languages"] == ["en", "ar"]
    assert preview["passages"] == [{"id": "P1", "text": "نص مشترك"}]
    shown = {item["original_id"]: item for item in preview["items"]}
    assert shown["Q1"]["table"]["headers"] == ["السنة", "المبيعات"]
    assert shown["S1"]["scale_labels"] == {"min": "أبدا", "max": "دائما"}
    assert data(publish(b, saved, "lead"))["state"] == "published"


def test_retire_and_subjects(bank_api):
    b = bank_api
    subject = data(
        b.call(
            "POST", "/subjects", "lead", json={"code": "PY", "name": "Python", "name_ar": "بايثون"}
        ),
        201,
    )
    assert (
        b.call("POST", "/subjects", "hr", json={"code": "PY", "name": "Again"}).status_code == 409
    )
    renamed = data(
        b.call(
            "PATCH",
            f"/subjects/{subject['id']}",
            "hr",
            json={"expected_revision": 1, "name": "Python 3"},
        )
    )
    assert renamed["name"] == "Python 3" and renamed["revision"] == 2
    assert [s["code"] for s in data(b.call("GET", "/subjects", "lead2"))] == ["PY"]
    test = ready_test(b, "lead")
    data(
        b.call(
            "PATCH",
            f"/bank/{test['instrument_id']}",
            "lead",
            json={"expected_revision": test["revision"], "subject_id": subject["id"], "level": 1},
        )
    )
    published = data(
        publish(b, data(b.call("GET", f"/bank/{test['instrument_id']}", "lead")), "lead")
    )
    assert published["subject"] == {"id": subject["id"], "name": "Python 3"}
    rows = data(b.call("GET", f"/bank?subject_id={subject['id']}&state=published", "hr"))
    assert [r["code"] for r in rows] == ["PYS-01"]
    assert [r["code"] for r in data(b.call("GET", "/bank?level=1", "hr"))] == ["PYS-01"]
    assert data(b.call("GET", "/bank?level=2", "hr")) == []
    assert b.call("GET", "/bank?level=0", "hr").status_code == 422
    # Owner decision 13 Dec: another leader's test is "not found" for a leader,
    # so a second leader cannot even learn that it exists (was 403 before).
    assert (
        b.call(
            "POST", f"/bank/{test['instrument_id']}/retire", "lead2", json={"expected_revision": 1}
        ).status_code
        == 404
    )
    retired = data(
        b.call(
            "POST",
            f"/bank/{test['instrument_id']}/retire",
            "lead",
            json={"expected_revision": published["current_version"]["revision"]},
        )
    )
    assert retired["state"] == "retired"
    assert data(b.call("GET", "/bank?state=retired", "hr"))[0]["code"] == "PYS-01"


def test_marker_picker_lists_company_hr_and_team_leaders_only(bank_api):
    b = bank_api
    expected = [
        {"id": str(b.h.admins["hr"].id), "name": "Fixture hr", "role": "hr"},
        {"id": str(b.h.admins["lead"].id), "name": "Fixture lead", "role": "team_owner"},
        {"id": str(b.h.admins["lead2"].id), "name": "Fixture lead2", "role": "team_owner"},
        {"id": str(b.h.admins["owner"].id), "name": "Fixture owner", "role": "hr"},
    ]
    # HR and leaders get the same list: no emails, no other company's admins,
    # no team_owner without an active team ("empty").
    assert data(b.call("GET", "/markers", "hr")) == expected
    assert data(b.call("GET", "/markers", "lead")) == expected
    assert b.call("GET", "/markers", "empty").status_code == 403
    with b.h.factory() as db:
        db.get(AdminUser, b.h.admins["lead2"].id).status = "disabled"
        db.commit()
    names = [row["name"] for row in data(b.call("GET", "/markers", "hr"))]
    assert "Fixture lead2" not in names
