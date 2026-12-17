"""Spec 022: job description import (screen preview/confirm and the CLI).

The handbook file is written here from invented records; the owner's real
file is never read. Expected matches are set by hand from the rule: pre-select
only for a sure / likely / confirmed-by-owner hint and exactly one current
(non-archived, non-candidate) employee with that exact name.
"""

import io
import json
from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select

from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.jobs import import_job_descriptions as cli
from app.models import (
    AuditLog,
    Employee,
    JobDescription,
    JobDescriptionVersion,
    TaskNotification,
)
from app.services import job_description_import as importer

API = "/api/v1/job-descriptions"
MARK = "WOMBAT3"


@pytest.fixture()
def h(hci_api, tmp_path, monkeypatch):  # noqa: F811 - the shared HCI fixture
    monkeypatch.setattr(settings, "job_description_storage_path", tmp_path / "jd")
    monkeypatch.setattr(importer.tempfile, "gettempdir", lambda: str(tmp_path / "systmp"))
    with hci_api.factory() as db:
        people = {}
        for key, name, status in [
            ("lina", "Lina Exact", "active"),
            ("twin1", "Sam Twin", "active"),
            ("twin2", "sam twin ", "active"),
            ("cara", "Cara Candidate", "candidate"),
            ("arch", "Arch Ived", "archived"),
        ]:
            people[key] = Employee(
                company_id=hci_api.company_id,
                name=name,
                email=f"{key}@example.invalid",
                employee_code=key,
                job_title="Assistant",
                status=status,
                archived_at=datetime.now(UTC) if status == "archived" else None,
            )
            db.add(people[key])
        db.commit()
    hci_api.people = people
    return hci_api


def record(name, hint, confidence, ref):
    return {
        "handbook_ref": ref,
        "name_in_handbook": name,
        "job_title": f"Coordinator {MARK}",
        "department": f"Student Services {MARK}",
        "details": {"programme": f"Programme {MARK}", "line_manager": None, "job_level": "Band 3"},
        "note": None,
        "role_purpose": f"To coordinate things {MARK}",
        "sections": [
            {"heading": f"Main duties {MARK}", "list_label": "Duty", "items": [f"Duty one {MARK}", f"Duty two {MARK}"]},
            {"heading": f"Hours {MARK}", "text": f"Mostly mornings {MARK}"},
        ],
        "outputs_and_performance_indicators": None,
        "skills": f"Patience {MARK}",
        "effective_date": "1 September 2025",
        "khaliduo_match_hint": {"name_in_khaliduo": hint, "confidence": confidence},
    }


def handbook() -> dict:
    return {
        "handbook": {"title": "Invented handbook", "acknowledgement_text": f"I confirm I have read this {MARK}."},
        "job_descriptions": [
            record("Lina Exact", "lina exact", "sure", "JD-01"),  # 0: one match, sure
            record("Sam Twin", "Sam Twin", "sure", "JD-02"),  # 1: two people with that name
            record("Nobody Here", None, "none", "JD-03"),  # 2: unmatched
            record("Cara Candidate", "Cara Candidate", "sure", "JD-04"),  # 3: a candidate never matches
            record("Arch Ived", "Arch Ived", "likely", "JD-05"),  # 4: archived never matches
            record("Fixture hidden", "Fixture hidden", "none", "JD-06"),  # 5: one name but no confidence
            record("Fixture visible", "Fixture visible", "confirmed by owner", "JD-07"),  # 6
        ],
    }


def hr(h, method, path, actor="hr", **kwargs):
    headers = {**h.headers[actor], **kwargs.pop("headers", {})}
    return h.client.request(method, API + path, headers=headers, **kwargs)


def preview(h, file=None, actor="hr"):
    return data(hr(h, "POST", "/import/preview", actor=actor, json=file or handbook()))


def jd_count(h):
    with h.factory() as db:
        return db.scalar(select(func.count(JobDescription.id)))


def test_preview_suggests_only_safe_matches_and_creates_nothing(h):
    result = preview(h)
    by_index = {item["index"]: item for item in result["records"]}
    assert by_index[0]["suggested_employee_id"] == str(h.people["lina"].id)
    assert by_index[6]["suggested_employee_id"] == str(h.employees["visible"].id)
    for index in (1, 2, 3, 4, 5):
        assert by_index[index]["suggested_employee_id"] is None
    twins = by_index[1]["candidates"]
    assert {person["id"] for person in twins} == {str(h.people["twin1"].id), str(h.people["twin2"].id)}
    assert set(twins[0]) == {"id", "name", "team", "job_title", "status", "has_job_description"}
    assert by_index[3]["candidates"] == [] and by_index[4]["candidates"] == []
    assert len(by_index[5]["candidates"]) == 1
    assert result["counts"] == {"records": 7, "matched": 2, "ambiguous": 1, "unmatched": 4}
    assert jd_count(h) == 0
    # The team leader cannot import.
    assert hr(h, "POST", "/import/preview", actor="lead", json=handbook()).status_code == 404


def test_confirm_with_skip_changed_match_and_unassigned(h):
    result = preview(h)
    token = result["file_token"]
    decisions = [
        {"index": 0, "employee_id": str(h.people["lina"].id)},
        {"index": 1, "employee_id": str(h.people["twin2"].id)},  # HR picks one twin
        {"index": 2, "employee_id": None},  # kept as Unassigned
        {"index": 3, "skip": True},
        {"index": 4, "skip": True},
        {"index": 5, "employee_id": str(h.employees["hidden"].id)},  # HR changes an unselected row
        {"index": 6, "skip": True},
    ]
    created = data(hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": decisions}))
    assert created == {"drafts_created": 3, "versions_added": 0, "unassigned_created": 1, "skipped": 3}
    with h.factory() as db:
        rows = db.execute(select(JobDescription, JobDescriptionVersion).join(
            JobDescriptionVersion, JobDescriptionVersion.job_description_id == JobDescription.id)).all()
        assert {jd.employee_id for jd, _ in rows} == {
            h.people["lina"].id, h.people["twin2"].id, h.employees["hidden"].id, None
        }
        assert all(version.state == "draft" and version.sent_at is None for _, version in rows)
        unassigned = next(jd for jd, _ in rows if jd.employee_id is None)
        assert unassigned.source_name == "Nobody Here" and unassigned.handbook_ref == "JD-03"
        version = rows[0][1]
        assert version.effective_date.isoformat() == "2025-09-01"
        assert version.content["effective_date_text"] == "1 September 2025"
        assert version.content["acknowledgement_text"] == f"I confirm I have read this {MARK}."
        assert version.content["sections"][0]["list_label"] == "Duty"
        assert db.scalar(select(func.count(TaskNotification.id))) == 0  # nothing is sent
        audits = db.scalars(select(AuditLog).where(AuditLog.action == "job_descriptions_imported")).all()
        assert len(audits) == 1 and MARK not in json.dumps(audits[0].details)
    # The uploaded file is not kept and the token works once.
    assert list((importer._tmp_dir()).glob("*.json")) == []
    again = hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": []})
    assert again.status_code == 410
    listed = data(hr(h, "GET", "", params={"state": "unassigned"}))
    assert listed["total"] == 1


def test_two_records_to_one_employee_are_refused_and_nothing_is_created(h):
    token = preview(h)["file_token"]
    decisions = [
        {"index": 0, "employee_id": str(h.people["lina"].id)},
        {"index": 1, "employee_id": str(h.people["lina"].id)},
    ]
    response = hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": decisions})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "JD_DUPLICATE_EMPLOYEE"
    assert response.json()["error"]["details"] == {"indexes": [0, 1]}
    assert jd_count(h) == 0


def test_candidate_or_archived_employee_cannot_be_chosen(h):
    token = preview(h)["file_token"]
    for key in ("cara", "arch"):
        response = hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": [{"index": 3, "employee_id": str(h.people[key].id)}]})
        assert response.status_code == 422 and response.json()["error"]["code"] == "JD_IMPORT_EMPLOYEE_INVALID"
    assert jd_count(h) == 0


def test_existing_job_description_gets_a_new_draft_version(h):
    created = data(hr(h, "POST", "", json={
        "employee_id": str(h.employees["visible"].id), "job_title": "Old title", "department": "Old",
        "content": {"acknowledgement_text": "Old acknowledgement", "sections": []},
    }))
    first = created["versions"][0]["id"]
    # A draft already exists: the import refuses that row.
    token = preview(h)["file_token"]
    response = hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": [{"index": 6, "employee_id": str(h.employees["visible"].id)}] + [{"index": i, "skip": True} for i in range(6)]})
    assert response.status_code == 409 and response.json()["error"]["details"] == {"indexes": [6]}
    data(hr(h, "POST", f"/versions/{first}/send"))
    token = preview(h)["file_token"]
    decisions = [{"index": 6, "employee_id": str(h.employees["visible"].id)}] + [{"index": i, "skip": True} for i in range(6)]
    result = data(hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": decisions}))
    assert result["versions_added"] == 1 and result["drafts_created"] == 0
    detail = data(hr(h, "GET", f"/{created['id']}"))
    assert [(version["number"], version["state"]) for version in detail["versions"]] == [(2, "draft"), (1, "sent")]


def test_multipart_upload_and_bad_files(h):
    payload = json.dumps(handbook()).encode()
    response = hr(h, "POST", "/import/preview", files={"file": ("handbook.json", io.BytesIO(payload), "application/json")})
    assert data(response)["counts"]["records"] == 7
    bad = hr(h, "POST", "/import/preview", content=b"not json", headers={"Content-Type": "application/json"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "JD_IMPORT_INVALID"
    broken = handbook()
    broken["job_descriptions"][2]["sections"][0]["items"] = [f"x{MARK}" * 400]
    response = hr(h, "POST", "/import/preview", json=broken)
    assert response.status_code == 422
    assert response.json()["error"]["details"] == {"field": "sections[0].items[0]", "problem": "longer than 1000 characters", "index": 2}
    assert MARK not in response.text
    # Someone else's token does not work.
    token = preview(h)["file_token"]
    assert hr(h, "POST", "/import/confirm", actor="owner", json={"file_token": token, "decisions": []}).status_code == 410


# ---- CLI -----------------------------------------------------------------------------


def write_file(tmp_path):
    path = tmp_path / "invented-handbook.json"
    path.write_text(json.dumps(handbook()), encoding="utf-8")
    return path


def test_cli_dry_run_prints_counts_only_and_writes_nothing(h, tmp_path, capsys):
    path = write_file(tmp_path)
    out = io.StringIO()
    assert cli.run(["--file", str(path), "--company", str(h.company_id)], session_factory=h.factory, out=out) == 0
    text = out.getvalue()
    assert text.splitlines() == ["records=7 matched=2 ambiguous=1 unmatched=4", "dry-run: nothing written"]
    for word in ("Lina", "Sam", "Nobody", MARK, "Coordinator"):
        assert word not in text
    assert jd_count(h) == 0
    with h.factory() as db:
        assert db.scalar(select(func.count(AuditLog.id))) == 0


def test_cli_apply_creates_drafts_and_one_audit_entry(h, tmp_path):
    path = write_file(tmp_path)
    out = io.StringIO()
    args = ["--file", str(path), "--apply", "--created-by", "HR@example.invalid", "--company", str(h.company_id)]
    assert cli.run(args, session_factory=h.factory, out=out) == 0
    lines = out.getvalue().splitlines()
    assert lines == [
        "records=7 matched=2 ambiguous=1 unmatched=4",
        "drafts_created=2 versions_added=0 unassigned_created=5 skipped=0",
    ]
    with h.factory() as db:
        assert db.scalar(select(func.count(JobDescription.id))) == 7
        assert set(db.scalars(select(JobDescriptionVersion.state))) == {"draft"}
        audits = db.scalars(select(AuditLog)).all()
        assert [row.action for row in audits] == ["job_descriptions_imported"]
        assert audits[0].details["source"] == "cli"
        assert db.scalar(select(func.count(TaskNotification.id))) == 0


def test_cli_apply_refuses_a_team_leader_email(h, tmp_path):
    path = write_file(tmp_path)
    with pytest.raises(SystemExit):
        cli.run(["--file", str(path), "--apply", "--created-by", "lead@example.invalid", "--company", str(h.company_id)], session_factory=h.factory, out=io.StringIO())
    assert jd_count(h) == 0


def test_parse_helpers():
    parsed = importer.parse(handbook())
    assert len(parsed.records) == 7 and parsed.records[0].effective_date == "2025-09-01"
    with pytest.raises(Exception) as caught:
        importer.parse({"job_descriptions": []})
    assert caught.value.details == {"field": "handbook", "problem": "required"}


# ---- review fix M5: one confirm per preview -------------------------------------------


def test_a_confirm_running_claims_the_token_so_a_second_one_is_refused(h, monkeypatch):
    """M5: the preview file is claimed (renamed) before apply, so a second
    confirm of the same token (double click, second tab) imports nothing."""
    token = preview(h)["file_token"]
    decisions = [{"index": i, "skip": True} for i in range(6)]
    real_apply = importer.apply
    inner = {}

    def apply_and_race(*args, **kwargs):
        # While the first confirm applies, the second one arrives.
        inner["response"] = hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": decisions})
        return real_apply(*args, **kwargs)

    monkeypatch.setattr(importer, "apply", apply_and_race)
    result = data(hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": decisions}))
    assert result is not None
    assert inner["response"].status_code in (409, 410)
    assert jd_count(h) == 1  # record 6 only, once
    tmp = importer._tmp_dir()
    assert list(tmp.glob("*.json")) == [] and list(tmp.glob("*.claimed")) == []


def test_a_lost_claim_is_409_and_creates_nothing(h, monkeypatch):
    token = preview(h)["file_token"]

    def taken(*_args):
        raise FileNotFoundError("claimed by the other request")

    monkeypatch.setattr(importer.os, "replace", taken)
    response = hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": []})
    assert response.status_code == 409 and response.json()["error"]["code"] == "JD_IMPORT_USED"
    assert jd_count(h) == 0


def test_a_refused_confirm_keeps_the_preview_for_a_corrected_try(h):
    token = preview(h)["file_token"]
    bad = [{"index": 0, "employee_id": str(h.people["lina"].id)}, {"index": 1, "employee_id": str(h.people["lina"].id)}]
    assert hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": bad}).status_code == 422
    tmp = importer._tmp_dir()
    assert list(tmp.glob("*.claimed")) == []
    assert data(hr(h, "POST", "/import/confirm", json={"file_token": token, "decisions": []}))
