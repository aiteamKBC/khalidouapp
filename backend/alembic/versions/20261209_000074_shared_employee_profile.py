"""Use the HR employee as the canonical professional profile source."""

from alembic import op
import sqlalchemy as sa

revision = "20261209_000074"
down_revision = "20261209_000073"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("employees", sa.Column("primary_team_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_employee_primary_team",
        "employees",
        "teams",
        ["primary_team_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_employees_primary_team_id", "employees", ["primary_team_id"])
    for name, size in (
        ("professional_specialization", 40),
        ("professional_seniority", 20),
        ("professional_stack", 120),
    ):
        op.add_column("employees", sa.Column(name, sa.String(size), nullable=True))
    op.add_column(
        "employees",
        sa.Column("professional_revision", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "employees", sa.Column("professional_updated_at", sa.DateTime(timezone=True), nullable=True)
    )
    # Preserve explicit old values, including unknown legacy catalogue keys.
    # No HR memberships, roles, titles or timekeeping rows are inferred/modified.
    op.execute(
        sa.text("""UPDATE employees SET
      professional_specialization = p.specialization,
      professional_seniority = p.seniority,
      professional_stack = p.stack,
      professional_revision = p.revision,
      professional_updated_at = p.updated_at
      FROM hci_employee_profiles p
      WHERE employees.id = p.employee_id AND employees.company_id = p.company_id""")
    )
    # Legacy rows are retained for recovery/audit, but are no longer editable
    # profile facts. New services read and write the employee columns only.
    op.add_column("hci_departments", sa.Column("source_team_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_hci_department_source_team",
        "hci_departments",
        "teams",
        ["source_team_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_hci_departments_source_team_id", "hci_departments", ["source_team_id"], unique=True
    )


def downgrade():
    # Preserve changes to profiles that existed before upgrade for a code rollback.
    # Production recovery keeps the additive schema when new records exist.
    op.execute(
        sa.text("""UPDATE hci_employee_profiles SET
      specialization = e.professional_specialization,
      seniority = e.professional_seniority,
      stack = e.professional_stack,
      revision = e.professional_revision,
      updated_at = COALESCE(e.professional_updated_at, hci_employee_profiles.updated_at)
      FROM employees e
      WHERE e.id = hci_employee_profiles.employee_id AND e.company_id = hci_employee_profiles.company_id""")
    )
    op.drop_index("ix_hci_departments_source_team_id", table_name="hci_departments")
    op.drop_constraint("fk_hci_department_source_team", "hci_departments", type_="foreignkey")
    op.drop_column("hci_departments", "source_team_id")
    op.drop_index("ix_employees_primary_team_id", table_name="employees")
    op.drop_constraint("fk_employee_primary_team", "employees", type_="foreignkey")
    for name in (
        "primary_team_id",
        "professional_specialization",
        "professional_seniority",
        "professional_stack",
        "professional_revision",
        "professional_updated_at",
    ):
        op.drop_column("employees", name)
