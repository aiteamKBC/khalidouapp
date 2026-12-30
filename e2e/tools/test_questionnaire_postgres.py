"""Spec 024 on real PostgreSQL: what SQLite cannot show, two connections at once.

1. Two people save the same test for the same audience at the same moment: one
   assignment is made, the other save reports the test as already assigned
   (both have passed the first look before either takes the lock).
2. The same double click (one request key) twice at once: one schedule.
3. Two workers at the opening moment, and two schedules that both reach a
   person: every person has one copy.

Runs in the disposable harness (KHALIDUO_TIME_TEST_DATABASE_URL) or against the
local spec 024 cluster (DATABASE_URL). Any other host or database is refused.
Synthetic people only; everything made here is deleted again.
"""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from itertools import count
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

import pytest
from e2e_port_config import port_layout
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.core.security import create_jwt_token
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import AdminUser, Company, Employee
from app.models.assessments import AssessmentAssignmentRule
from app.models.hci_delivery import HciAssignment
from app.models.questionnaires import AssessmentSchedule
from app.services import assessment_delivery, assessment_test_checks

PEOPLE = 6
EVERYONE = {"include": [{"conditions": [{"type": "everyone"}]}]}


def database_url():
    url = make_url(os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL") or os.environ["DATABASE_URL"])
    assert url.host == "127.0.0.1"
    assert url.port == port_layout()["db"]
    assert url.database.startswith("khaliduo_time_test_")
    return url


@pytest.fixture()
def pg(monkeypatch, tmp_path):
    from app.core.config import settings

    monkeypatch.setattr(settings, "assessments_enabled", True)
    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    monkeypatch.setattr(settings, "hci_content_storage_path", tmp_path / "content")
    engine = create_engine(database_url(), pool_size=10)
    factory = sessionmaker(engine, expire_on_commit=False, autoflush=False)
    company_id = uuid4()
    with factory() as db:
        db.add(Company(id=company_id, name=f"Schedule fixture {company_id.hex[:6]}"))
        db.flush()
        admin = AdminUser(
            company_id=company_id,
            name="Fixture owner",
            email=f"owner-{company_id.hex[:8]}@example.invalid",
            password_hash="unused",
            role="general_admin",
            data_scope="company",
            is_super_admin=True,
            permission_mode="role",
        )
        db.add(admin)
        for index in range(PEOPLE):
            db.add(
                Employee(
                    company_id=company_id,
                    name=f"Synthetic person {index}",
                    email=f"person-{index}-{company_id.hex[:8]}@example.invalid",
                    employee_code=f"SCH-{index}-{company_id.hex[:6]}",
                    status="active",
                )
            )
        db.commit()
        token = create_jwt_token(
            subject=admin.id,
            company_id=company_id,
            token_type="access",
            expires_delta=timedelta(minutes=30),
            extra_claims={"role": admin.role},
        )

    def override():
        with factory() as db:
            yield db

    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = override
    client = TestClient(app)
    headers = {"Authorization": f"Bearer {token}"}

    def api(method, path, **kwargs):
        return client.request(method, "/api/v1" + path, headers=headers, **kwargs)

    try:
        yield SimpleNamespace(api=api, factory=factory, company_id=company_id)
    finally:
        client.close()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)
        with engine.begin() as connection:
            # Local disposable database: the order of deletion does not matter then.
            connection.execute(text("set local session_replication_role = replica"))
            for table in reversed(Base.metadata.sorted_tables):
                if "company_id" in table.c:
                    connection.execute(table.delete().where(table.c.company_id == company_id))
            connection.execute(Company.__table__.delete().where(Company.id == company_id))
        engine.dispose()


def published(pg, code):
    from test_hci_delivery import source

    def request(method, path, actor="owner", **kwargs):
        return pg.api(method, "/hci" + path, **kwargs)

    return source(SimpleNamespace(request=request), code=code)["instrument_id"]


def schedule(instrument_id, key, **changes):
    today = datetime.now(UTC)
    return {
        "name": "Company month",
        "audience": EVERYONE,
        "open_day": 1,
        "open_days": 27,
        "repeat": "every_months",
        "repeat_months": 1,
        "first_month": f"{today.year + 1}-03",
        "tests": [{"instrument_id": instrument_id, "once": False}],
        "confirm_count": PEOPLE,
        "request_key": key,
        **changes,
    }


def at_once(work, times=2):
    with ThreadPoolExecutor(times) as pool:
        return [future.result(60) for future in [pool.submit(work, n) for n in range(times)]]


def meet_before_the_lock(monkeypatch):
    """Both saves reach the instrument lock before either may take it."""
    real, barrier = assessment_test_checks.lock_instruments, Barrier(2)
    calls = count()  # a save takes the lock again later; only the first two calls meet

    def lock(*args, **kwargs):
        if next(calls) < 2:
            barrier.wait(20)
        return real(*args, **kwargs)

    monkeypatch.setattr(assessment_test_checks, "lock_instruments", lock)
    return barrier


def test_two_saves_at_the_same_moment_make_one_assignment(pg, monkeypatch):
    instrument = published(pg, "JS")
    barrier = meet_before_the_lock(monkeypatch)
    responses = at_once(
        lambda n: pg.api(
            "POST", "/assessments/schedules", json=schedule(instrument, f"save-number-{n}")
        )
    )
    assert [response.status_code for response in responses] == [201, 201], [
        response.text for response in responses
    ]
    assert not barrier.broken
    results = [response.json()["data"] for response in responses]
    made = [row for row in results if row["schedule"] is not None]
    refused = [row for row in results if row["schedule"] is None]
    assert len(made) == 1 and len(refused) == 1
    assert [row["instrument_id"] for row in refused[0]["skipped"]] == [instrument]
    with pg.factory() as db:
        assert (
            db.scalar(
                select(func.count())
                .select_from(AssessmentAssignmentRule)
                .where(AssessmentAssignmentRule.company_id == pg.company_id)
            )
            == 1
        )


def test_the_same_save_twice_at_once_makes_one_schedule(pg):
    instrument = published(pg, "SS")
    responses = at_once(
        lambda n: pg.api(
            "POST", "/assessments/schedules", json=schedule(instrument, "one-double-click")
        ),
        4,
    )
    # A loser of the race may be told to retry; it never makes a second one.
    assert {response.status_code for response in responses} <= {201, 409}, [
        response.text for response in responses
    ]
    assert any(response.status_code == 201 for response in responses)
    with pg.factory() as db:
        for model in (AssessmentSchedule, AssessmentAssignmentRule):
            total = select(func.count()).select_from(model)
            assert db.scalar(total.where(model.company_id == pg.company_id)) == 1


def test_two_workers_at_the_opening_give_one_copy_each(pg):
    first, second = published(pg, "JS"), published(pg, "SS")
    for number, audience in enumerate((EVERYONE, None)):
        if audience is None:
            with pg.factory() as db:
                ids = db.scalars(
                    select(Employee.id).where(Employee.company_id == pg.company_id)
                ).all()
            audience = {
                "include": [
                    {"conditions": [{"type": "people", "employee_ids": [str(i) for i in ids]}]}
                ]
            }
        body = schedule(first, f"two-workers-{number}", audience=audience)
        body["tests"].append({"instrument_id": second, "once": False})
        response = pg.api("POST", "/assessments/schedules", json=body)
        assert response.status_code == 201, response.text
        assert len(response.json()["data"]["schedule"]["tests"]) == 2
    opening = datetime(datetime.now(UTC).year + 1, 3, 2, 12, tzinfo=UTC)

    def work(_):
        granted = 0
        for _ in range(4):
            with pg.factory() as db:
                outcome = assessment_delivery.maintain(db, pg.company_id, opening, limit=50)
                db.commit()
                granted += outcome["granted"]
        return granted

    at_once(work, 3)
    with pg.factory() as db:
        copies = db.execute(
            select(HciAssignment.employee_id, func.count())
            .where(HciAssignment.company_id == pg.company_id)
            .group_by(HciAssignment.employee_id)
        ).all()
        # Two tests, one copy of each, whichever schedule or worker came first.
        assert len(copies) == PEOPLE and {number for _, number in copies} == {2}
