"""Fixed, immutable campaign releases avoid arbitrary overlapping live filters."""

from uuid import UUID, uuid4

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, undefer

from app.domain.assessments.open_schedule import WELLBEING_CODES
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.hci.analytics import MIN_COHORT, aggregate_groups, differencing_safe, valid_entry
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.models.hci_foundation import HciDepartment
from app.models import Team
from sqlalchemy import func
from app.models.hci_governance import HciReportRelease
from app.services.audit import record_audit_log
from app.services.hci_access import HciContext
from app.services.hci_delivery import campaign_or_404, now, utc
from app.services.hci_foundation import commit, paged, lock_company_metadata


def _scope(context, statement):
    context.require("hci.analytics.view", company_write=True)
    statement = statement.join(HciCampaign, HciCampaign.id == HciReportRelease.campaign_id).where(
        HciReportRelease.company_id == context.admin.company_id,
        HciCampaign.company_id == context.admin.company_id,
        or_(HciCampaign.purge_after.is_(None), HciCampaign.purge_after > now()),
        HciReportRelease.encrypted_payload.is_not(None),
    )
    if "hci.results.restricted" not in context.capabilities:
        statement = statement.where(HciReportRelease.classification == "identified")
    if "hci.wellbeing.view" not in context.capabilities:
        statement = statement.where(HciReportRelease.instrument_code.not_in(WELLBEING_CODES))
    return statement


def release_data(row):
    return {
        "id": str(row.id),
        "campaign_id": str(row.campaign_id),
        "instrument_code": row.instrument_code,
        "version_id": str(row.version_id),
        "classification": row.classification,
        "released_at": utc(row.created_at).isoformat(),
    }


def list_releases(db: Session, context: HciContext, page: int, page_size: int):
    rows, meta = paged(
        db,
        _scope(context, select(HciReportRelease))
        .add_columns(HciCampaign.title, HciCampaign.opens_at, HciCampaign.closes_at)
        .order_by(HciReportRelease.created_at.desc(), HciReportRelease.id),
        page,
        page_size,
    )
    return [
        {
            **release_data(row[0]),
            "title": row[1],
            "opens_at": utc(row[2]).isoformat(),
            "closes_at": utc(row[3]).isoformat(),
        }
        for row in rows
    ], meta


def read_release(db: Session, context: HciContext, identity: UUID):
    row = db.scalar(
        _scope(context, select(HciReportRelease))
        .where(HciReportRelease.id == identity)
        .options(undefer(HciReportRelease.encrypted_payload))
    )
    if row is None:
        raise ApiError("HCI_REPORT_NOT_FOUND", "Report was not found in your scope.", 404)
    return {**release_data(row), **unseal(row.encrypted_payload, row.company_id, row.id, "report")}


def create_release(db: Session, context: HciContext, campaign_id: UUID):
    context.require("hci.analytics.view", company_write=True)
    context.require("hci.campaigns.manage", company_write=True)
    # All releases use the same lock: compare cohorts and insert atomically.
    lock_company_metadata(db, context.admin.company_id)
    campaign = campaign_or_404(db, context, campaign_id, lock=True)
    if campaign.classification == "restricted":
        context.require("hci.results.restricted")
    if campaign.instrument_code in WELLBEING_CODES:
        context.require("hci.wellbeing.view")
    if campaign.classification == "anonymous":
        raise ApiError(
            "HCI_REPORT_MODE_UNAVAILABLE",
            "This deployment does not collect genuinely anonymous forms.",
            409,
        )
    existing = db.scalar(
        select(HciReportRelease.id).where(
            HciReportRelease.company_id == context.admin.company_id,
            HciReportRelease.campaign_id == campaign.id,
        )
    )
    if existing:
        return read_release(db, context, existing)
    if campaign.status != "closed" and utc(campaign.closes_at) > now():
        raise ApiError(
            "HCI_REPORT_WINDOW_OPEN",
            "Release once the collection window is closed, after assessor review.",
            409,
        )
    if campaign.purge_after is not None and utc(campaign.purge_after) <= now():
        raise ApiError(
            "HCI_REPORT_RETENTION_ENDED", "The response retention period has ended.", 409
        )
    rows = list(
        db.scalars(
            select(HciAssignment)
            .where(
                HciAssignment.company_id == context.admin.company_id,
                HciAssignment.campaign_id == campaign.id,
            )
            .order_by(HciAssignment.id)
            .limit(1001)
            .options(undefer(HciAssignment.encrypted_result))
        )
    )
    if len(rows) > 1000:
        raise ApiError(
            "HCI_REPORT_AUDIENCE_LIMIT",
            "Split the collection prospectively into bounded reviewed cohorts.",
            409,
        )
    groups, cohorts, member_results = {}, {}, {}
    for row in rows:
        group = str(row.department_snapshot_id) if row.department_snapshot_id else "unassigned"
        result = (
            unseal(row.encrypted_result, row.company_id, row.id, "result")
            if row.status == "submitted" and row.encrypted_result
            else {}
        )
        if any(
            value.get("state") == "awaiting_assessor"
            for value in result.get("dimensions", {}).values()
        ):
            raise ApiError(
                "HCI_REPORT_MARKING_PENDING",
                "Complete the source-rubric marking before freezing this report.",
                409,
            )
        groups.setdefault(group, []).append(result)
        cohorts.setdefault(group, []).append(str(row.employee_id))
        member_results.setdefault(group, []).append((str(row.employee_id), result))
    names = dict(
        db.execute(
            select(HciDepartment.id, func.coalesce(Team.name, HciDepartment.name))
            .outerjoin(
                Team,
                (Team.id == HciDepartment.source_team_id)
                & (Team.company_id == HciDepartment.company_id),
            )
            .where(
                HciDepartment.company_id == context.admin.company_id,
                HciDepartment.id.in_(
                    [row.department_snapshot_id for row in rows if row.department_snapshot_id]
                ),
            )
        ).all()
    )
    # A stable invited audience can still have a one-person change in the valid
    # respondents for a particular dimension. Protect the actual released slice,
    # not merely assignment membership; deduplicate equal sets to bound work.
    slices = set()
    statistics, organization = aggregate_groups(groups)
    for group, members in cohorts.items():
        if len(members) < MIN_COHORT:
            continue
        slices.add(frozenset(members))
        for name, stats in statistics[group]["dimensions"].items():
            if not stats["suppressed"]:
                slices.add(
                    frozenset(
                        identity
                        for identity, result in member_results[group]
                        if valid_entry(result.get("dimensions", {}).get(name, {}))
                    )
                )
    if organization is not None:
        members = [member for group in member_results.values() for member in group]
        slices.add(frozenset(identity for identity, _ in members))
        for name in organization["dimensions"]:
            slices.add(
                frozenset(
                    identity
                    for identity, result in members
                    if valid_entry(result.get("dimensions", {}).get(name, {}))
                )
            )
    if len(slices) > 256:
        raise ApiError(
            "HCI_REPORT_SLICE_LIMIT",
            "Review the prospectively defined reporting cohorts before releasing more than256 distinct respondent slices.",
            409,
        )
    visible_cohorts = [set(values) for values in slices]
    # Only the same instrument can disclose a related score. No unbounded
    # comparison history is read; exceeding the limit requires archive review.
    previous = list(
        db.scalars(
            select(HciReportRelease)
            .join(HciCampaign, HciCampaign.id == HciReportRelease.campaign_id)
            .where(
                HciReportRelease.company_id == context.admin.company_id,
                HciReportRelease.instrument_code == campaign.instrument_code,
                HciCampaign.company_id == context.admin.company_id,
                or_(HciCampaign.purge_after.is_(None), HciCampaign.purge_after > now()),
                HciReportRelease.encrypted_cohorts.is_not(None),
            )
            .limit(501)
            .options(undefer(HciReportRelease.encrypted_cohorts))
        )
    )
    if len(previous) > 500:
        raise ApiError(
            "HCI_REPORT_HISTORY_REVIEW",
            "Review archived releases before adding another related cohort.",
            409,
        )
    for prior in previous:
        prior_groups = [
            set(values)
            for values in unseal(
                prior.encrypted_cohorts, prior.company_id, prior.id, "report_cohorts"
            )["groups"]
        ]
        if not differencing_safe(visible_cohorts, prior_groups):
            raise ApiError(
                "HCI_REPORT_DIFFERENCING_RISK",
                "This overlapping cohort could isolate fewer than seven people. Keep the existing report or plan a disjoint cohort.",
                409,
            )
    payload = {
        "title": campaign.title,
        "opens_at": utc(campaign.opens_at).isoformat(),
        "closes_at": utc(campaign.closes_at).isoformat(),
        "timezone": campaign.timezone,
        "minimum_cohort": MIN_COHORT,
        "groups": [],
        "interpretation": "Descriptive development evidence only; confidential identity-linked administration, not anonymity. No clinical labels, causal claims, employee ranks or combined HCIS score.",
        "comparison_rule": "Compare the same source version and dimensions; changed forms require separately reviewed equivalence evidence.",
    }
    for group, values in groups.items():
        label = (
            names.get(UUID(group), "Department unavailable")
            if group != "unassigned"
            else "Unassigned at allocation"
        )
        suppressed = len(values) < MIN_COHORT
        payload["groups"].append(
            {
                "department": label,
                "department_id": group,
                "suppressed": suppressed,
                **(
                    {"reason": "Fewer than seven cohort members."}
                    if suppressed
                    else {"cohort_n": len(values), **statistics[group]}
                ),
            }
        )
    if organization is not None:
        payload["organization"] = {
            "department": "Organization — assessed cohorts",
            "department_id": "organization",
            "suppressed": False,
            **organization,
        }
    # Unsafe totals are omitted, not displayed as zero. All values remain frozen.
    identity = uuid4()
    release = HciReportRelease(
        id=identity,
        company_id=context.admin.company_id,
        campaign_id=campaign.id,
        instrument_code=campaign.instrument_code,
        version_id=campaign.version_id,
        classification=campaign.classification,
        encrypted_payload=seal(payload, context.admin.company_id, identity, "report"),
        encrypted_cohorts=seal(
            {"groups": [sorted(group) for group in visible_cohorts]},
            context.admin.company_id,
            identity,
            "report_cohorts",
        ),
        released_by_admin_user_id=context.admin.id,
    )
    db.add(release)
    record_audit_log(
        db,
        context.admin,
        "hci.report.released",
        "hci_report",
        entity_id=identity,
        details={"campaign_id": str(campaign.id)},
    )
    commit(db)
    return read_release(db, context, identity)
