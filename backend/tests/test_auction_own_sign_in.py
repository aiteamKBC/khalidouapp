"""Spec 023: linking a dashboard account to an employee, or taking the link back, never changes how
either signs in (contract-managers.md, "Sign-in").

"lead" is a dashboard account and "ana" an employee, with different names, emails and passwords unless
a test says otherwise. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from auction_manager_world import account_row
from auction_world import add_person, fixture_team, link_account, person_id, refused
from test_auction_account_links import link, unlink
from test_auction_tasks import dash, h, rows  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from test_identity_workflows import employee_onboarding_payload
from app.api.v1 import auth, employee_auth
from app.core.security import hash_password, verify_password
from app.models import AdminUser, Employee
from app.services.person_access import sync_linked_employee_password

ACCOUNT = ("Lead Invented", "lead.invented@example.com", "Invented-account-1")
PERSON = ("Ana Invented", "ana.invented@example.com", "Invented-portal-1")


def give_sign_ins(h, account=ACCOUNT, person=PERSON):
    with h.factory() as db:
        row = db.get(AdminUser, h.admins["lead"].id)
        row.name, row.email, row.password_hash = *account[:2], hash_password(account[2])
        row = db.get(Employee, h.employees["ana"].id)
        row.name, row.email, row.portal_password_hash = *person[:2], hash_password(person[2])
        db.commit()


@pytest.fixture()
def two(h, monkeypatch):
    for module in (auth, employee_auth):  # these tests sign in more often than a person does
        monkeypatch.setattr(module, "enforce_rate_limit", lambda *_args, **_kwargs: None)
    add_person(h, "ana")
    give_sign_ins(h)


def owner(h, method, path, **body):
    return h.client.request(
        method, "/api/v1" + path, headers=h.headers["owner"], json=body or None
    )


def dashboard(h, who=ACCOUNT):
    body = {"email": who[1], "password": who[2]}
    return h.client.post("/api/v1/auth/login", json=body)


def portal(h, who=PERSON):
    body = {"email": who[1], "password": who[2]}
    return h.client.post("/api/v1/employee-auth/login", json=body)


def as_account(h):
    return {"Authorization": f"Bearer {data(dashboard(h))['access_token']}"}


def stored(h):
    """Exactly what each of the two signs in with."""
    account = account_row(h, "lead")
    (person,) = rows(h, Employee, Employee.id == h.employees["ana"].id)
    return (
        (account.name, account.email, account.password_hash),
        (person.name, person.email, person.portal_password_hash),
    )


def test_linking_and_unlinking_write_no_sign_in(h, two):
    before = stored(h)
    data(link(h, "lead", "ana"))
    assert stored(h) == before
    data(unlink(h, "lead"))
    assert stored(h) == before


@pytest.mark.parametrize(
    "later",
    [
        lambda h: data(dashboard(h)),
        lambda h: data(portal(h)),
        lambda h: data(h.client.get("/api/v1/auth/me", headers=as_account(h))),
        # The Users page used to copy every account to its employee, just by being opened.
        lambda h: data(owner(h, "GET", "/users")),
        lambda h: data(owner(h, "PATCH", f"/users/{h.admins['lead'].id}", status="active")),
        lambda h: data(owner(h, "PATCH", person_path(h, "/role"), role="hr", team_ids=[])),
    ],
    ids=["dashboard", "portal", "profile", "users", "save-user", "role"],
)
def test_nothing_later_copies_one_to_the_other(h, two, later):
    data(link(h, "lead", "ana"))
    before = stored(h)
    later(h)
    assert stored(h) == before
    assert account_row(h, "lead").employee_id == h.employees["ana"].id
    # And both still open what they opened.
    data(dashboard(h))
    assert data(portal(h))["employee"]["id"] == person_id(h, "ana")


def person_path(h, action):
    return f"/people/employee/{person_id(h, 'ana')}{action}"


def test_one_sign_in_does_not_open_the_other(h, two):
    data(link(h, "lead", "ana"))
    refused(portal(h, ACCOUNT), "INVALID_EMPLOYEE_LOGIN", 401)
    assert dashboard(h, PERSON).status_code == 401


def test_a_new_dashboard_password_stays_in_the_dashboard(h, two):
    data(link(h, "lead", "ana"))
    _account, person = stored(h)
    typed = "Invented-account-2"
    body = {"current_password": ACCOUNT[2], "new_password": typed}
    data(h.client.post("/api/v1/auth/change-password", headers=as_account(h), json=body))
    account, after = stored(h)
    assert verify_password(typed, account[2]) and after == person
    data(dashboard(h, (*ACCOUNT[:2], typed)))
    data(portal(h))


def test_a_password_typed_for_the_user_stays_there_too(h, two):
    """What the Users page calls after an admin types a new password."""
    data(link(h, "lead", "ana"))
    before = stored(h)[1]
    with h.factory() as db:
        sync_linked_employee_password(db.get(AdminUser, h.admins["lead"].id))
        db.commit()
    assert stored(h)[1] == before


def test_a_new_name_for_the_user_is_not_the_employees(h, two):
    data(link(h, "lead", "ana"))
    data(owner(h, "PATCH", f"/users/{h.admins['lead'].id}", name="Lead Renamed"))
    account, person = stored(h)
    assert (account[0], person[0]) == ("Lead Renamed", PERSON[0])


def test_losing_the_dashboard_leaves_the_portal_as_it_was(h, two):
    data(link(h, "lead", "ana"))
    before = stored(h)[1]
    data(owner(h, "PATCH", person_path(h, "/role"), role="employee"))
    assert stored(h)[1] == before
    data(portal(h))
    assert dashboard(h).status_code == 401


def test_after_unlinking_the_same_email_finds_the_person_and_copies_nothing(h, two):
    """The older rule links the two again at the next sign-in. The passwords stay two."""
    person = (PERSON[0], ACCOUNT[1], PERSON[2])
    give_sign_ins(h, person=person)
    data(link(h, "lead", "ana"))
    data(unlink(h, "lead"))
    before = stored(h)
    data(dashboard(h))
    data(owner(h, "GET", "/users"))
    assert account_row(h, "lead").employee_id == h.employees["ana"].id
    assert stored(h) == before
    data(portal(h, person))


def test_choosing_a_manager_with_the_same_email_copies_nothing(h, two):
    give_sign_ins(h, person=(PERSON[0], ACCOUNT[1], PERSON[2]))
    before = stored(h)
    data(
        dash(h, "PATCH", f"/{h.house}", "owner",
             json={"manager_ids": [person_id(h, "ana")], "unlinked_manager_ids": []})
    )  # fmt: skip
    assert account_row(h, "lead").employee_id == h.employees["ana"].id
    data(dashboard(h))
    data(owner(h, "GET", "/users"))
    assert stored(h) == before


def test_a_link_from_before_works_as_it_always_did(h, two):
    """Not made in Accounts, so the older rule holds: one sign-in for both, the account's."""
    link_account(h, "lead", "ana")
    data(owner(h, "GET", "/users"))
    account, person = stored(h)
    assert account == person and verify_password(ACCOUNT[2], person[2])


def test_an_employee_whose_email_another_account_has(h, two):
    """That account would be refused at its next sign-in, because its employee is taken."""
    with h.factory() as db:
        db.get(AdminUser, h.admins["empty"].id).email = PERSON[1]
        db.commit()
    refused(link(h, "lead", "ana"), "EMPLOYEE_HAS_OWN_ACCOUNT", 409)
    assert account_row(h, "lead").employee_id is None
    data(link(h, "empty", "ana"))


def test_no_second_account_for_a_linked_employee(h, two):
    data(link(h, "lead", "ana"))
    before = stored(h)
    invited = owner(
        h, "POST", "/people/invitations", name=PERSON[0], email=PERSON[1], kind="team_manager",
        team_ids=[str(fixture_team(h))], timezone="Africa/Cairo", **employee_onboarding_payload(),
    )  # fmt: skip
    created = owner(
        h, "POST", "/users", name=PERSON[0], email=PERSON[1], password="Invented-second-1",
        role="hr", status="active",
    )  # fmt: skip
    for answer in (invited, created):
        refused(answer, "EMPLOYEE_ALREADY_LINKED", 409)
    assert stored(h) == before


def test_the_migration_leaves_every_account_as_it_was():
    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    spec = importlib.util.spec_from_file_location(
        "own_sign_in_migration", versions / "20270103_000101_own_sign_in.py"
    )
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    assert migration.down_revision == "20270102_000100"
    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(sa.text("CREATE TABLE admin_users (id INTEGER PRIMARY KEY, employee_id INTEGER)"))
        connection.execute(sa.text("INSERT INTO admin_users (id) VALUES (1)"))
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
        connection.execute(sa.text("INSERT INTO admin_users (id) VALUES (2)"))
        found = connection.execute(sa.text("SELECT keeps_own_sign_in FROM admin_users"))
        assert [row[0] for row in found] == [0, 0]
        # The mark is what keeps the two sign-ins apart, so it is not dropped under a linked account.
        linked = "UPDATE admin_users SET keeps_own_sign_in = 1, employee_id = :employee WHERE id = 1"
        connection.execute(sa.text(linked), {"employee": 7})
        with pytest.raises(RuntimeError, match="Unlink them first"):
            migration.downgrade()
        connection.execute(sa.text(linked), {"employee": None})
        migration.downgrade()
        assert [one["name"] for one in sa.inspect(connection).get_columns("admin_users")] == [
            "id",
            "employee_id",
        ]
    engine.dispose()
