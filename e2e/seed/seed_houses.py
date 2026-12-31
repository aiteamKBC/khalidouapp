"""Add two auction houses (spec 023) to the throwaway E2E database: people, teams with arms, and work in
every state. Run by ``lib/houses.ts`` after ``seed_e2e.py``; the tests and ``lib/houses-demo.ts`` use it.

Everything goes through the real routes, inside this process, with the steps the backend tests use
(``backend/tests/auction_*_world.py``). So no state is here that a person could not have reached. Only the
clock is moved afterwards, for points of earlier months. All names are invented.
"""

import json
from datetime import datetime, timedelta
from os import environ
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from app.core.config import settings
from app.core.security import create_jwt_token, hash_password
from app.database.session import get_sessionmaker
from app.main import app
from app.models import AdminUser, Company, Employee, EmployeeWorkProfile, Team, TeamArms, TeamMember
from auction_points_world import back
from auction_request_world import answered, asked, declined
from auction_routine_world import again, bid_and_win, change, dated, start
from auction_strike_world import fail, strike
from auction_world import (
    accept,
    acceptors,
    answer_share,
    award,
    award_parts,
    award_units,
    bid_parts_of,
    bid_units,
    bulk,
    cancel,
    close,
    hand_in,
    offer,
    open_ticket,
    piece_of,
    publish_new,
    rest,
    run,
    send_bid,
    split,
)
from seed_e2e import ADMIN_PASSWORD, ALL_DAYS, EMPLOYEE_PASSWORD, TIMEZONE, shift_around
from test_auction_evidence import shot
from test_auction_tasks import dash, new, portal
from test_hci_foundation import data

PLAN = ("plan.txt", b"Invented plan", "text/plain")
# key, name, code, team or None
PEOPLE = [
    ("nour", "Nour Nabil", "E2E-101", "design"),
    ("yara", "Yara Younes", "E2E-102", "design"),
    ("karim", "Karim Kamal", "E2E-103", "design"),
    ("salma", "Salma Samir", "E2E-104", "video"),
    ("tarek", "Tarek Taha", "E2E-105", "video"),
    ("huda", "Huda Hany", "E2E-106", "ai"),
    ("omar", "Omar Osman", "E2E-107", "ai"),  # the same person as the manager "omar"
    ("mona", "Mona Magdy", "E2E-108", None),  # the same person as the manager "mona"
    ("laila", "Laila Lotfy", "E2E-109", None),  # manages a house from the portal: no dashboard account
]
TEAMS = {
    "design": ("House Design", "plum", "roundel"),
    "video": ("House Video", "crimson", "saltire"),
    "ai": ("House AI", "graphite", "pile"),
}


def refuse_anything_else():
    url = make_url(settings.database_url)
    port = 55432 + int(environ.get("KHALIDUO_E2E_PORT_OFFSET", "0"))
    if (url.host, url.port, url.database) != ("127.0.0.1", port, "khaliduo_e2e"):
        raise SystemExit("seed_houses refuses to run against any other database.")
    if not settings.auction_houses_enabled:
        raise SystemExit("seed_houses needs AUCTION_HOUSES_ENABLED.")


def people(db, company_id):
    """Teams, employees and the two managers with a dashboard account. Omar and Mona are
    one person each with both kinds of account; Omar also works in a team."""
    now = datetime.now(ZoneInfo(TIMEZONE))
    teams = {
        key: Team(company_id=company_id, name=name, status="active")
        for key, (name, _color, _shape) in TEAMS.items()
    }
    db.add_all(teams.values())
    db.flush()
    # All three crests at once. Chosen one by one, a crest can still be the automatic one of the next team,
    # which depends on how many teams the runs before this left behind.
    db.add_all(
        TeamArms(company_id=company_id, team_id=teams[key].id, color=color, shape=shape)
        for key, (_name, color, shape) in TEAMS.items()
    )
    db.flush()
    employees = {}
    for key, name, code, team in PEOPLE:
        person = Employee(
            company_id=company_id, name=name, email=f"{key}@e2e.example.com", employee_code=code,
            job_title="Specialist", timezone=TIMEZONE, status="active",
            portal_password_hash=hash_password(EMPLOYEE_PASSWORD),
            start_date=now.date() - timedelta(days=700),
        )  # fmt: skip
        db.add(person)
        db.flush()
        if team:
            db.add(TeamMember(team_id=teams[team].id, employee_id=person.id, status="active"))
        shift_start, shift_end = shift_around(now, 30)
        db.add(
            EmployeeWorkProfile(
                company_id=company_id, employee_id=person.id, shift_start=shift_start,
                shift_end=shift_end, working_days=ALL_DAYS, weekly_off_days=[],
                required_daily_minutes=480, break_rules=[], profile_completed_at=now,
            )
        )  # fmt: skip
        employees[key] = person
    managers = {}
    for key, name in (("mona", "Mona Magdy"), ("omar", "Omar Osman")):
        managers[key] = AdminUser(
            company_id=company_id, name=name, email=f"{key}@e2e.example.com",
            password_hash=hash_password(ADMIN_PASSWORD), role="team_owner", status="active",
            data_scope="assigned_teams",
            employee_id=employees[key].id,
        )  # fmt: skip
        db.add(managers[key])
    db.commit()
    return teams, employees, managers


def token(admin):
    return {
        "Authorization": "Bearer "
        + create_jwt_token(
            subject=admin.id, company_id=admin.company_id, token_type="access",
            expires_delta=timedelta(minutes=30), extra_claims={"role": admin.role},
        )
    }  # fmt: skip


def finished(h, title, key, points, months_ago, day=10, **task):
    """Given, handed in and accepted, in an earlier month."""
    task_id = new(h, title, key, points=points, **task)["id"]
    data(hand_in(h, task_id, key))
    data(accept(h, task_id))
    if months_ago:
        month = back(months_ago)
        dated(
            h, task_id, awarded=f"{month}-0{max(day - 6, 1)} 09:00",
            handed_in=[f"{month}-{day - 1:02} 14:00"], posted=f"{month}-{day:02} 12:00",
        )  # fmt: skip
    return task_id


def history(design, ai):
    """Posted points in five months, so that places move and the lines have a shape."""
    for months_ago, prices in enumerate(
        [{"nour": 60, "yara": 45, "salma": 30, "karim": 20}, {"yara": 80, "nour": 55, "karim": 35},
         {"nour": 40, "salma": 70, "tarek": 25}, {"karim": 90, "yara": 30, "tarek": 45},
         {"nour": 25, "salma": 50}]
    ):  # fmt: skip
        for key, points in prices.items():
            finished(design, f"Finished {months_ago + 1} by {key}", key, points, months_ago)
    for months_ago, points in enumerate([35, 50, 20]):
        finished(ai, f"Prompt library {months_ago + 1}", "huda", points, months_ago)


def design_house(h):
    """Every state one task can be in. Returns the ids by what they show."""
    ids = {}
    ids["open"] = publish_new(
        h, "Poster for the winter fair", description="One poster, two sizes.",
        checklist=["First draft", "Final files"], files=[PLAN],
        metrics=[{"metric_id": "m1", "score": 7}], priority="high", labels=["print"],
    )["id"]  # fmt: skip
    data(send_bid(h, ids["open"], "yara", 30, proposal="YARA-SEALED-PROPOSAL"))
    data(send_bid(h, ids["open"], "salma", 25, proposal="SALMA-SEALED-PROPOSAL"))
    ids["waiting"] = publish_new(h, "Icons for the library")["id"]
    for key, points in (("nour", 40), ("yara", 28), ("salma", 33)):
        data(send_bid(h, ids["waiting"], key, points, proposal=f"Invented plan of {key}"))
    close(h, ids["waiting"])
    ids["no_bids"] = publish_new(h, "Banner nobody wanted")["id"]
    close(h, ids["no_bids"])
    ids["cancelled"] = publish_new(h, "Leaflet that was cancelled")["id"]
    cancel(h, ids["cancelled"])

    ids["held"] = new(h, "Menu cards", "yara", points=30, checklist=["Collect the texts"])["id"]
    ids["working"] = new(h, "Photo retouching", "salma", points=45)["id"]
    data(portal(h, "POST", f"/tasks/{ids['working']}/move", key="salma", json={"column_id": "c3"}))
    ids["blocked"] = new(h, "Shop window", "yara", points=20)["id"]
    data(dash(h, "POST", f"/tasks/{ids['blocked']}/block", json={"reason": "No measurements yet"}))
    ids["shared"] = new(h, "Annual report", "nour", points=80)["id"]
    data(offer(h, ids["shared"], "yara", 25, by="nour"))
    data(answer_share(h, ids["shared"], "yara"))
    data(offer(h, ids["shared"], "salma", 10, by="nour"))
    ids["submitted"] = new(h, "Name badges", "salma", points=15)["id"]
    data(hand_in(h, ids["submitted"], "salma", note="Badges are in the folder", files=[PLAN]))
    ids["ticket"] = new(h, "Booklet cover", "yara", points=35)["id"]
    data(hand_in(h, ids["ticket"], "yara", note="First version"))
    data(open_ticket(h, ids["ticket"], title="Wrong size", body="It has to be A5."))
    ids["returned"] = publish_new(h, "Road signs")["id"]
    for key, points in (("tarek", 22), ("nour", 26), ("karim", 31)):
        data(send_bid(h, ids["returned"], key, points))
    close(h, ids["returned"])
    data(award(h, ids["returned"], "tarek"))
    data(fail(h, ids["returned"], reason="Not started in time"))
    ids["archived"] = new(h, "Old flyer", "yara", points=10)["id"]
    data(run(h, ids["archived"], "archive", "lead", reason="No longer needed", confirm_closes=True))
    # Work asked for without an auction, in the states the lists show.
    ids["asked"] = wished(h, "Sign for the lift", "karim", points=18, deadline="2031-01-10", files=[PLAN])
    ids["offered"] = wished(h, "Photos of the entrance", "karim", points=60)
    data(answered(h, ids["offered"], points=45, note="Two photos are enough"))
    ids["declined"] = wished(h, "New chairs", "karim", points=12)
    data(declined(h, ids["declined"], reason="The office buys these"))
    ids["agreed"] = wished(h, "Urgent price list", "karim", points=25)
    data(answered(h, ids["agreed"]))
    return ids


def wished(h, title, key, **fields):
    return data(asked(h, key, title, **fields), 201)["task_id"]


def lots(h):
    """Bulk: awarded with a rest in auction, and waiting. Split: waiting, and awarded."""
    ids = {"bulk": publish_new(h, "1,000 product photos", auction=bulk(1000))["id"]}
    for key, units, price in (("nour", 100, 0.4), ("yara", 300, 0.3), ("salma", 200, 0.35)):
        data(bid_units(h, ids["bulk"], key, units, price))
    close(h, ids["bulk"])
    data(award_units(h, ids["bulk"], ("yara", 300), ("salma", 200), ("nour", 100)))
    piece = piece_of(h, ids["bulk"], "yara")
    data(hand_in(h, piece, "yara"))
    data(accept(h, piece))
    data(rest(h, ids["bulk"], "relist", left=400, lot_size=200, min_points=0.3, max_points=0.5))
    ids["bulk_waiting"] = publish_new(h, "600 captions", auction=bulk(600))["id"]
    for key, units, price in (("nour", 400, 0.35), ("salma", 300, 0.4)):
        data(bid_units(h, ids["bulk_waiting"], key, units, price))
    close(h, ids["bulk_waiting"])
    ids["split_waiting"] = publish_new(h, "New website", auction=split())["id"]
    data(send_bid(h, ids["split_waiting"], "nour", 120))
    data(bid_parts_of(h, ids["split_waiting"], "yara", {"Header": 30, "Footer": 20}))
    data(bid_parts_of(h, ids["split_waiting"], "salma", {"Pages": 60}))
    close(h, ids["split_waiting"])
    ids["split"] = publish_new(h, "Brand book", auction=split())["id"]
    data(bid_parts_of(h, ids["split"], "yara", {"Header": 25}))
    data(bid_parts_of(h, ids["split"], "salma", {"Footer": 35, "Pages": 40}))
    close(h, ids["split"])
    data(award_parts(h, ids["split"], {"Header": "yara", "Footer": "salma"}))
    return ids


def routine(h):
    """Three finished versions in three months and a fourth in auction; and one routine stopped."""
    task_id, routine_id = start(h, "Monthly newsletter", {"en": "Newsletter", "ar": "النشرة"}, description="Eight pages")
    task_ids = [task_id]
    for number, (winner, prices) in enumerate(
        [("yara", {"yara": 40, "nour": 45}), ("nour", {"nour": 35}),
         ("yara", {"yara": 30, "salma": 34, "nour": 38})], start=1
    ):  # fmt: skip
        if number > 1:
            task_ids.append(again(h, routine_id, number, "Monthly newsletter", description="Eight pages"))
        bid_and_win(h, task_ids[-1], winner, **prices)
        data(hand_in(h, task_ids[-1], winner))
        data(accept(h, task_ids[-1]))
        month = back(4 - number)
        dated(
            h, task_ids[-1], awarded=f"{month}-03 09:00", handed_in=[f"{month}-08 14:00"],
            posted=f"{month}-09 12:00",
        )  # fmt: skip
    task_ids.append(again(h, routine_id, 4, "Monthly newsletter", description="Eight pages"))
    _stopped, stopped_id = start(h, "Window display", {"en": "Window display", "ar": ""})
    data(change(h, stopped_id, active=False))
    return {"routine": routine_id, "versions": task_ids, "routine_stopped": stopped_id}


def ai_house(h):
    """The house of the manager who is an employee too, and may hold work in it himself."""
    ids = {"open": publish_new(h, "Voice assistant scripts")["id"]}
    data(send_bid(h, ids["open"], "huda", 35))
    ids["own"] = new(h, "Test the new model", "omar", points=25, actor="owner")["id"]
    acceptors(h, "huda")  # an employee accepts before the managers
    ids["tester"] = new(h, "Data labels", "nour", points=20)["id"]
    data(hand_in(h, ids["tester"], "nour", note="Labels are done"))
    shot(h, "nour", ids["tester"], timedelta(0))  # an invented picture, plain blue
    return ids


def main():
    refuse_anything_else()
    path = environ["E2E_SEED_OUT"]
    with open(path, encoding="utf-8") as handle:
        out = json.load(handle)
    if "houses" in out:
        print("Auction houses are seeded already.")
        return
    factory = get_sessionmaker()
    with factory() as db:
        company = db.query(Company).filter_by(name="Khaliduo E2E").one()
        teams, employees, managers = people(db, company.id)
        accounts = {row.email.split("@")[0]: row for row in db.query(AdminUser).all()}
        admins = {"owner": accounts["super"], "hr": accounts["hr"], **managers}
        db.expunge_all()
    headers = {key: token(admin) for key, admin in admins.items()}
    client = TestClient(app)

    def view(manager):
        """What the shared steps expect. "lead" is the manager of the house at hand."""
        return SimpleNamespace(
            client=client, factory=factory, company_id=company.id, employees=dict(employees),
            admins={**admins, "lead": admins[manager]},
            headers={**headers, "lead": headers[manager]}, house=None,
        )  # fmt: skip

    design, ai = view("mona"), view("omar")
    for key, (_name, color, shape) in TEAMS.items():
        arms = {"color": color, "shape": shape}
        data(dash(design, "PUT", f"/teams/{teams[key].id}/arms", "owner", json=arms))
    for h, names, own, managing in (
        (design, ("Studio house", "بيت الاستوديو"), ("design", "video"), ("mona", "laila")),
        (ai, ("AI house", "بيت الذكاء"), ("ai", "design"), ("omar",)),
    ):
        body = {
            "name": dict(zip(("en", "ar"), names, strict=True)),
            "team_ids": [str(teams[key].id) for key in own],
            "manager_ids": [str(employees[key].id) for key in managing],
        }
        h.house = data(dash(h, "POST", "", "owner", json=body), 201)["id"]

    history(design, ai)
    tasks = {**design_house(design), **lots(design), **routine(design)}
    ai_tasks = ai_house(ai)
    # The third strike bans Tarek; the others keep their right to bid.
    for key, times in (("huda", 1), ("salma", 2), ("tarek", 3)):
        h = ai if key == "huda" else design
        for _ in range(times):
            data(strike(h, key, reason="Invented reason"))

    def shown(row):
        return {"id": str(row.id), "email": row.email, "name": row.name}

    out["admins"] |= {key: shown(admin) for key, admin in managers.items()}
    out["employees"] |= {
        key: {**shown(person), "code": person.employee_code} for key, person in employees.items()
    }
    out["teams"] |= {f"h_{key}": {"id": str(t.id), "name": t.name} for key, t in teams.items()}
    out["houses"] = {
        "design": {"id": design.house, "name": "Studio house", "tasks": tasks},
        "ai": {"id": ai.house, "name": "AI house", "tasks": ai_tasks},
    }
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(out, handle, indent=2)
    print(f"Auction houses seeded: {design.house}, {ai.house}")


if __name__ == "__main__":
    main()
