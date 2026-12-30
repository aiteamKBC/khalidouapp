from app.database.base import Base
from app import models  # noqa: F401


def test_initial_schema_tables_are_registered() -> None:
    expected_tables = {
        "companies",
        "admin_users",
        "employees",
        "devices",
        "work_sessions",
        "activity_events",
        "screenshots",
        "tracking_settings",
        "enrollment_codes",
        "tasks",
        "admin_refresh_tokens",
        "admin_password_reset_tokens",
        "device_tokens",
        "teams",
        "team_members",
        "team_owners",
    }

    assert expected_tables.issubset(set(Base.metadata.tables))
    assert "requires_review" not in Base.metadata.tables["tasks"].c


def test_the_old_projects_system_is_not_in_the_models() -> None:
    gone = {"projects", "task_workflow_requests", "task_collaborators", "task_deliveries", "task_bids"}
    assert not gone & set(Base.metadata.tables)
    for table in ("tasks", "work_sessions", "screenshots", "meeting_records"):
        assert "project_id" not in Base.metadata.tables[table].c, table
