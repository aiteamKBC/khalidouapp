"""Fill the monthly questionnaire snapshots from the answers already given (spec 024).

python -m app.cli.backfill_questionnaire_periods --company UUID [--dry-run]
python -m app.cli.backfill_questionnaire_periods --all [--dry-run]

The worker does the same by itself, a few months per run; this command does it
at once. Safe to repeat: a final month is never written again. Prints counts
only, never a name, a score or an answer.
"""

import argparse
import json
from uuid import UUID

from sqlalchemy import func, select

from app.core.config import settings
from app.database.session import get_sessionmaker
from app.domain.assessments.period_figures import label
from app.models import Company
from app.models.questionnaires import AssessmentPeriodScore
from app.services import assessment_periods
from app.services.hci_delivery import now


def backfill(db, company_id: UUID, dry_run: bool) -> dict:
    current = now()
    months = assessment_periods.due_months(db, company_id, current)
    report: dict = {"company": str(company_id), "months": [label(month) for month in months]}
    if not dry_run:
        done = assessment_periods.run_due(db, company_id, current, limit=len(months))
        report.update({key: done[key] for key in ("updated", "frozen", "failed")})
    report["person_rows"] = db.scalar(
        select(func.count())
        .select_from(AssessmentPeriodScore)
        .where(AssessmentPeriodScore.company_id == company_id)
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--company", type=UUID)
    target.add_argument("--all", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if not settings.assessments_enabled:
        parser.error("Assessments are not enabled on this server.")
    failed = False
    with get_sessionmaker()() as db:
        companies = (
            db.scalars(select(Company.id).order_by(Company.id)).all()
            if args.all
            else [args.company]
        )
        for company_id in companies:
            report = backfill(db, company_id, args.dry_run)
            failed = failed or bool(report.get("failed"))
            print(json.dumps(report), flush=True)
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
