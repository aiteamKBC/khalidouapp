"""Loader for papers not yet in the database: dry run, safety refusals, local apply.

Synthetic documents in a temporary folder only.
"""

import importlib.util
import json
from pathlib import Path

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from test_assessment_import import KEY_MARKER, docx, key_table, objective_paper

QUESTION_MARKER = "Synthetic question 1"


def loader():
    path = Path(__file__).resolve().parents[2] / "scripts/operations/load_assessment_papers.py"
    spec = importlib.util.spec_from_file_location("load_assessment_papers", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture()
def papers(tmp_path):
    folder = tmp_path / "papers"
    (folder / "Reasoning").mkdir(parents=True)
    (folder / "Reasoning/LOG - Synthetic logic.docx").write_bytes(docx(objective_paper()))
    restricted = folder / "Reasoning/Assessor Materials - Restrict Access"
    restricted.mkdir()
    (restricted / "LOG - Synthetic logic assessor.docx").write_bytes(
        docx(["Assessor"], [key_table()])
    )
    (folder / "MEMO - Not a paper.docx").write_bytes(docx(["Just a memo"]))
    return folder


def run(module, argv, env_file, capsys):
    code = module.main(argv, env_file=env_file)
    return code, json.loads(capsys.readouterr().out)


def test_dry_run_prints_counts_and_never_question_or_key_text(papers, tmp_path, capsys):
    module = loader()
    code, result = run(module, [str(papers)], tmp_path / "missing.env", capsys)
    assert code == 0
    assert result["apply"] is False and result["published"] == 0
    assert result["papers"] == 2 and result["items"] == 3 and result["keys"] == 3
    by_code = {row["code"]: row for row in result["details"]}
    assert by_code["LOG"]["has_key_document"] is True
    assert by_code["MEMO"]["items"] == 0 and by_code["MEMO"]["problems"]
    printed = json.dumps(result, ensure_ascii=False)
    for secret in (KEY_MARKER, QUESTION_MARKER, "سؤال", "three", "Synthetic logic paper"):
        assert secret not in printed


def test_refuses_remote_urls_env_database_and_folders_inside_the_repository(
    papers, tmp_path, capsys
):
    module = loader()
    env_file = tmp_path / ".env"
    env_file.write_text('DATABASE_URL="postgresql+psycopg://user:pw@127.0.0.1:5432/khaliduo"\n')
    refused = [
        [str(papers), "--apply"],
        [
            str(papers),
            "--apply",
            "--database-url",
            "postgresql+psycopg://u:p@db.example.com:5432/x",
        ],
        [str(papers), "--database-url", "postgresql+psycopg://user:other@localhost:5432/khaliduo"],
        [str(papers), "--database-url", "postgresql://user:pw@127.0.0.1:5432/khaliduo"],
        [str(papers), "--database-url", "sqlite:///:memory:"],
        [str(Path(module.__file__).parent)],
    ]
    for argv in refused:
        code, result = run(module, argv, env_file, capsys)
        assert code == 2 and result["status"] == "refused", argv
        assert "pw@" not in result["message"] and "khaliduo" not in result["message"]


def test_apply_writes_drafts_to_a_local_database_and_skips_existing(papers, tmp_path, capsys):
    from app.database.base import Base
    from app.models import AdminUser, Company
    from app.models.hci_content import HciContentVersion, HciInstrument
    from app.services.assessment_bank import read_key_package

    url = f"sqlite:///{(tmp_path / 'local.db').as_posix()}"
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        company = Company(name="Synthetic company")
        db.add(company)
        db.flush()
        hr = AdminUser(
            company_id=company.id,
            name="Synthetic HR",
            email="hr@example.invalid",
            password_hash="unused",
            role="hr",
            data_scope="company",
            permission_mode="role",
            status="active",
        )
        db.add(hr)
        db.commit()
    module = loader()
    argv = [
        str(papers),
        "--apply",
        "--database-url",
        url,
        "--company-id",
        str(company.id),
        "--admin-email",
        "hr@example.invalid",
    ]
    code, result = run(module, argv, tmp_path / "missing.env", capsys)
    assert code == 0, result
    assert result["loaded_drafts"] == 1 and result["skipped"] == 1 and result["failed"] == 0
    assert KEY_MARKER not in json.dumps(result)
    with factory() as db:
        instrument = db.scalar(select(HciInstrument).where(HciInstrument.code == "LOG"))
        assert instrument.author_admin_user_id == hr.id and instrument.track == "exam"
        version = db.scalar(
            select(HciContentVersion).where(HciContentVersion.instrument_id == instrument.id)
        )
        assert version.status == "draft" and version.item_count == 3
        keys = read_key_package(db, company.id, version.id)
        assert {k["item_id"]: k["answer"] for k in keys["answer_keys"]} == {
            "LOG01": "B",
            "LOG02": "C",
            "LOG03": "A",
        }
    code, again = run(module, argv, tmp_path / "missing.env", capsys)
    assert again["loaded_drafts"] == 0 and again["skipped"] == 2
    assert {row["code"]: row["already_in_database"] for row in again["details"]}["LOG"] is True
    engine.dispose()
