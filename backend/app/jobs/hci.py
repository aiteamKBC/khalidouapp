"""Run bounded HCI recurrence, reminders and retention with existing environment.

python -m app.jobs.hci --company UUID --admin UUID --once
Omit --once only in an explicitly configured supervised worker. No email is sent.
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
        return maintain(db, context_for(db, admin), 100)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--company", type=UUID, required=True)
    parser.add_argument("--admin", type=UUID, required=True)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    while True:
        try:
            print(json.dumps(run(args.company, args.admin)), flush=True)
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
        sleep(60)


if __name__ == "__main__":
    main()
