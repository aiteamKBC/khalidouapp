"""Exercise the actual retention migration on the disposable PostgreSQL DB."""

import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from e2e_port_config import port_layout

from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from app.models import Company, TrackingSettings


def test_postgres_retention_migration_normalizes_90_days_and_enforces_30():
    url = make_url(os.environ["KHALIDUO_TIME_TEST_DATABASE_URL"])
    assert url.host == "127.0.0.1" and url.port == port_layout()["db"]
    assert url.database.startswith("khaliduo_time_test_")
    root = Path(__file__).resolve().parents[2]
    engine = create_engine(url)
    company_id = uuid4()
    with engine.begin() as connection:
        connection.execute(Company.__table__.insert().values(
            id=company_id, name="Retention migration fixture", status="active"))
        connection.execute(TrackingSettings.__table__.insert().values(
            company_id=company_id, screenshot_retention_days=30))

    def migrate(direction, revision):
        subprocess.run([sys.executable, "-m", "alembic", "-c",
            str(root / "e2e/.runtime/alembic.ini"), direction, revision],
            cwd=root / "e2e/.runtime", check=True)

    try:
        migrate("downgrade", "20261209_000075")
        with engine.begin() as connection:
            connection.execute(TrackingSettings.__table__.update().where(
                TrackingSettings.company_id == company_id).values(screenshot_retention_days=90))
        migrate("upgrade", "head")
        with engine.begin() as connection:
            assert connection.scalar(select(TrackingSettings.screenshot_retention_days).where(
                TrackingSettings.company_id == company_id)) == 30
            import pytest
            with pytest.raises(IntegrityError), connection.begin_nested():
                connection.execute(TrackingSettings.__table__.update().where(
                    TrackingSettings.company_id == company_id).values(screenshot_retention_days=90))
    finally:
        migrate("upgrade", "head")
        with engine.begin() as connection:
            connection.execute(TrackingSettings.__table__.delete().where(TrackingSettings.company_id == company_id))
            connection.execute(Company.__table__.delete().where(Company.id == company_id))
        engine.dispose()
