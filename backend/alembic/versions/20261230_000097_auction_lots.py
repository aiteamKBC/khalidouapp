"""Spec 023 M4: bulk tasks, split tasks, and the pieces cut from them.

Additive: three new tables, and new columns on ``task_auctions`` and ``house_bids`` only. The shared
``tasks`` table is not touched. A task with no ``task_lots`` row is an ordinary task, and every
round that exists today is of the ``single`` kind.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261230_000097_lots"  # main has a 20261230_000097 of its own
down_revision = "20261229_000096"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)
KINDS = "kind IN ('single','bulk','split')"


def _id_and_times() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def _fk(name: str, target: str, *, nullable: bool = False, ondelete: str | None = None) -> sa.Column:
    return sa.Column(name, UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=nullable)


def _time(name: str, *, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def _points(name: str) -> sa.Column:
    return sa.Column(name, sa.Numeric(12, 2), nullable=True)


def upgrade() -> None:
    op.create_table(
        "auction_parts",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("auction_id", "task_auctions.id", ondelete="CASCADE"),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("description", sa.String(1000), nullable=True),
        sa.Column("deadline", sa.Date(), nullable=True),
        _points("min_points"),
        _points("max_points"),
        _time("dropped_at", nullable=True),
        sa.UniqueConstraint("auction_id", "position", name="uq_auction_part_position"),
        sa.CheckConstraint("min_points IS NULL OR min_points > 0", name="ck_auction_part_minimum"),
        sa.CheckConstraint(
            "max_points IS NULL OR max_points >= COALESCE(min_points, 0.01)",
            name="ck_auction_part_maximum",
        ),
    )
    op.create_index("ix_auction_parts_auction_id", "auction_parts", ["auction_id"])

    op.create_table(
        "task_lots",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("task_id", "tasks.id", ondelete="CASCADE"),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("units", sa.Integer(), nullable=True),
        sa.Column("unit_en", sa.String(60), nullable=True),
        sa.Column("unit_ar", sa.String(60), nullable=True),
        sa.Column("dropped_units", sa.Integer(), nullable=False, server_default="0"),
        _fk("from_task_id", "tasks.id", nullable=True, ondelete="CASCADE"),
        _fk("part_id", "auction_parts.id", nullable=True, ondelete="SET NULL"),
        _time("settled_at", nullable=True),
        sa.UniqueConstraint("task_id", name="uq_task_lot_task"),
        # A part is given out once: to a person, or as a new auction of its own.
        sa.UniqueConstraint("part_id", name="uq_task_lot_part"),
        sa.CheckConstraint(KINDS, name="ck_task_lot_kind"),
        sa.CheckConstraint("units IS NULL OR units > 0", name="ck_task_lot_units"),
        sa.CheckConstraint("kind <> 'bulk' OR units IS NOT NULL", name="ck_task_lot_bulk"),
        sa.CheckConstraint(
            "dropped_units >= 0 AND dropped_units <= COALESCE(units, 0)", name="ck_task_lot_dropped"
        ),
        sa.CheckConstraint("from_task_id IS NULL OR from_task_id <> task_id", name="ck_task_lot_from"),
    )
    op.create_index("ix_task_lots_from_task_id", "task_lots", ["from_task_id"])

    op.create_table(
        "house_bid_parts",
        *_id_and_times(),
        _fk("company_id", "companies.id"),
        _fk("bid_id", "house_bids.id", ondelete="CASCADE"),
        _fk("part_id", "auction_parts.id", ondelete="CASCADE"),
        sa.Column("points", sa.Numeric(12, 2), nullable=False),
        sa.Column("proposed_deadline", sa.Date(), nullable=True),
        sa.Column("won", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.UniqueConstraint("bid_id", "part_id", name="uq_house_bid_part"),
        sa.CheckConstraint("points > 0", name="ck_house_bid_part_points"),
    )
    op.create_index("ix_house_bid_parts_part_id", "house_bid_parts", ["part_id"])
    # The database itself refuses a second winner for one part.
    op.create_index(
        "uq_house_bid_part_won", "house_bid_parts", ["part_id"],
        unique=True, postgresql_where=sa.text("won"),
    )

    op.add_column(
        "task_auctions", sa.Column("kind", sa.String(10), nullable=False, server_default="single")
    )
    op.create_check_constraint("ck_task_auction_kind", "task_auctions", KINDS)
    for name in ("units", "least_units", "most_units"):
        op.add_column("task_auctions", sa.Column(name, sa.Integer(), nullable=True))
    op.add_column(
        "task_auctions",
        sa.Column("whole_bids", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column("house_bids", sa.Column("units", sa.Integer(), nullable=True))
    op.add_column("house_bids", _points("unit_points"))
    op.add_column("house_bids", sa.Column("take_fewer", sa.Boolean(), nullable=True))
    op.add_column("house_bids", sa.Column("won_units", sa.Integer(), nullable=True))
    op.create_check_constraint(
        "ck_house_bid_units",
        "house_bids",
        "(units IS NULL AND unit_points IS NULL AND won_units IS NULL)"
        " OR (units > 0 AND unit_points > 0 AND COALESCE(won_units, 1) BETWEEN 1 AND units)",
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM task_lots")):
        raise RuntimeError("Bulk or split tasks exist. Export or remove them first.")
    op.drop_constraint("ck_house_bid_units", "house_bids", type_="check")
    for name in ("won_units", "take_fewer", "unit_points", "units"):
        op.drop_column("house_bids", name)
    op.drop_constraint("ck_task_auction_kind", "task_auctions", type_="check")
    for name in ("whole_bids", "most_units", "least_units", "units", "kind"):
        op.drop_column("task_auctions", name)
    op.drop_table("house_bid_parts")
    op.drop_table("task_lots")
    op.drop_table("auction_parts")
