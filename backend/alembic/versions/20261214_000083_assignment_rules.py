"""One "Who is this for?" model for every test (owner request, 13 Dec, part C).

Replaces three separate mechanisms with assignment rules:
- team-to-paper mapping (``assessment_team_papers``),
- HR direct exam assignment (``assessment_exam_requests.origin = 'hr_assign'``),
- all-staff open-track rollouts (``hci_campaigns`` whose request_key starts 'open-').

New tables
- ``assessment_audiences``: saved, named audiences HR can reuse.
- ``assessment_assignment_rules``: a test + an audience (include and exclude
  clauses) + delivery (on request or assigned) + timing + repeat.
- ``assessment_rule_grants``: one row per person per rule per cycle once a rule
  has given the test to that person, linking the request or attempt created.

New columns
- ``hci_instruments``: approval_mode, level_order, max_attempts,
  retake_wait_days, prerequisite_instrument_id, result_release (per test).
- ``assessment_exam_requests``: rule_id, due_at.
- ``hci_assignments``: rule_id, result_held_at (result waits for HR review).

Data conversion (nothing assigned or taken is changed or deleted)
- Each exam's team mapping becomes one active "on request" rule for those
  teams. A mapped open-track paper becomes one PAUSED "assigned" rule for those
  teams, so nothing new is delivered until HR resumes it.
- Each exam with direct HR assignments becomes one active "assigned" rule for
  those people; every assigned request is linked by a grant.
- Each open-track rollout (and its recurring children) becomes one rule:
  everyone (conduct papers: the mapped teams), until its closing date, with its
  repeat; every attempt is linked by a grant. Closed or cancelled rollouts
  become ended rules.
- Then ``assessment_team_papers`` is dropped.

Downgrade rebuilds ``assessment_team_papers`` from the team-only rules and
drops the new tables and columns (requests, attempts and campaigns stay).
"""

import json
from datetime import UTC, datetime
from uuid import uuid4

from alembic import op
import sqlalchemy as sa

revision = "20261214_000083"
down_revision = "20261214_000082"
branch_labels = None
depends_on = None


def _index(table, *columns, unique=False, where=None):
    kwargs = {}
    if where is not None:
        kwargs = {"postgresql_where": sa.text(where), "sqlite_where": sa.text(where)}
    op.create_index(
        f"ix_{table}_{'_'.join(columns)}", table, list(columns), unique=unique, **kwargs
    )


def _teams_audience(team_ids):
    return {
        "include": [{"conditions": [{"type": "teams", "team_ids": sorted(team_ids)}]}],
        "exclude": [],
    }


def _people_audience(employee_ids):
    return {
        "include": [{"conditions": [{"type": "people", "employee_ids": sorted(employee_ids)}]}],
        "exclude": [],
    }


EVERYONE = {"include": [{"conditions": [{"type": "everyone"}]}], "exclude": []}


def upgrade() -> None:
    op.create_table(
        "assessment_audiences",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("definition", sa.JSON(), nullable=False),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    _index("assessment_audiences", "company_id")
    op.create_index(
        "uq_assessment_audience_name",
        "assessment_audiences",
        ["company_id", "name"],
        unique=True,
        postgresql_where=sa.text("archived_at is null"),
        sqlite_where=sa.text("archived_at is null"),
    )

    op.create_table(
        "assessment_assignment_rules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("instrument_id", sa.Uuid(), sa.ForeignKey("hci_instruments.id"), nullable=False),
        # The audience used when no saved audience is linked (and a copy of it when one is).
        sa.Column("audience", sa.JSON(), nullable=False),
        sa.Column(
            "saved_audience_id",
            sa.Uuid(),
            sa.ForeignKey("assessment_audiences.id"),
            nullable=True,
        ),
        sa.Column("delivery", sa.String(12), nullable=False),  # on_request | assigned
        sa.Column("available_from", sa.DateTime(timezone=True), nullable=True),
        sa.Column("available_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("due_days", sa.Integer(), nullable=True),
        sa.Column("remind_days_before", sa.Integer(), nullable=True),
        sa.Column("remind_overdue", sa.Boolean(), nullable=False, server_default=sa.false()),
        # once | every_months | on_join_company | on_team_change | after_pass
        sa.Column("repeat", sa.String(16), nullable=False, server_default="once"),
        sa.Column("repeat_months", sa.Integer(), nullable=True),
        sa.Column(
            "after_pass_instrument_id",
            sa.Uuid(),
            sa.ForeignKey("hci_instruments.id"),
            nullable=True,
        ),
        sa.Column("include_future", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status", sa.String(10), nullable=False, server_default="active"),
        # manual | team_mapping | direct | rollout | candidate
        sa.Column("source", sa.String(16), nullable=False, server_default="manual"),
        # Open-track rules deliver through a campaign: the current cycle's campaign.
        sa.Column("campaign_id", sa.Uuid(), sa.ForeignKey("hci_campaigns.id"), nullable=True),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column(
            "updated_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=True
        ),
        sa.Column("paused_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("next_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_evaluated_at", sa.DateTime(timezone=True), nullable=True),
        # Cached at save and on each worker run; the list screen shows it with its time.
        sa.Column("reached_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "delivery in ('on_request','assigned')", name="ck_assessment_rule_delivery"
        ),
        sa.CheckConstraint(
            "status in ('active','paused','ended')", name="ck_assessment_rule_status"
        ),
        sa.CheckConstraint(
            "repeat in ('once','every_months','on_join_company','on_team_change','after_pass')",
            name="ck_assessment_rule_repeat",
        ),
    )
    _index("assessment_assignment_rules", "company_id", "instrument_id")
    _index("assessment_assignment_rules", "company_id", "status", "next_run_at")
    _index("assessment_assignment_rules", "saved_audience_id")

    op.create_table(
        "assessment_rule_grants",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "rule_id",
            sa.Uuid(),
            sa.ForeignKey("assessment_assignment_rules.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "employee_id",
            sa.Uuid(),
            sa.ForeignKey("employees.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # Which cycle of the rule this grant belongs to ("1", "2026-12", a team id, ...).
        sa.Column("cycle_key", sa.String(64), nullable=False),
        sa.Column("granted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "exam_request_id",
            sa.Uuid(),
            sa.ForeignKey("assessment_exam_requests.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "hci_assignment_id",
            sa.Uuid(),
            sa.ForeignKey("hci_assignments.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("reminded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("overdue_notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("rule_id", "employee_id", "cycle_key", name="uq_assessment_rule_grant"),
    )
    _index("assessment_rule_grants", "company_id", "employee_id")
    _index("assessment_rule_grants", "rule_id")
    _index("assessment_rule_grants", "exam_request_id")
    _index("assessment_rule_grants", "hci_assignment_id")

    with op.batch_alter_table("hci_instruments") as batch:
        batch.add_column(
            sa.Column(
                "approval_mode",
                sa.String(16),
                nullable=False,
                server_default="leader_then_hr",
            )
        )
        batch.add_column(
            sa.Column("level_order", sa.Boolean(), nullable=False, server_default=sa.true())
        )
        batch.add_column(sa.Column("max_attempts", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("retake_wait_days", sa.Integer(), nullable=True))
        batch.add_column(
            sa.Column(
                "prerequisite_instrument_id",
                sa.Uuid(),
                sa.ForeignKey(
                    "hci_instruments.id", name="fk_hci_instruments_prerequisite_instrument_id"
                ),
                nullable=True,
            )
        )
        batch.add_column(
            sa.Column("result_release", sa.String(12), nullable=False, server_default="automatic")
        )
        batch.create_check_constraint(
            "ck_hci_instrument_approval_mode",
            "approval_mode in ('none','leader','hr','leader_then_hr')",
        )
        batch.create_check_constraint(
            "ck_hci_instrument_result_release", "result_release in ('automatic','hr_review')"
        )
    with op.batch_alter_table("assessment_exam_requests") as batch:
        batch.add_column(
            sa.Column(
                "rule_id",
                sa.Uuid(),
                sa.ForeignKey(
                    "assessment_assignment_rules.id",
                    name="fk_assessment_exam_requests_rule_id",
                    ondelete="SET NULL",
                ),
                nullable=True,
            )
        )
        batch.add_column(sa.Column("due_at", sa.DateTime(timezone=True), nullable=True))
    _index("assessment_exam_requests", "rule_id")
    with op.batch_alter_table("hci_assignments") as batch:
        batch.add_column(
            sa.Column(
                "rule_id",
                sa.Uuid(),
                sa.ForeignKey(
                    "assessment_assignment_rules.id",
                    name="fk_hci_assignments_rule_id",
                    ondelete="SET NULL",
                ),
                nullable=True,
            )
        )
        batch.add_column(sa.Column("result_held_at", sa.DateTime(timezone=True), nullable=True))
    _index("hci_assignments", "rule_id")

    _convert()

    op.drop_index("ix_assessment_team_papers_company_id", table_name="assessment_team_papers")
    op.drop_index("ix_assessment_team_papers_team_id", table_name="assessment_team_papers")
    op.drop_index("ix_assessment_team_papers_instrument_id", table_name="assessment_team_papers")
    op.drop_table("assessment_team_papers")


def _convert() -> None:
    bind = op.get_bind()
    current = datetime.now(UTC)
    rules = sa.table(
        "assessment_assignment_rules",
        *(
            sa.column(name)
            for name in (
                "id company_id instrument_id audience delivery available_until repeat "
                "repeat_months include_future status source campaign_id "
                "created_by_admin_user_id ended_at next_run_at reached_count revision "
                "created_at updated_at"
            ).split()
        ),
    )
    grants = sa.table(
        "assessment_rule_grants",
        *(
            sa.column(name)
            for name in (
                "id company_id rule_id employee_id cycle_key granted_at due_at "
                "exam_request_id hci_assignment_id"
            ).split()
        ),
    )

    def add_rule(**values):
        rule_id = uuid4()
        bind.execute(
            rules.insert().values(
                id=rule_id,
                audience=json.dumps(values.pop("audience")),
                reached_count=values.pop("reached_count", 0),
                revision=1,
                created_at=current,
                updated_at=current,
                next_run_at=None,
                **values,
            )
        )
        return rule_id

    # 1. Team mapping, grouped per paper.
    mapped: dict = {}
    for company_id, instrument_id, team_id, admin_id, track in bind.execute(
        sa.text(
            "SELECT p.company_id, p.instrument_id, p.team_id, p.created_by_admin_user_id, "
            "i.track FROM assessment_team_papers p JOIN hci_instruments i "
            "ON i.id = p.instrument_id ORDER BY p.created_at"
        )
    ):
        entry = mapped.setdefault(
            (company_id, instrument_id), {"teams": set(), "admin": admin_id, "track": track}
        )
        entry["teams"].add(str(team_id))
    for (company_id, instrument_id), entry in mapped.items():
        if entry["track"] == "exam":
            add_rule(
                company_id=company_id,
                instrument_id=instrument_id,
                audience=_teams_audience(entry["teams"]),
                delivery="on_request",
                available_until=None,
                repeat="once",
                repeat_months=None,
                include_future=True,
                status="active",
                source="team_mapping",
                campaign_id=None,
                created_by_admin_user_id=entry["admin"],
                ended_at=None,
            )

    # 2. Direct HR exam assignments, one rule per paper.
    direct: dict = {}
    for (
        request_id,
        company_id,
        instrument_id,
        employee_id,
        admin_id,
        decided,
        created,
    ) in bind.execute(
        sa.text(
            "SELECT id, company_id, instrument_id, employee_id, hr_admin_user_id, "
            "hr_decided_at, created_at FROM assessment_exam_requests "
            "WHERE origin = 'hr_assign' ORDER BY created_at"
        )
    ):
        entry = direct.setdefault((company_id, instrument_id), {"admin": admin_id, "rows": []})
        entry["rows"].append((request_id, employee_id, decided or created))
    for (company_id, instrument_id), entry in direct.items():
        if entry["admin"] is None:
            continue
        people = {str(employee_id) for _request, employee_id, _when in entry["rows"]}
        rule_id = add_rule(
            company_id=company_id,
            instrument_id=instrument_id,
            audience=_people_audience(people),
            delivery="assigned",
            available_until=None,
            repeat="once",
            repeat_months=None,
            include_future=False,
            status="active",
            source="direct",
            campaign_id=None,
            created_by_admin_user_id=entry["admin"],
            ended_at=None,
            reached_count=len(people),
        )
        seen = {}
        for request_id, employee_id, when in entry["rows"]:
            # A person assigned twice (after a decline or a completed attempt) is a new cycle.
            seen[employee_id] = seen.get(employee_id, 0) + 1
            bind.execute(
                grants.insert().values(
                    id=uuid4(),
                    company_id=company_id,
                    rule_id=rule_id,
                    employee_id=employee_id,
                    cycle_key=str(seen[employee_id]),
                    granted_at=when,
                    due_at=None,
                    exam_request_id=request_id,
                    hci_assignment_id=None,
                )
            )
            bind.execute(
                sa.text("UPDATE assessment_exam_requests SET rule_id = :rule WHERE id = :id"),
                {"rule": rule_id, "id": request_id},
            )

    # 3. Open-track rollouts and their recurring children, one rule per family.
    campaigns = list(
        bind.execute(
            sa.text(
                "SELECT c.id, c.company_id, c.parent_campaign_id, c.status, c.closes_at, "
                "c.repeat_months, c.created_by_admin_user_id, c.request_key, c.opens_at, "
                "v.instrument_id, i.assessment_kind FROM hci_campaigns c "
                "JOIN hci_content_versions v ON v.id = c.version_id "
                "JOIN hci_instruments i ON i.id = v.instrument_id "
                "WHERE i.track = 'open' AND c.classification <> 'anonymous' "
                "ORDER BY c.opens_at"
            )
        )
    )
    by_id = {row[0]: row for row in campaigns}

    def root(row):
        seen = set()
        while row[2] is not None and row[2] in by_id and row[0] not in seen:
            seen.add(row[0])
            row = by_id[row[2]]
        return row

    families: dict = {}
    for row in campaigns:
        top = root(row)
        if not str(top[7] or "").startswith("open-"):
            continue  # an older HCI campaign, not a spec 013 rollout
        families.setdefault(top[0], []).append(row)
    for top_id, members in families.items():
        top = by_id[top_id]
        latest = max(members, key=lambda row: _aware(row[8]))
        live = latest[3] == "active" and latest[4] is not None and _aware(latest[4]) > current
        months = top[5] or latest[5]
        audience = EVERYONE
        if top[10] == "conduct":
            teams = mapped.get((top[1], top[9]), {}).get("teams")
            if teams:
                audience = _teams_audience(teams)
        # A repeating rollout hands its repeat to the rule now: cycles keyed
        # "YYYY-MM" from the first rollout (as the rules worker computes them),
        # no end date, the next run at the next cycle; the old campaign
        # recurrence is switched off below so no cycle is ever created twice.
        anchor = _aware(top[8])
        rule_id = add_rule(
            company_id=top[1],
            instrument_id=top[9],
            audience=audience,
            delivery="assigned",
            available_until=None if months else latest[4],
            repeat="every_months" if months else "once",
            repeat_months=months,
            include_future=False,
            status="active" if live or months else "ended",
            source="rollout",
            campaign_id=latest[0],
            created_by_admin_user_id=top[6],
            ended_at=None if live or months else current,
        )
        if months:
            bind.execute(
                sa.text(
                    "UPDATE assessment_assignment_rules SET created_at = :anchor, "
                    "next_run_at = :next WHERE id = :id"
                ),
                {"anchor": anchor, "next": _cycle(anchor, current, months)[1], "id": rule_id},
            )
            bind.execute(
                sa.text(
                    "UPDATE hci_campaigns SET repeat_months = NULL, next_cycle_at = NULL "
                    "WHERE id IN :ids"
                ).bindparams(sa.bindparam("ids", expanding=True)),
                {"ids": [member[0] for member in members]},
            )
        reached = set()
        keys_used = set()
        for campaign in members:
            for assignment_id, employee_id, created, deadline in bind.execute(
                sa.text(
                    "SELECT id, employee_id, created_at, deadline FROM hci_assignments "
                    "WHERE campaign_id = :campaign"
                ),
                {"campaign": campaign[0]},
            ):
                reached.add(employee_id)
                key = _cycle(anchor, _aware(campaign[8]), months)[0] if months else str(campaign[0])
                if (employee_id, key) in keys_used:
                    key = str(campaign[0])  # two rounds in one cycle: keep both, keyed apart
                keys_used.add((employee_id, key))
                bind.execute(
                    grants.insert().values(
                        id=uuid4(),
                        company_id=top[1],
                        rule_id=rule_id,
                        employee_id=employee_id,
                        cycle_key=key,
                        granted_at=created,
                        due_at=deadline or campaign[4],
                        exam_request_id=None,
                        hci_assignment_id=assignment_id,
                    )
                )
                bind.execute(
                    sa.text("UPDATE hci_assignments SET rule_id = :rule WHERE id = :id"),
                    {"rule": rule_id, "id": assignment_id},
                )
        bind.execute(
            sa.text("UPDATE assessment_assignment_rules SET reached_count = :n WHERE id = :id"),
            {"n": len(reached), "id": rule_id},
        )

    # 4. Mapped open-track papers with no rollout: kept as paused rules (nothing delivered).
    rolled = {(by_id[top][1], by_id[top][9]) for top in families}
    for (company_id, instrument_id), entry in mapped.items():
        if entry["track"] != "exam" and (company_id, instrument_id) not in rolled:
            add_rule(
                company_id=company_id,
                instrument_id=instrument_id,
                audience=_teams_audience(entry["teams"]),
                delivery="assigned",
                available_until=None,
                repeat="once",
                repeat_months=None,
                include_future=False,
                status="paused",
                source="team_mapping",
                campaign_id=None,
                created_by_admin_user_id=entry["admin"],
                ended_at=None,
            )


def _cycle(anchor, when, months):
    """("YYYY-MM" of the cycle holding ``when``, start of the next cycle), as
    app.domain.assessments.assignment_rules.month_cycle computes them."""
    first = anchor.year * 12 + anchor.month - 1
    index = first + max(0, (when.year * 12 + when.month - 1 - first) // months) * months
    following = index + months
    return (
        f"{index // 12:04d}-{index % 12 + 1:02d}",
        datetime(following // 12, following % 12 + 1, 1, tzinfo=UTC),
    )


def _aware(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def downgrade() -> None:
    op.create_table(
        "assessment_team_papers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column(
            "team_id", sa.Uuid(), sa.ForeignKey("teams.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("instrument_id", sa.Uuid(), sa.ForeignKey("hci_instruments.id"), nullable=False),
        sa.Column("role", sa.String(20), nullable=False, server_default="specialist"),
        sa.Column(
            "created_by_admin_user_id", sa.Uuid(), sa.ForeignKey("admin_users.id"), nullable=False
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("team_id", "instrument_id", name="uq_assessment_team_paper"),
    )
    for column in ("company_id", "team_id", "instrument_id"):
        _index("assessment_team_papers", column)
    bind = op.get_bind()
    current = datetime.now(UTC)
    rebuilt = set()
    for company_id, instrument_id, audience, admin_id in bind.execute(
        sa.text(
            "SELECT company_id, instrument_id, audience, created_by_admin_user_id "
            "FROM assessment_assignment_rules WHERE status <> 'ended'"
        )
    ):
        definition = json.loads(audience) if isinstance(audience, str) else audience
        clauses = definition.get("include") or []
        if definition.get("exclude") or len(clauses) != 1:
            continue
        conditions = clauses[0].get("conditions") or []
        if len(conditions) != 1 or conditions[0].get("type") != "teams":
            continue
        for team_id in conditions[0].get("team_ids") or []:
            if (team_id, instrument_id) in rebuilt:
                continue
            rebuilt.add((team_id, instrument_id))
            bind.execute(
                sa.text(
                    "INSERT INTO assessment_team_papers (id, company_id, team_id, "
                    "instrument_id, role, created_by_admin_user_id, created_at, updated_at) "
                    "VALUES (:id, :company, :team, :instrument, 'specialist', :admin, :now, :now)"
                ),
                {
                    "id": uuid4(),
                    "company": company_id,
                    "team": team_id,
                    "instrument": instrument_id,
                    "admin": admin_id,
                    "now": current,
                },
            )
    for campaign_id, months, next_run in bind.execute(
        sa.text(
            "SELECT campaign_id, repeat_months, next_run_at FROM assessment_assignment_rules "
            "WHERE source = 'rollout' AND repeat = 'every_months' AND status <> 'ended' "
            "AND campaign_id IS NOT NULL"
        )
    ):
        bind.execute(
            sa.text(
                "UPDATE hci_campaigns SET repeat_months = :months, next_cycle_at = :next "
                "WHERE id = :id"
            ),
            {"months": months, "next": next_run, "id": campaign_id},
        )
    op.drop_index("ix_hci_assignments_rule_id", table_name="hci_assignments")
    with op.batch_alter_table("hci_assignments") as batch:
        batch.drop_constraint("fk_hci_assignments_rule_id", type_="foreignkey")
        batch.drop_column("result_held_at")
        batch.drop_column("rule_id")
    op.drop_index("ix_assessment_exam_requests_rule_id", table_name="assessment_exam_requests")
    with op.batch_alter_table("assessment_exam_requests") as batch:
        batch.drop_constraint("fk_assessment_exam_requests_rule_id", type_="foreignkey")
        batch.drop_column("due_at")
        batch.drop_column("rule_id")
    with op.batch_alter_table("hci_instruments") as batch:
        batch.drop_constraint("ck_hci_instrument_result_release", type_="check")
        batch.drop_constraint("ck_hci_instrument_approval_mode", type_="check")
        batch.drop_constraint("fk_hci_instruments_prerequisite_instrument_id", type_="foreignkey")
        for column in (
            "result_release",
            "prerequisite_instrument_id",
            "retake_wait_days",
            "max_attempts",
            "level_order",
            "approval_mode",
        ):
            batch.drop_column(column)
    op.drop_table("assessment_rule_grants")
    op.drop_table("assessment_assignment_rules")
    op.drop_index("uq_assessment_audience_name", table_name="assessment_audiences")
    op.drop_table("assessment_audiences")
