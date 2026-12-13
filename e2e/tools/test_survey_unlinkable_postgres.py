"""Spec 013 review fix: survey answers cannot be re-linked on PostgreSQL.

Each submission writes the participation flag and the held answers in one
transaction (as ``assessment_survey.submit`` does). Closing moves the answers
into ``assessment_survey_responses``. This fails if a stored response can be
paired with a participation row by transaction id (xmin) or by physical /
insertion order (ctid).
"""

import os
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, undefer

from app.core.hci_private import seal, unseal
from app.models import Company, Employee
from app.models.assessments import (
    AssessmentSurveyParticipation,
    AssessmentSurveyPendingResponse,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.services import assessment_survey

RESPONDENTS = 8


def test_moved_survey_answers_share_no_xmin_and_no_order_with_participation():
    url = make_url(os.environ["KHALIDUO_TIME_TEST_DATABASE_URL"])
    assert url.host == "127.0.0.1" and url.port == 55432
    assert url.database.startswith("khaliduo_time_test_")
    engine = create_engine(url)
    company_id, window_id = uuid4(), uuid4()
    people = [uuid4() for _ in range(RESPONDENTS)]
    try:
        with Session(engine) as db:
            db.add(Company(id=company_id, name="Survey unlinkability fixture", status="active"))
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

        # One transaction per respondent, exactly like submit(): flag + held answers.
        for index, person in enumerate(people):
            with Session(engine) as db:
                db.add(
                    AssessmentSurveyParticipation(
                        company_id=company_id, window_id=window_id, employee_id=person
                    )
                )
                held_id = uuid4()
                db.add(
                    AssessmentSurveyPendingResponse(
                        id=held_id,
                        company_id=company_id,
                        window_id=window_id,
                        team_id=None,
                        encrypted_answers=seal(
                            {"answers": {"JS": {"Q1": index}}, "scores": {}},
                            company_id,
                            held_id,
                            assessment_survey.SEALED_PURPOSE,
                        ),
                    )
                )
                db.commit()

        # While open, the held rows DO pair with flags by xmin: that is why they
        # never stay. Close the window and move them.
        with Session(engine) as db:
            row = db.scalar(
                select(AssessmentSurveyWindow)
                .where(AssessmentSurveyWindow.id == window_id)
                .with_for_update()
            )
            row.status = "closed"
            assert assessment_survey.move_pending(db, row) == RESPONDENTS
            db.commit()

        with engine.connect() as connection:
            flags = connection.execute(
                text(
                    "select employee_id, xmin::text as tx, ctid from assessment_survey_participation "
                    "where window_id = :window order by ctid"
                ),
                {"window": window_id},
            ).all()
            responses = connection.execute(
                text(
                    "select id, xmin::text as tx, ctid from assessment_survey_responses "
                    "where window_id = :window order by ctid"
                ),
                {"window": window_id},
            ).all()
            waiting = connection.scalar(
                text(
                    "select count(*) from assessment_survey_pending_responses "
                    "where window_id = :window"
                ),
                {"window": window_id},
            )
        assert waiting == 0
        assert len(flags) == len(responses) == RESPONDENTS

        # 1. xmin: every response comes from the single closing transaction,
        #    which wrote no participation row.
        response_tx = {row.tx for row in responses}
        assert len(response_tx) == 1
        assert not response_tx & {row.tx for row in flags}
        assert len({row.tx for row in flags}) == RESPONDENTS

        # 2. order: decrypt to learn who wrote each stored response (only the
        #    test knows), then check the physical order is not submission order.
        with Session(engine) as db:
            by_id = {
                row.id: unseal(
                    row.encrypted_answers, company_id, row.id, assessment_survey.SEALED_PURPOSE
                )["answers"]["JS"]["Q1"]
                for row in db.scalars(
                    select(AssessmentSurveyResponse)
                    .options(undefer(AssessmentSurveyResponse.encrypted_answers))
                    .where(AssessmentSurveyResponse.window_id == window_id)
                )
            }
        stored_order = [by_id[row.id] for row in responses]
        flag_order = [people.index(row.employee_id) for row in flags]
        assert sorted(stored_order) == list(range(RESPONDENTS))
        # A shuffle of 8 equals the submission order with probability 1/40320.
        assert stored_order != flag_order, "responses kept the participation order"
    finally:
        with engine.begin() as connection:
            for table in (
                "assessment_survey_responses",
                "assessment_survey_pending_responses",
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
