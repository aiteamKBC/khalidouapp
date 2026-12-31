"""Owner decision 13 Dec 2026: what the staff-survey storage still guarantees on PostgreSQL.

Survey results are live now, so the holding table and the shuffle at closing
are gone. REMOVED guarantee: a stored response can no longer be kept from being
paired with a participation flag by insertion order or commit timing (the old
``test_survey_unlinkable_postgres.py`` checked that every response shared one
closing transaction id and a shuffled physical order). Anyone with database
access who can see transaction ids or timing can now try to pair them; the
notice tells employees that with few answers a response may be recognisable.

What still holds, and is checked here against a real migrated database by
calling ``assessment_survey.submit`` itself:

1. The participation flag and the response are written by different
   transactions (different xmin); no response shares a transaction with any
   flag.
2. ``assessment_survey_responses`` has no employee, device, IP, session,
   participation or timestamp column; ``assessment_survey_participation`` has
   no response reference and no timestamp; the holding table is gone.
3. If the response cannot be saved, the flag is removed again (no flag
   without an answer), the employee gets SURVEY_NOT_SAVED and can retry; a
   second answer is refused with 409.
"""

import os
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from e2e_port_config import port_layout
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import survey_anonymity
from app.models import Company, Employee
from app.models.assessments import AssessmentSurveyResponse, AssessmentSurveyWindow
from app.schemas.assessments import SurveySubmit
from app.services import assessment_survey, hci_configuration

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from e2e_port_config import port_layout  # noqa: E402

RESPONDENTS = 6
FORBIDDEN_RESPONSE_COLUMNS = {
    "employee_id",
    "employee_code",
    "email",
    "name",
    "device_id",
    "ip",
    "ip_address",
    "user_agent",
    "session_id",
    "participation_id",
    "created_at",
    "updated_at",
    "submitted_at",
}


def columns(connection, table: str) -> set[str]:
    return set(
        connection.execute(
            text(
                "select column_name from information_schema.columns "
                "where table_schema = current_schema() and table_name = :table"
            ),
            {"table": table},
        ).scalars()
    )


@pytest.fixture()
def scoring(monkeypatch):
    """One synthetic section; the real submit path writes the rows."""
    version = SimpleNamespace(id=uuid4(), items=[])
    monkeypatch.setattr(
        assessment_survey, "_versions", lambda db, row: [({"instrument_code": "JS"}, version)]
    )
    monkeypatch.setattr(assessment_survey, "validate_answers", lambda items, values: None)
    monkeypatch.setattr(
        assessment_survey,
        "score_dimensions",
        lambda items, values, rules: {"dimensions": {"Orientation": {"score": values["Q1"]}}},
    )
    monkeypatch.setattr(hci_configuration, "source_rules", lambda *args, **kwargs: {})


def test_flag_and_response_use_separate_transactions_and_columns_stay_unlinkable(
    scoring, monkeypatch
):
    url = make_url(os.environ["KHALIDUO_TIME_TEST_DATABASE_URL"])
    assert url.host == "127.0.0.1" and url.port == port_layout()["db"]
    assert url.database.startswith("khaliduo_time_test_")
    engine = create_engine(url)
    company_id, window_id = uuid4(), uuid4()
    people = [uuid4() for _ in range(RESPONDENTS + 1)]
    try:
        with Session(engine) as db:
            db.add(Company(id=company_id, name="Survey storage fixture", status="active"))
            db.flush()
            for index, person in enumerate(people):
                db.add(
                    Employee(
                        id=person,
                        company_id=company_id,
                        name=f"Synthetic respondent {index}",
                        email=f"survey-{index}-{person.hex[:6]}@example.invalid",
                        employee_code=f"SRV-{person.hex[:8]}",
                        status="active",
                    )
                )
            now = datetime.now(UTC)
            db.add(
                AssessmentSurveyWindow(
                    id=window_id,
                    company_id=company_id,
                    kind=assessment_survey.KIND,
                    period=date(2030, 3, 1),
                    opens_at=now - timedelta(days=1),
                    closes_at=now + timedelta(days=1),
                    version_snapshot=[],
                    notice_text="",
                    status="open",
                )
            )
            db.commit()

        def submit(person, score):
            with Session(engine) as db:
                employee = db.get(Employee, person)
                return assessment_survey.submit(
                    db, employee, SurveySubmit(answers={"JS": {"Q1": score}})
                )

        for index, person in enumerate(people[:RESPONDENTS]):
            assert submit(person, index + 1) == {"answered": True}

        # A second answer from the same person is refused.
        with pytest.raises(ApiError) as again:
            submit(people[0], 5)
        assert again.value.status_code == 409

        # The response cannot be saved (foreign-key failure): the flag goes too.
        last = people[RESPONDENTS]
        real = AssessmentSurveyResponse

        def broken(**values):
            return real(**{**values, "window_id": uuid4()})

        monkeypatch.setattr(assessment_survey, "AssessmentSurveyResponse", broken)
        with pytest.raises(ApiError) as failed:
            submit(last, 9)
        assert failed.value.code == "SURVEY_NOT_SAVED" and failed.value.status_code == 503
        with engine.connect() as connection:
            assert (
                connection.scalar(
                    text(
                        "select count(*) from assessment_survey_participation "
                        "where window_id = :window and employee_id = :person"
                    ),
                    {"window": window_id, "person": last},
                )
                == 0
            )
        # ...and the employee can retry.
        monkeypatch.setattr(assessment_survey, "AssessmentSurveyResponse", real)
        assert submit(last, 9) == {"answered": True}

        with engine.connect() as connection:
            flags = connection.execute(
                text(
                    "select xmin::text as tx from assessment_survey_participation "
                    "where window_id = :window"
                ),
                {"window": window_id},
            ).all()
            responses = connection.execute(
                text(
                    "select xmin::text as tx from assessment_survey_responses "
                    "where window_id = :window"
                ),
                {"window": window_id},
            ).all()
            response_columns = columns(connection, "assessment_survey_responses")
            flag_columns = columns(connection, "assessment_survey_participation")
            holding = connection.scalar(
                text("select to_regclass('assessment_survey_pending_responses')")
            )
        assert len(flags) == len(responses) == RESPONDENTS + 1

        # 1. Different transactions: no response was written by a transaction that
        #    wrote a flag, and each answer committed on its own.
        flag_tx = {row.tx for row in flags}
        response_tx = {row.tx for row in responses}
        assert not flag_tx & response_tx
        assert len(response_tx) == RESPONDENTS + 1 and len(flag_tx) == RESPONDENTS + 1

        # 2. Column sets: nothing on either table links one to the other or to a time.
        assert response_columns == set(survey_anonymity.RESPONSE_COLUMNS)
        assert not response_columns & FORBIDDEN_RESPONSE_COLUMNS
        assert flag_columns == set(survey_anonymity.PARTICIPATION_COLUMNS)
        assert not flag_columns & {
            "response_id",
            "created_at",
            "updated_at",
            "submitted_at",
            "answered_at",
        }
        assert holding is None  # the holding table was dropped (migration 000082)

        # Every stored response still opens with its own id and holds only scores.
        with Session(engine) as db:
            stored = assessment_survey.scored_responses(db, company_id, window_id)
        assert sorted(scores["JS:Orientation"] for _, scores in stored) == [
            1,
            2,
            3,
            4,
            5,
            6,
            9,
        ]
        assert all(team is None for team, _ in stored)
    finally:
        with engine.begin() as connection:
            for table in (
                "assessment_survey_readings",
                "assessment_survey_responses",
                "assessment_survey_participation",
            ):
                connection.execute(
                    text(f"delete from {table} where window_id = :window"), {"window": window_id}
                )
            connection.execute(
                text("delete from assessment_survey_windows where id = :window"),
                {"window": window_id},
            )
            connection.execute(
                text("delete from employees where company_id = :company"), {"company": company_id}
            )
            connection.execute(
                text("delete from companies where id = :company"), {"company": company_id}
            )
        engine.dispose()
