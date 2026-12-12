# ruff: noqa: F811  (pytest fixtures imported from test_assessment_survey)
"""Spec 013 agent G: staff-survey questions can show images.

Expected behaviour (from the brief, not the code): the survey form names the
figure of each question and option plus a list of every figure in the survey;
an employee whose survey is open (and not yet answered) can fetch exactly those
figures; anything else is "not found". The figure route carries no answer.
"""

from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy.orm import undefer

from app.core.config import settings
from app.models.assessments import AssessmentSurveyParticipation
from app.models.hci_content import HciContentAsset, HciContentVersion
from test_assessment_survey import (  # noqa: F401
    enabled,
    h,
    me,
    open_survey,
    window,
)
from test_hci_foundation import data, hci_api  # noqa: F401

PNG = b"\x89PNG\r\n\x1a\n" + b"synthetic-figure"


def add_figures(h):
    """Give the first question of JS and of PU an image."""
    row = window(h)
    ids = {entry["instrument_code"]: UUID(entry["version_id"]) for entry in row.version_snapshot}
    storage = settings.hci_content_storage_path
    storage.mkdir(parents=True, exist_ok=True)
    made = {}
    with h.factory() as db:
        for code in ("JS", "PU"):
            version = db.scalar(select_version(ids[code]).options(undefer(HciContentVersion.items)))
            key = f"survey-figure-{uuid4()}.png"
            (storage / key).write_bytes(PNG)
            asset = HciContentAsset(
                company_id=h.company_id,
                instrument_id=version.instrument_id,
                storage_key=key,
                original_name="figure.png",
                content_type="image/png",
                byte_size=len(PNG),
                sha256=sha256(PNG + code.encode()).hexdigest(),
            )
            db.add(asset)
            db.flush()
            items = [dict(item) for item in version.items]
            if code == "JS":
                items[0]["stimulus_asset_id"] = str(asset.id)
                made["question"] = (items[0]["original_id"], str(asset.id))
            else:
                items[0]["stimulus_asset_id"] = str(asset.id)
                made["second"] = (items[0]["original_id"], str(asset.id))
            version.items = items
        db.commit()
    return made


def select_version(version_id):
    from sqlalchemy import select

    return select(HciContentVersion).where(HciContentVersion.id == version_id)


def test_survey_figures_are_listed_and_served_only_while_open(h, monkeypatch):
    open_survey(h, monkeypatch)
    made = add_figures(h)
    form = data(me(h, "GET", "/survey/current"))
    items = {
        (section["instrument_code"], item["original_id"]): item
        for section in form["sections"]
        for item in section["items"]
    }
    question_id, question_asset = made["question"]
    assert items[("JS", question_id)]["stimulus_asset_id"] == question_asset
    second_id, second_asset = made["second"]
    assert items[("PU", second_id)]["stimulus_asset_id"] == second_asset
    expected = [question_asset, second_asset]
    assert sorted(form["figures"]) == sorted(expected)

    image = me(h, "GET", f"/survey/current/figures/{question_asset}")
    assert image.status_code == 200 and image.content == PNG
    assert image.headers["cache-control"] == "no-store"
    assert me(h, "GET", f"/survey/current/figures/{uuid4()}").status_code == 404

    # Mark him as having answered (editing the items above changed their scoring
    # fingerprint, so a real submission would be refused).
    with h.factory() as db:
        db.add(
            AssessmentSurveyParticipation(
                company_id=h.company_id,
                window_id=window(h).id,
                employee_id=h.employees["visible"].id,
            )
        )
        db.commit()
    # After answering, the survey's figures are no longer served to him.
    assert me(h, "GET", f"/survey/current/figures/{question_asset}").status_code == 404


def test_survey_figures_need_an_open_window(h):
    assert me(h, "GET", f"/survey/current/figures/{uuid4()}").status_code == 404
