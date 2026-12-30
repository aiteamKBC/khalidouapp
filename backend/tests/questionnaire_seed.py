"""Synthetic questionnaires with sealed results, for the spec 024 snapshot tests.

``World`` writes finished attempts straight to the database, so a test chooses
the month, the scores and the answers. It uses the shared HCI fixture company:
``visible`` and ``leademp`` are in "Fixture team", ``hidden`` is in "Other team".
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import delete, select

from app.core.hci_private import seal
from app.models import Employee, Team, TeamMember
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services import assessment_periods


def moment(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


class World:
    def __init__(self, h):
        self.h = h
        self.company_id = h.company_id
        self.admin_id = h.admins["owner"].id

    def add(self, *rows):
        with self.h.factory() as db:
            db.add_all(rows)
            db.commit()
        return rows[0].id

    def person(self, name, team_id=None, **values):
        key = uuid4().hex[:10]
        employee_id = self.add(
            Employee(
                company_id=self.company_id,
                name=name,
                email=f"{key}@example.invalid",
                employee_code=key,
                status="active",
                **values,
            )
        )
        if team_id:
            self.join(employee_id, team_id)
        return employee_id

    def team(self, name):
        return self.add(Team(company_id=self.company_id, name=name, status="active"))

    def join(self, employee_id, team_id, joined="2026-01-01"):
        return self.add(
            TeamMember(
                team_id=team_id,
                employee_id=employee_id,
                status="active",
                role="member",
                joined_at=moment(joined),
            )
        )

    def test(self, code, family="company", group=None, **values):
        instrument = HciInstrument(
            id=uuid4(),
            company_id=self.company_id,
            code=code,
            title=values.pop("title", f"Test {code}"),
            module="M1",
            classification="identified",
            family=family,
            family_group=group,
            **values,
        )
        version = HciContentVersion(
            id=uuid4(),
            company_id=self.company_id,
            instrument_id=instrument.id,
            sequence=1,
            label="v1",
            status="published",
            created_by_admin_user_id=self.admin_id,
        )
        with self.h.factory() as db:
            db.add(instrument)
            db.flush()
            db.add(version)
            db.commit()
        return instrument.id, version.id

    def campaign(self, test, opens, closes):
        return self.add(
            HciCampaign(
                id=uuid4(),
                company_id=self.company_id,
                version_id=test[1],
                title="Synthetic",
                purpose="Synthetic",
                consent_text="Synthetic",
                opens_at=moment(opens),
                closes_at=moment(closes),
                timezone="Europe/London",
                status="active",
                classification="identified",
                instrument_code="SYN",
                request_key=uuid4().hex,
                created_by_admin_user_id=self.admin_id,
            )
        )

    def attempt(self, campaign_id, employee_id, submitted=None, scores=None, **values):
        """One attempt; submitted with ``scores`` ({topic: score}) when a time is given."""
        identity = uuid4()
        at = moment(submitted) if submitted else None
        seconds = values.pop("seconds", 600)
        answers = values.pop("answers", {"Q1": 3, "Q2": 7})
        scale = values.pop("scale", (1, 10))
        result = {
            "dimensions": {
                name: {
                    "score": score,
                    "scale_min": scale[0],
                    "scale_max": scale[1],
                    "state": "complete" if score is not None else "insufficient_answers",
                }
                for name, score in (scores or {}).items()
            }
        }
        row = HciAssignment(
            id=identity,
            company_id=self.company_id,
            campaign_id=campaign_id,
            employee_id=employee_id,
            status="submitted" if at else "assigned",
            track="open",
            form_sha256="0" * 64,
            question_sha256="0" * 64,
            encrypted_form="synthetic",
            started_at=at - timedelta(seconds=seconds) if at else None,
            submitted_at=at,
            encrypted_answers=seal(answers, self.company_id, identity, "answers") if at else None,
            encrypted_result=seal(result, self.company_id, identity, "result") if at else None,
            **values,
        )
        return self.add(row)

    def answer(self, test, employee_id, submitted, scores, **values):
        """A campaign of the answer's own month with this one submitted attempt."""
        month = submitted[:7]
        campaign_id = self.campaign(test, f"{month}-01T09:00", f"{month}-28T09:00")
        return self.attempt(campaign_id, employee_id, submitted, scores, **values)

    def close(self):
        """Memberships first: PostgreSQL checks them when the fixture deletes people."""
        with self.h.factory() as db:
            db.execute(
                delete(TeamMember).where(
                    TeamMember.employee_id.in_(
                        select(Employee.id).where(Employee.company_id == self.company_id)
                    )
                )
            )
            db.commit()

    def run(self, now, limit=24):
        with self.h.factory() as db:
            return assessment_periods.run_due(db, self.company_id, moment(now), limit=limit)
