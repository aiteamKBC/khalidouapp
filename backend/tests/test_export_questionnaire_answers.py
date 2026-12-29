# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""The hand-run questionnaire export: sheets, scores, and no database change."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from openpyxl import load_workbook
from sqlalchemy import func, select, text

from app.database.base import Base
from app.models import Employee
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services.assessment_people import _with_sections
from scripts import export_questionnaire_answers as export
from test_assessment_exam import exam  # noqa: F401
from test_assessment_results_admin import submit_open
from test_hci_delivery import campaign, source
from test_hci_foundation import data, hci_api  # noqa: F401

NO_REVERSE = "NRV"
REVERSED = "BFT"
SINCE = (datetime.now(ZoneInfo("Africa/Cairo")).date() - timedelta(days=1)).isoformat()


def give(h, version, who):
    """One open campaign for the named people."""
    row, _ = campaign(h, version, request_key=f"export-{uuid4().hex}")
    current = data(
        h.request(
            "POST",
            f"/campaigns/{row['id']}/activate",
            json={"expected_revision": row["revision"]},
        )
    )
    data(
        h.request(
            "POST",
            f"/campaigns/{row['id']}/assign",
            json={
                "expected_revision": current["revision"],
                "employee_ids": [str(h.employees[key].id) for key in who],
            },
        )
    )


@pytest.fixture()
def seeded(exam, monkeypatch):
    from app.core.config import settings
    from app.core.hci_private import seal, unseal
    from sqlalchemy.orm import undefer

    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    h = exam
    # BFT reverses Q4 (test_hci_delivery.source).
    give(h, source(h, code=REVERSED), ["visible", "hidden"])
    submit_open(h, "visible", {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3})  # (6+7+8+8)/4 = 7.25
    submit_open(h, "hidden", {"Q1": 1, "Q2": 2, "Q3": 3})  # blank Q4: (1+2+3)/3 = 2.0
    # The second test has no reversed item and allows N/A. The shared helper has
    # no option for either, so its frozen forms are adjusted before starting.
    give(h, source(h, code=NO_REVERSE), ["visible", "hidden"])
    with h.factory() as db:
        for row in db.scalars(
            select(HciAssignment)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .options(undefer(HciAssignment.encrypted_form))
            .where(HciCampaign.instrument_code == NO_REVERSE)
        ):
            packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
            packet["rules"]["dimensions"][0]["reverse_ids"] = []
            for item in packet["items"]:
                item["allow_na"] = True
                item["section"] = "Synthetic section"
            packet["items"][0]["prompt"] = "=1+1 is a statement"
            row.encrypted_form = seal(packet, row.company_id, row.id, "form")
        db.commit()
    submit_pending(h, "visible", {"Q1": 9, "Q2": 9, "Q3": 6, "Q4": "na"})  # 24/3 = 8.0
    monkeypatch.setattr("app.database.session.get_sessionmaker", lambda: h.factory)
    return h


def submit_pending(h, who, answers):
    """Like ``submit_open``, but for the person's one unanswered paper."""
    from test_assessment_survey import employee_headers

    headers, base = employee_headers(h, who), "/api/v1/hci/me/assignments"
    row = next(r for r in data(h.client.get(base, headers=headers)) if r["status"] == "assigned")
    started = data(
        h.client.post(
            f"{base}/{row['id']}/start",
            headers=headers,
            json={"expected_revision": row["revision"], "consent": True},
        )
    )
    data(
        h.client.post(
            f"{base}/{row['id']}/submit",
            headers=headers,
            json={"expected_revision": started["revision"], "answers": answers},
        )
    )
    return row["id"]


def snapshot(h):
    """Row count and every updated_at of every table."""
    with h.factory() as db:
        output = {}
        for table in Base.metadata.sorted_tables:
            stamps = (
                sorted(str(v) for v in db.scalars(select(table.c.updated_at)))
                if "updated_at" in table.c
                else []
            )
            output[table.name] = (db.scalar(select(func.count()).select_from(table)), stamps)
        return output


def rows(book, sheet):
    values = list(book[sheet].iter_rows(values_only=True))
    return [dict(zip(values[0], row)) for row in values[1:]]


def run(tmp_path, *extra, name="out.xlsx", since=SINCE):
    out = tmp_path / name
    code = export.main(["--since", since, "--out", str(out), *extra])
    return code, load_workbook(out) if out.exists() else None


def test_workbook_scores_and_unchanged_database(seeded, tmp_path, capsys):
    h = seeded
    before = snapshot(h)
    code, book = run(tmp_path)
    assert code == 0
    assert snapshot(h) == before
    assert book.sheetnames == ["Answers", "Scores", "Wide", "Coverage", "Notes"]
    assert all(sheet.freeze_panes == "A2" for sheet in book)
    assert {cell.font.name for sheet in book for row in sheet for cell in row} == {"Arial"}

    answers = {
        (r["Employee code"], r["Test code"], r["Question ID"]): r for r in rows(book, "Answers")
    }
    assert len(answers) == 12  # three attempts of four questions
    reverse = answers["visible", REVERSED, "Q4"]
    assert (reverse["Raw answer"], reverse["Reverse-scored"], reverse["Scored value"]) == (
        3, "yes", 8,
    )
    assert reverse["Employee name"] == "Fixture visible"
    assert reverse["Primary team"] == "Fixture team" and reverse["Job title"] == "Engineer"
    assert reverse["Question text (English)"] == "Synthetic statement 4"
    assert reverse["Language taken"] == "en" and reverse["Attempt number"] == 1
    plain = answers["visible", REVERSED, "Q1"]
    assert (plain["Raw answer"], plain["Reverse-scored"], plain["Scored value"]) == (6, "no", 6)
    blank = answers["hidden", REVERSED, "Q4"]
    assert blank["Raw answer"] is None and blank["Scored value"] is None
    skipped = answers["visible", NO_REVERSE, "Q4"]
    assert (skipped["Raw answer"], skipped["Reverse-scored"], skipped["Scored value"]) == (
        "N/A", "no", None,
    )
    assert skipped["Section"] == "Synthetic section"
    formula = next(c for row in book["Answers"] for c in row if c.value == "=1+1 is a statement")
    assert formula.data_type == "s"

    scores = {(r["Employee code"], r["Test code"]): r for r in rows(book, "Scores")}
    assert {
        key: (r["Dimension"], r["Score"], r["Valid answers"], r["N/A or blank answers"])
        for key, r in scores.items()
    } == {
        ("visible", REVERSED): ("Orientation", 7.3, 4, 0),
        ("hidden", REVERSED): ("Orientation", 2, 3, 1),
        ("visible", NO_REVERSE): ("Orientation", 8, 3, 1),
    }
    # The same numbers as the function behind the HR People tab.
    with h.factory() as db:
        live = db.scalars(select(HciAssignment).where(HciAssignment.status == "submitted")).all()
        shown = _with_sections(db, h.company_id, [{"track": "open", "_live": r} for r in live])
    assert sorted(s["score"] for r in shown for s in r["sections"]) == sorted(
        r["Score"] for r in scores.values()
    )

    wide = {r["Employee code"]: r for r in rows(book, "Wide")}
    assert wide["visible"][f"{REVERSED}: Orientation"] == 7.3
    assert wide["visible"][f"{NO_REVERSE}: Orientation"] == 8
    assert wide["hidden"][f"{NO_REVERSE}: Orientation"] is None
    coverage = {r["Test code"]: list(r.values())[2:] for r in rows(book, "Coverage")}
    assert coverage == {REVERSED: [2, 2, 2, 2], NO_REVERSE: [2, 1, 1, 1]}
    notes = {r["Item"]: r["Value"] for r in rows(book, "Notes")}
    assert export.CONFIDENTIAL in notes.values() and notes["Submitted from"] == SINCE
    assert notes["Rows on Answers"] == 12 and notes["Rows on Scores"] == 3

    printed = "".join(capsys.readouterr())
    assert printed == (
        "Attempts: 3, people: 2, answer rows: 12, score rows: 3, unreadable attempts: 0\n"
    )


def test_repeat_attempts_are_all_listed_and_wide_uses_the_latest(seeded, tmp_path):
    h = seeded
    with h.factory() as db:
        version = db.scalar(
            select(HciContentVersion.id)
            .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
            .where(HciInstrument.code == REVERSED)
        )
    # Move the first attempt back, then answer the same test again.
    with h.factory() as db:
        first = db.scalar(
            select(HciAssignment)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .where(
                HciCampaign.instrument_code == REVERSED,
                HciAssignment.employee_id == h.employees["visible"].id,
            )
        )
        first.submitted_at = datetime.now(UTC) - timedelta(hours=1)
        db.commit()
    give(h, {"id": str(version)}, ["visible"])
    submit_pending(h, "visible", {"Q1": 10, "Q2": 10, "Q3": 10, "Q4": 1})
    code, book = run(tmp_path, "--codes", REVERSED.lower())
    assert code == 0
    mine = [r for r in rows(book, "Scores") if r["Employee code"] == "visible"]
    assert [r["Score"] for r in mine] == [7.3, 10]
    assert {r["Test code"] for r in rows(book, "Answers")} == {REVERSED}
    wide = {r["Employee code"]: r for r in rows(book, "Wide")}
    assert wide["visible"][f"{REVERSED}: Orientation"] == 10


def test_unreadable_attempt_is_listed_by_type_only(seeded, tmp_path, capsys):
    h = seeded
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment).where(
                HciAssignment.employee_id == h.employees["hidden"].id,
                HciAssignment.status == "submitted",
            )
        )
        row.encrypted_answers = "hci:assessor:v1:damaged"
        db.commit()
        damaged = str(row.id)
    code, book = run(tmp_path)
    assert code == 2
    assert [list(r.values()) for r in rows(book, "Errors")] == [[damaged, "RuntimeError"]]
    assert len(rows(book, "Answers")) == 8
    assert "damaged" not in "".join(capsys.readouterr())


def test_scope_excludes_survey_candidates_and_other_dates(seeded, tmp_path):
    h = seeded
    until = (datetime.now(ZoneInfo("Africa/Cairo")).date() - timedelta(days=1)).isoformat()
    code, book = run(tmp_path, "--until", until, name="dates.xlsx")
    assert code == 0 and rows(book, "Answers") == []
    with h.factory() as db:
        db.scalar(
            select(HciInstrument).where(HciInstrument.code == NO_REVERSE)
        ).assessment_kind = "staff_survey"
        db.get(Employee, UUID(str(h.employees["hidden"].id))).status = "candidate"
        db.commit()
    code, book = run(tmp_path)
    assert code == 0
    assert {(r["Employee code"], r["Test code"]) for r in rows(book, "Answers")} == {
        ("visible", REVERSED)
    }


def test_refuses_repository_paths_and_existing_files(seeded, tmp_path):
    root = Path(export.__file__).resolve().parents[2]
    inside = root / "backend" / "answers.xlsx"
    assert export.main(["--since", SINCE, "--out", str(inside)]) == 1
    sneaky = tmp_path / ".." / tmp_path.name / "out.xlsx"
    sneaky.write_bytes(b"keep")
    assert export.main(["--since", SINCE, "--out", str(sneaky)]) == 1
    assert sneaky.read_bytes() == b"keep" and not inside.exists()


def test_session_refuses_writes(seeded):
    with seeded.factory() as db:
        export.make_read_only(db)
        with pytest.raises(Exception, match="(?i)read-?only"):
            db.execute(text("update employees set name = 'x'"))
        export.end_read_only(db)
