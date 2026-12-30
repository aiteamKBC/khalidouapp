"""Verify HTTP ledger regressions on a migrated disposable loopback PostgreSQL DB."""

import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.models import Company, Employee

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "scripts"))
from e2e_port_config import port_layout

url = make_url(settings.database_url)
if url.host != "127.0.0.1" or url.port != port_layout()["db"] or url.database != "khaliduo_e2e":
    raise SystemExit(
        "PostgreSQL contract tests require the isolated local test cluster"
    )
name = "khaliduo_time_test_" + uuid4().hex
admin = create_engine(
    url.set(database="postgres"), isolation_level="AUTOCOMMIT", poolclass=NullPool
)
created = False
try:
    with admin.connect() as connection:
        connection.exec_driver_sql(f'CREATE DATABASE "{name}"')
        created = True
    test_url = url.set(database=name).render_as_string(hide_password=False)
    env = dict(
        os.environ,
        DATABASE_URL=test_url,
        KHALIDUO_TIME_TEST_DATABASE_URL=test_url,
        APP_ENV="testing",
        PYTHONPATH=os.pathsep.join(
            [str(root / "backend"), str(root / "backend/tests")]
        ),
    )
    for revision in ["20261026_000064", "head"]:
        subprocess.run(
            [
                sys.executable,
                "-m",
                "alembic",
                "-c",
                str(root / "e2e/.runtime/alembic.ini"),
                "upgrade",
                revision,
            ],
            cwd=root / "e2e/.runtime",
            env=env,
            check=True,
        )
    # Check HCI downgrade/re-upgrade against a real legacy HR identity.
    migrated = create_engine(test_url, poolclass=NullPool)
    legacy_company, legacy_employee = uuid4(), uuid4()
    with migrated.begin() as connection:
        connection.execute(
            Company.__table__.insert().values(
                id=legacy_company,
                name="HCI migration preservation fixture",
                status="active",
            )
        )
        connection.execute(
            Employee.__table__.insert().values(
                id=legacy_employee,
                company_id=legacy_company,
                name="HCI migration fixture",
                email="hci-migration@example.invalid",
                employee_code="HCI-MIGRATION",
                status="active",
            )
        )
    for direction, revision in [("downgrade", "20261129_000067"), ("upgrade", "head")]:
        subprocess.run(
            [
                sys.executable,
                "-m",
                "alembic",
                "-c",
                str(root / "e2e/.runtime/alembic.ini"),
                direction,
                revision,
            ],
            cwd=root / "e2e/.runtime",
            env=env,
            check=True,
        )
    with migrated.begin() as connection:
        preserved = connection.execute(
            select(Employee.name, Employee.employee_code, Employee.status).where(
                Employee.id == legacy_employee
            )
        ).one()
        assert tuple(preserved) == ("HCI migration fixture", "HCI-MIGRATION", "active")
        connection.execute(
            Employee.__table__.delete().where(Employee.id == legacy_employee)
        )
        connection.execute(
            Company.__table__.delete().where(Company.id == legacy_company)
        )
    migrated.dispose()
    subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            *(
                [str(root / "backend/tests/test_admin_refresh_retry.py"),
                 str(root / "e2e/tools/test_admin_refresh_postgres.py"), "-q"]
                if "--auth-refresh-only" in sys.argv
                else [str(root / "e2e/tools/test_auction_houses_postgres.py"),
                      str(root / "e2e/tools/test_auction_houses_migrations.py"),
                      str(root / "e2e/tools/test_old_task_removal.py"),
                      str(root / "e2e/tools/test_code_change_figures.py"),
                      str(root / "e2e/tools/test_drop_old_tasks_migration.py"), "-q"]
                if "--auction-houses-only" in sys.argv
                else [
                    str(root / "backend/tests/test_time_http_flow.py"),
                    str(root / "backend/tests/test_heartbeat_evidence.py"),
                    str(root / "backend/tests/test_task_history_cache.py"),
                    "-q",
                    str(root / "backend/tests/test_hci_foundation.py"),
                    str(root / "backend/tests/test_hci_profiles.py"),
                    str(root / "backend/tests/test_hci_workspace.py"),
                    str(root / "backend/tests/test_hci_content.py"),
                    str(root / "backend/tests/test_hci_delivery.py"),
                    str(root / "backend/tests/test_hci_privacy.py"),
                    str(root / "backend/tests/test_hci_forms.py"),
                    str(root / "backend/tests/test_hci_recurring.py"),
                    str(root / "backend/tests/test_hci_governance.py"),
                    str(root / "backend/tests/test_hci_analytics.py"),
                    str(root / "backend/tests/test_hci_planning.py"),
                    str(root / "backend/tests/test_hci_media.py"),
                    str(root / "backend/tests/test_hci_development.py"),
                    str(root / "backend/tests/test_hci_item_eligibility.py"),
                    str(root / "backend/tests/test_hci_technical_bank.py"),
                    str(root / "e2e/tools/test_hci_postgres_concurrency.py"),
                    str(root / "e2e/tools/test_screenshot_retention_postgres.py"),
                    str(root / "e2e/tools/test_survey_storage_postgres.py"),
                    str(root / "backend/tests/test_old_tracker_addresses.py"),
                    str(root / "backend/tests/test_admin_refresh_retry.py"),
                    str(root / "e2e/tools/test_admin_refresh_postgres.py"),
                    str(root / "e2e/tools/test_auction_houses_postgres.py"),
                    str(root / "e2e/tools/test_auction_houses_migrations.py"),
                    str(root / "e2e/tools/test_old_task_removal.py"),
                    str(root / "e2e/tools/test_code_change_figures.py"),
                    str(root / "e2e/tools/test_drop_old_tasks_migration.py"),
                ]
            ),
            "--tb=short",
            "--junitxml="
            + os.environ.get(
                "KHALIDUO_PG_REPORT", str(root / "e2e/.runtime/postgres-http.xml")
            ),
        ],
        cwd=root / "e2e/.runtime",
        env=env,
        check=True,
    )
finally:
    if created:
        with admin.connect() as connection:
            connection.exec_driver_sql(f'DROP DATABASE "{name}" WITH (FORCE)')
    admin.dispose()
