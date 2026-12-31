"""Spec 024: questionnaires with two months of named answers, on top of seed_e2e.

Runs in process against the throwaway local database only (same environment as
the E2E backend). Everything is synthetic. The previous month is made by
answering for real through the application and then moving those attempts back,
so scores, sealing and reversal are the application's own; the monthly
snapshots are then rebuilt by the application's backfill.

Adds the key ``questionnaires`` to the seed JSON (E2E_SEED_OUT).
"""

import json
import random
from datetime import UTC, date, datetime, timedelta
from os import environ
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import settings
from app.core.security import create_employee_access_token, hash_password
from app.database.session import get_sessionmaker
from app.main import app
from app.models import Employee, Team, TeamMember
from app.models.assessments import AssessmentAssignmentRule, AssessmentRuleGrant
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign

EMPLOYEE_PASSWORD = "E2e-Employee-Password-1"
EVERYONE = {"include": [{"conditions": [{"type": "everyone"}]}], "exclude": []}

# code, title, Arabic title, classification, family, group, never to AI, {topic: number of items}
TESTS = [
    # Not "JS": the anonymous staff survey scenarios publish that code themselves.
    ("JSQ", "Job satisfaction", "الرضا الوظيفي", "anonymous", "company", None, False,
     {"Pay and benefits": 3, "Recognition": 3, "Working conditions": 3}),
    ("TI", "Plans to stay", "نية البقاء في العمل", "anonymous", "company", None, True, {"Intention to leave": 3}),
    ("OJ", "Fairness at work", "العدالة في العمل", "anonymous", "company", None, False,
     {"Fair outcomes": 3, "Fair process": 3, "Respect": 3}),
    ("SS", "Support at work", "الدعم في العمل", "anonymous", "company", None, False,
     {"Support from manager": 3, "Support from colleagues": 3}),
    ("HRE", "HR services", "خدمات الموارد البشرية", "anonymous", "company", None, False, {"HR effectiveness": 4}),
    ("PEOU", "Ease of using our tools", "سهولة استخدام أدواتنا", "anonymous", "company", None, False, {"Ease of use": 4}),
    ("PU", "Usefulness of our tools", "فائدة أدواتنا", "anonymous", "company", None, False, {"Usefulness": 4}),
    ("BFT", "Big Five traits", "السمات الخمس الكبرى", "identified", "person", "profile", False,
     {"Openness": 4, "Conscientiousness": 4, "Extraversion": 4, "Agreeableness": 4, "Neuroticism": 4}),
    ("RIA30", "Career interests (RIASEC)", "الميول المهنية", "identified", "person", "profile", False,
     {"Realistic": 3, "Investigative": 3, "Artistic": 3, "Social": 3, "Enterprising": 3, "Conventional": 3}),
    ("ASP", "Career aspiration", "الطموح المهني", "identified", "person", "profile", False,
     {"Leadership aspiration": 3, "Growth aspiration": 3}),
    ("PCO", "Career orientation", "التوجه المهني", "identified", "person", "profile", False,
     {"Self-direction": 3, "Values-driven": 3}),
    ("PSY", "Psychological capital", "رأس المال النفسي", "identified", "person", "checkin", False,
     {"Hope": 3, "Efficacy": 3, "Resilience": 3, "Optimism": 3}),
    ("RCL", "Role clarity", "وضوح الدور", "identified", "person", "checkin", False, {"Role clarity": 4}),
    ("CPC", "Work load", "عبء العمل", "identified", "person", "checkin", False, {"Demands": 3, "Control": 3}),
]
DRAFT = ("NEW1", "Team communication", "التواصل في الفريق")
TEAMS = {"c": "Marketing", "d": "Admissions", "e": "Finance", "solo": "Legal"}
# key, name, teams. Nobody here may share a name, email or code with seed_houses.py: both can be in one database.
PEOPLE = [
    ("nour", "Noha Nagy", ["a"]), ("tarek", "Tamer Talaat", ["b"]), ("mona", "Mai Mostafa", ["b"]),
    ("salma", "Sahar Said", ["c"]), ("youssef", "Youssef Yehia", ["c"]), ("hady", "Hady Hassan", ["c"]),
    ("rana", "Rana Ragab", ["d"]), ("karim", "Kamal Kandil", ["d"]), ("farah", "Farah Fathy", ["d"]),
    ("amir", "Amir Adly", ["e"]), ("dalia", "Dalia Diab", ["e"]), ("sole", "Sole Solo", ["solo"]),
    ("two", "Tala Twoteams", ["c", "d"]), ("both", "Basel Both", ["b", "e"]), ("none", "Nada Noteam", []),
]


class Api:
    def __init__(self, client, token):
        self.client, self.headers = client, {"Authorization": f"Bearer {token}"}

    def __call__(self, method, path, body=None, status=(200, 201)):
        response = self.client.request(method, "/api/v1" + path, json=body, headers=self.headers)
        if response.status_code not in status:
            raise SystemExit(f"{method} {path}: {response.status_code} {response.text[:600]}")
        return response.json().get("data")


def login(client, path, email, password):
    response = client.post("/api/v1" + path, json={"email": email, "password": password})
    if response.status_code != 200:
        raise SystemExit(f"sign in failed: {response.status_code} {response.text[:300]}")
    return Api(client, response.json()["data"]["access_token"])


def build(api, code, title, title_ar, classification, topics, *, publish=True):
    parent = api("POST", "/hci/content/instruments",
                 {"code": code, "title": title, "module": {"anonymous": "M4", "restricted": "M3"}.get(classification, "M1"), "classification": classification})
    items, dimensions, number = [], [], 0
    for topic, count in topics.items():
        ids = []
        for _ in range(count):
            number += 1
            ids.append(f"Q{number}")
            items.append({"original_id": f"Q{number}", "prompt": f"{topic}: statement {number}",
                          "prompt_ar": f"عبارة {number} عن {title_ar}", "kind": "scale",
                          "scale_min": 1, "scale_max": 10})
        # BFT carries reversed items, as the real paper does.
        dimensions.append({"name": topic, "item_ids": ids, "reverse_ids": ids[-1:] if code == "BFT" else [],
                           "method": "mean"})
    draft = api("POST", f"/hci/content/instruments/{parent['id']}/versions", {
        "label": "v1", "items": items,
        "source": {"document_name": "Synthetic", "source_version": "1", "sha256": "b" * 64,
                   "scientific_references": ["Synthetic"], "instructions": "Answer for yourself."}})
    current = api("PUT", f"/hci/content/versions/{draft['id']}/assessor?expected_revision=1",
                  {"scoring_methodology": "Mean of the topic's items", "answer_keys": []})
    current = api("PUT", f"/hci/versions/{draft['id']}/scoring", {
        "expected_revision": current["revision"], "source_reference": "Synthetic", "keys": {}, "dimensions": dimensions})
    if publish:
        current = api("POST", f"/hci/content/versions/{draft['id']}/actions/submit",
                      {"expected_revision": current["revision"]})
        api("POST", f"/hci/content/versions/{draft['id']}/publish", {
            "expected_revision": current["revision"], "source_fidelity_confirmed": True,
            "rights_confirmed": True, "approval_reference": "Synthetic"})
    return parent["id"]


def give(api, instrument_id):
    body = {"instrument_id": instrument_id, "audience": EVERYONE, "delivery": "assigned",
            "request_key": f"seed-{uuid4().hex}"}
    response = api.client.post("/api/v1/assessments/rules", json=body, headers=api.headers)
    if response.status_code == 409:
        details = response.json()["error"].get("details") or {}
        body["confirm_count"] = details["count"]
        return api("POST", "/assessments/rules", body)["id"]
    if response.status_code != 201:
        raise SystemExit(f"assign: {response.status_code} {response.text[:600]}")
    return response.json()["data"]["id"]


def answer_all(db_factory, person_api, employee_id, rules, month, mood, *, skip=(), flat=()):
    """Answer this person's open papers. ``mood`` shifts the topic levels month to month."""
    with db_factory() as db:
        rows = db.execute(
            select(HciAssignment.id, HciAssignment.revision, HciCampaign.instrument_code)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .where(HciAssignment.employee_id == employee_id, HciAssignment.rule_id.in_(rules),
                   HciAssignment.status == "assigned")).all()
    topics = {t[0]: t[7] for t in TESTS}
    for identity, revision, code in rows:
        if code in skip:
            continue
        started = person_api("POST", f"/hci/me/assignments/{identity}/start", {
            "expected_revision": revision, "consent": True, "language": "en", "capture_notice_accepted": True})
        answers, number = {}, 0
        for topic, count in topics[code].items():
            rng = random.Random(f"{employee_id if month else ''}{topic}{employee_id}")
            level = rng.uniform(3.5, 8.5) + mood.get(topic, 0)
            for _ in range(count):
                number += 1
                value = 7 if code in flat else max(1, min(10, round(level + rng.uniform(-1, 1))))
                answers[f"Q{number}"] = value
        person_api("POST", f"/hci/me/assignments/{identity}/submit",
                   {"expected_revision": started["revision"], "answers": answers})


def main() -> None:
    if "neon.tech" in settings.database_url or "127.0.0.1" not in settings.database_url:
        raise SystemExit("seed_questionnaires refuses to run against a non-local database.")
    seed_file = environ["E2E_SEED_OUT"]
    with open(seed_file, encoding="utf-8") as handle:
        seed = json.load(handle)
    factory = get_sessionmaker()
    company_id = UUID(seed["companyId"])
    now = datetime.now(UTC)
    with factory() as db:
        password = hash_password(EMPLOYEE_PASSWORD)
        teams = {key: UUID(value["id"]) for key, value in seed["teams"].items()}
        for key, name in TEAMS.items():
            team = Team(company_id=company_id, name=name, status="active")
            db.add(team)
            db.flush()
            teams[key] = team.id
        people = {key: UUID(value["id"]) for key, value in seed["employees"].items() if key != "archive"}
        emails = {key: value["email"] for key, value in seed["employees"].items()}
        for index, (key, name, member_of) in enumerate(PEOPLE):
            person = Employee(company_id=company_id, name=name, email=f"q-{key}@e2e.example.com",
                              employee_code=f"E2E-Q{index:02d}", job_title="Specialist", status="active",
                              timezone="Africa/Cairo", portal_password_hash=password,
                              start_date=date(now.year - 1, 1, 1))
            db.add(person)
            db.flush()
            people[key], emails[key] = person.id, person.email
            for team in member_of:
                db.add(TeamMember(team_id=teams[team], employee_id=person.id, status="active",
                                  joined_at=now - timedelta(days=300)))
        db.commit()

    with TestClient(app) as client:
        api = login(client, "/auth/login", seed["admins"]["super"]["email"], seed["adminPassword"])
        tests = {}
        for code, title, title_ar, classification, *_rest, topics in TESTS:
            tests[code] = build(api, code, title, title_ar, classification, topics)
        tests["NEW1"] = build(api, *DRAFT, "identified", {"Openness to feedback": 3}, publish=False)
        # A draft without questions cannot be published.
        tests["NEW2"] = api("POST", "/assessments/bank", {
            "code": "NEW2", "title": "Unfinished draft", "track": "open", "assessment_kind": "questionnaire"})["instrument_id"]
        tests["WELLBEING"] = build(api, "WELLBEING", "Well-being check-in", "استبيان الرفاه", "restricted",
                                   {"Energy": 3, "Rest": 3})
        with factory() as db:
            for code, _t, _a, _c, family, group, excluded, _topics in TESTS:
                row = db.get(HciInstrument, UUID(tests[code]))
                row.family, row.family_group, row.ai_excluded = family, group, excluded
                row.languages = ["en", "ar"]
                row.assessment_kind = "checkin" if group == "checkin" else "questionnaire"
            row = db.get(HciInstrument, UUID(tests["WELLBEING"]))
            row.family, row.family_group, row.ai_excluded = "person", "checkin", True
            row.assessment_kind = "wellbeing"
            db.commit()

        sessions = {key: Api(client, create_employee_access_token(employee_id=value, company_id=company_id))
                    for key, value in people.items()}
        with factory() as db:
            from app.services.hci_governance import active_catalog
            zone = active_catalog(db, company_id)["configuration"]["scheduling"]["timezone"]

        # Previous month: everyone but one person answers; then the attempts are moved back.
        first = [UUID(give(api, tests[t[0]])) for t in TESTS]
        for key, person_api in sessions.items():
            if key != "rana":
                answer_all(factory, person_api, people[key], first, 0, {}, skip={"PSY", "RCL"} if key == "karim" else ())
        shift_months(factory, first, zone, now)
        with factory() as db:
            # One person changed team between the two months.
            moved = db.scalar(select(TeamMember).where(TeamMember.employee_id == people["hady"]))
            moved.status = "removed"
            db.add(TeamMember(team_id=teams["d"], employee_id=people["hady"], status="active",
                              joined_at=now - timedelta(days=2)))
            db.commit()

        # This month: profile papers are not repeated; Job satisfaction was saved twice.
        again = [UUID(give(api, tests[t[0]])) for t in TESTS if t[5] != "profile"]
        mood = {"Recognition": 1.6, "Support from manager": -1.8, "Role clarity": 0.9, "Demands": -0.7}
        for key, person_api in sessions.items():
            if key in {"amir", "late"}:
                continue  # still due this month
            answer_all(factory, person_api, people[key], again, 1, mood, flat={"JSQ"} if key == "tarek" else ())

    rebuild(factory, company_id)
    seed["questionnaires"] = {
        "timezone": zone, "tests": tests, "teams": {k: str(v) for k, v in teams.items()},
        "people": {k: {"id": str(v), "email": emails[k]} for k, v in people.items()}}
    with open(seed_file, "w", encoding="utf-8") as handle:
        json.dump(seed, handle, indent=2)
    print(f"questionnaire seed complete: {len(people)} people, {len(tests)} tests")


def shift_months(factory, rules, zone, now) -> None:
    """Move the attempts of ``rules`` to the middle of the previous month and end the rules."""
    from zoneinfo import ZoneInfo

    local = now.astimezone(ZoneInfo(zone))
    middle = (local.replace(day=1) - timedelta(days=1)).replace(day=15, hour=11, minute=0).astimezone(UTC)
    with factory() as db:
        for rule in db.scalars(select(AssessmentAssignmentRule).where(AssessmentAssignmentRule.id.in_(rules))):
            rule.created_at, rule.status, rule.ended_at, rule.next_run_at = middle, "ended", middle + timedelta(days=7), None
        campaigns = set()
        for row in db.scalars(select(HciAssignment).where(HciAssignment.rule_id.in_(rules))):
            campaigns.add(row.campaign_id)
            row.created_at = middle
            if row.submitted_at is not None:
                row.started_at, row.submitted_at = middle, middle + timedelta(minutes=6)
            else:
                row.status = "expired"
        for grant in db.scalars(select(AssessmentRuleGrant).where(AssessmentRuleGrant.rule_id.in_(rules))):
            grant.granted_at = middle
        for campaign in db.scalars(select(HciCampaign).where(HciCampaign.id.in_(campaigns))):
            campaign.opens_at, campaign.closes_at = middle - timedelta(days=1), middle + timedelta(days=7)
        db.commit()


def rebuild(factory, company_id) -> None:
    """Drop the snapshots written during seeding and run the real backfill."""
    from app.models.questionnaires import (AssessmentPeriod, AssessmentPeriodFigure,
                                           AssessmentPeriodParticipation, AssessmentPeriodScore)
    from app.services import assessment_periods

    with factory() as db:
        for model in (AssessmentPeriodFigure, AssessmentPeriodParticipation, AssessmentPeriodScore, AssessmentPeriod):
            db.query(model).filter(model.company_id == company_id).delete()
        # Answers took milliseconds here; give them a believable duration except one person's.
        rushed = db.scalar(select(Employee.id).where(Employee.company_id == company_id, Employee.name == "Mai Mostafa"))
        for row in db.scalars(select(HciAssignment).where(
                HciAssignment.company_id == company_id, HciAssignment.submitted_at.is_not(None))):
            if row.employee_id != rushed:
                row.started_at = row.submitted_at - timedelta(minutes=6)
        db.commit()
        for _ in range(50):
            result = assessment_periods.run_due(db, company_id, datetime.now(UTC))
            db.commit()
            if not result.get("more_work_likely"):
                break


if __name__ == "__main__":
    main()
