"""Storing a day's first attendance row when several requests want to store it at once.

The portal, the tracker, the dashboard and payroll all create the row of a day on demand, and there is
one per employee and day. Looking for it first and inserting it afterwards leaves a gap in which
another request can insert the same one, so the insert itself has to accept that.
"""

from collections.abc import Sequence
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, make_transient_to_detached

from app.models import (
    AttendanceCorrection,
    DailyAttendance,
    LeaveRequest,
    MeetingRecord,
    OvertimeRecord,
    TimeAdjustmentRequest,
    WorkSession,
)

# Well below the number of parameters one PostgreSQL statement may have (65,535).
ROWS_PER_INSERT = 500

DAY_INPUTS = (
    AttendanceCorrection,
    LeaveRequest,
    MeetingRecord,
    OvertimeRecord,
    TimeAdjustmentRequest,
    WorkSession,
)


def insert_new_days(db: Session, rows: Sequence[DailyAttendance]) -> set[tuple[UUID, date]]:
    """Insert ``rows``, none of which was in the database when it was looked for. Returns the
    (employee, day) pairs that another request stored first; those of ours are not stored.

    PostgreSQL makes the insert wait while another transaction is still storing the same day. If that
    one commits, ours does nothing and the committed row can be read from here on. If it is rolled
    back, ours is stored. Neither is an error, so the transaction around this carries on.
    """
    db.flush()
    # Always in the same order, so two batches never wait for each other's rows.
    ordered = sorted(rows, key=lambda row: (row.employee_id, row.work_date))
    insert = postgres_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    columns = DailyAttendance.__table__.columns
    taken: set[tuple[UUID, date]] = set()
    for start in range(0, len(ordered), ROWS_PER_INSERT):
        batch = ordered[start : start + ROWS_PER_INSERT]
        stored_at = datetime.now(UTC)
        for row in batch:
            row.id, row.created_at, row.updated_at = uuid4(), stored_at, stored_at
        stored = set(
            db.scalars(
                insert(DailyAttendance.__table__)
                .values([{one.key: getattr(row, one.key) for one in columns} for row in batch])
                .on_conflict_do_nothing(index_elements=["company_id", "employee_id", "work_date"])
                .returning(columns.id)
            )
        )
        for row in batch:
            if row.id in stored:
                # From here on an ordinary loaded object, with the values it already has.
                make_transient_to_detached(row)
                db.add(row)
            else:
                taken.add((row.employee_id, row.work_date))
    return taken


def forget_day_inputs(db: Session, employee_ids: set[UUID]) -> None:
    """The next calculation reads these employees' records from the database again, with whatever the
    other request committed. Changes made here were already flushed by ``insert_new_days``."""
    for loaded in list(db.identity_map.values()):
        if isinstance(loaded, DAY_INPUTS) and loaded.employee_id in employee_ids:
            db.expire(loaded)
