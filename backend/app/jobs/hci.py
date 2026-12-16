"""Run bounded HCI recurrence, reminders, spec 013 survey windows, AI marking and
spec 018 export file expiry.

python -m app.jobs.hci --company UUID --admin UUID --once
Omit --once only in an explicitly configured supervised worker. Assessment
notifications go to the portal list and email (services.assessment_notifications);
nothing is purged automatically.
Never import this worker into tracker heartbeat or ingestion handlers.
"""

import argparse
import json
from time import sleep
from uuid import UUID

from sqlalchemy import select

from app.core.exceptions import ApiError
from app.database.session import get_sessionmaker
from app.models import AdminUser
from app.services import assessment_ai_marking, assessment_exports, assessment_logs
from app.services.hci_access import context_for
from app.services.hci_jobs import maintain


def run(company: UUID, admin_id: UUID):
    with get_sessionmaker()() as db:
        admin = db.scalar(
            select(AdminUser).where(
                AdminUser.id == admin_id,
                AdminUser.company_id == company,
                AdminUser.status == "active",
            )
        )
        if admin is None:
            raise ValueError("The configured active operator was not found.")
        # Re-evaluate grants every iteration; revocation pauses the worker.
        result = maintain(db, context_for(db, admin), 100)
        # Owner decision 14 Dec: AI marking of written answers, after the
        # maintenance commit, a few answers per pass, never in a web request.
        marking = assessment_ai_marking.mark_pending(db, admin, 10)
        result["ai_marking"] = marking
        # Spec 018: delete expired export files and fail jobs stuck part way.
        exports = assessment_exports.maintain_exports(db, company)
        result["assessment_exports"] = exports
        # Spec 021: Logs entries and resolved problem reports past retention.
        result["assessment_logs"] = assessment_logs.cleanup(db, company_id=company)
        result["more_work_likely"] = bool(
            result.get("more_work_likely")
            or marking.get("more_work_likely")
            or exports.get("more_work_likely")
        )
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--company", type=UUID, required=True)
    parser.add_argument("--admin", type=UUID, required=True)
    parser.add_argument("--once", action="store_true")
    parser.add_argument(
        "--interval-seconds", type=int, default=30, help="Idle polling interval,15–300 seconds"
    )
    parser.add_argument(
        "--drain-delay-seconds", type=int, default=2, help="Bounded backlog delay,1–30 seconds"
    )
    args = parser.parse_args()
    if not 15 <= args.interval_seconds <= 300 or not 1 <= args.drain_delay_seconds <= 30:
        parser.error("Use an idle interval15–300 seconds and a drain delay1–30 seconds.")
    while True:
        more_work = False
        try:
            result = run(args.company, args.admin)
            more_work = bool(result.get("more_work_likely"))
            print(json.dumps(result), flush=True)
        except (ApiError, ValueError):
            print(
                json.dumps(
                    {
                        "status": "attention_required",
                        "message": "The configured HCI operation could not run. Inspect authorized scope, source readiness and worker configuration.",
                    }
                ),
                flush=True,
            )
            if args.once:
                raise SystemExit(1) from None
        except Exception as error:
            print(
                json.dumps(
                    {
                        "status": "failed",
                        "error_type": type(error).__name__,
                        "message": "Worker transaction failed; no response data is logged.",
                    }
                ),
                flush=True,
            )
            if args.once:
                raise SystemExit(1) from None
        if args.once:
            break
        sleep(args.drain_delay_seconds if more_work else args.interval_seconds)


if __name__ == "__main__":
    main()
