"""Scope, revision and replay checks through the production routes, with synthetic actors."""

# ruff: noqa: F811, F401
from uuid import uuid4
from test_hci_foundation import data, hci_api
from test_auction_tasks import h, dash, portal, payload, send_task
from auction_world import (
    link_account,
    add_person,
    accept,
    hand_in,
    give,
    latest_id,
    review,
    ledger,
    handed_in,
)
from app.models import AdminUser


def owner_access(h, method, path, actor, **options):
    return h.client.request(method, "/api/v1/settings" + path, headers=h.headers[actor], **options)


def configure(h, *, own=False, required=True):
    for key in ["leadperson", "tester1", "tester2"]:
        add_person(h, key)
    link_account(h, "lead", "visible" if own else "leadperson")
    access = "/work/access/" + str(h.house)
    current = data(owner_access(h, "GET", access, "owner"))
    current.update(
        restricted=True,
        test_required=required,
        grants=[
            dict(
                employee_id=str(h.employees["visible" if own else "leadperson"].id),
                role="Project lead",
                approve=True,
                triage=True,
                assign_self=own,
                approve_self=own,
            ),
            *[
                dict(employee_id=str(h.employees[k].id), role="Quality reviewer", test=True)
                for k in ["tester1", "tester2"]
            ],
        ],
    )
    current.pop("manager_ids")
    assert owner_access(h, "PUT", access, "lead", json=current).status_code == 403
    result = data(owner_access(h, "PUT", access, "owner", json=current))
    assert result["restricted"]
    assert owner_access(h, "PUT", access, "owner", json=current).status_code == 409


def test_first_test_wins_and_only_approver_awards(h):
    configure(h)
    key = handed_in(h)
    assert accept(h, key, who="admin owner").status_code in (403, 404)
    assert accept(h, key).status_code == 409
    assign = {
        "submission_id": latest_id(h, key),
        "employees": [str(h.employees[i].id) for i in ["tester1", "tester2"]],
    }
    assert data(dash(h, "POST", "/work/testers", json=assign))["assigned"] == 2
    assert dash(h, "POST", "/work/testers", json=assign).status_code == 409

    def view(person):
        return data(portal(h, "GET", "/work/tests", person))["items"]

    assert not view("visible")
    one, two = view("tester1")[0], view("tester2")[0]
    assert set(one) == {"id", "title", "description", "revision", "note", "files"}
    body = {"result": "pass", "note": "Verified"}
    assert portal(h, "POST", "/work/tests/" + one["id"], "tester2", json=body).status_code == 409
    assert (
        data(portal(h, "POST", "/work/tests/" + one["id"], "tester1", json=body))["state"]
        == "passed"
    )
    assert portal(h, "POST", "/work/tests/" + two["id"], "tester2", json=body).status_code == 409
    assert not view("tester2")
    assert review(h, key)["test_result"]["note"] == "Verified"
    assert data(accept(h, key))["posted"]["total"] == 55
    assert accept(h, key).status_code in (404, 409)


def test_return_needs_fresh_test(h):
    configure(h)
    key = handed_in(h)
    data(
        dash(
            h,
            "POST",
            "/work/testers",
            json={
                "submission_id": latest_id(h, key),
                "employees": [str(h.employees["tester1"].id)],
            },
        )
    )
    check = data(portal(h, "GET", "/work/tests", "tester1"))["items"][0]["id"]
    data(
        portal(
            h,
            "POST",
            "/work/tests/" + check,
            "tester1",
            json={"result": "return", "note": "Fix link"},
        )
    )
    assert accept(h, key).status_code == 409
    data(hand_in(h, key))
    assert accept(h, key).status_code == 409
    assert data(dash(h, "GET", "/work/submissions"))["items"][0]["revision"] == 2


def test_proposal_does_not_award_requester_and_publish_is_single_use(h):
    configure(h, required=False)
    body = dict(
        house_id=str(h.house), key=str(uuid4()), title="New ticket", description="Test change"
    )
    first = data(portal(h, "POST", "/work/requests", json=body))
    assert first == data(portal(h, "POST", "/work/requests", json=body))
    # A proposal has no task id yet. It still belongs in the manager's bell once.
    notices = data(dash(h, "GET", "/notices"))["items"]
    alerts = [n for n in notices if n["type"] == "house_work_request"]
    assert len(alerts) == 1 and alerts[0]["task_id"] is None
    assert not data(portal(h, "GET", "/work/requests", "tester1"))["items"]
    assert not data(dash(h, "GET", "/work/requests", "owner"))["items"]
    assert len(data(dash(h, "GET", "/work/requests"))["items"]) == 1
    path = "/work/requests/" + first["id"] + "/publish"
    changed = payload(h, employee="tester1")
    task = data(dash(h, "POST", path, json=changed))["id"]
    assert task and dash(h, "POST", path, json=changed).status_code == 409
    data(hand_in(h, task, key="tester1"))
    assert data(accept(h, task))["posted"]
    assert data(portal(h, "GET", "/work/requests"))["items"][0]["state"] == "completed"
    from test_auction_tasks import AGENT, device_headers

    headers = device_headers(h)
    for url in ("/notices", "/notices/list"):
        feed = data(h.client.get(AGENT + url, headers=headers))
        assert len([x for x in feed["items"] if x["type"] == "house_work_request"]) == 2


def test_own_work_explicit_only(h):
    configure(h, own=True, required=False)
    key = handed_in(h)
    assert data(accept(h, key))["posted"]["total"] == 55


def test_support_queue_requires_approval_and_confirms_only_matching_reference(h, monkeypatch):
    from app.core.config import settings
    from pydantic import SecretStr

    configure(h, required=False)
    token = "x" * 40
    monkeypatch.setattr(settings, "work_support_targets", {str(h.house): SecretStr(token)})
    prefix = "/api/v1/integrations/work/support/" + str(h.house) + "/"
    headers = {"Authorization": "Bearer " + token}

    def post(path, body=None):
        return h.client.post(prefix + path, headers=headers, json=body)

    body = {"reference": "DEMO-10", "summary": "Application issue"}
    assert h.client.post(prefix + "intake", json=body).status_code == 404
    other_scope = str(uuid4())
    monkeypatch.setitem(settings.work_support_targets, other_scope, SecretStr(token))
    assert post("intake", body).status_code == 404
    monkeypatch.delitem(settings.work_support_targets, other_scope)
    key = data(post("intake", body))["id"]
    assert data(post("intake", body))["id"] == key
    task = data(dash(h, "POST", "/work/requests/" + key + "/publish", json=payload(h)))["id"]
    data(hand_in(h, task))
    assert data(post("claim"))["items"] == []
    assert data(accept(h, task))["posted"]
    [claim] = data(post("claim"))["items"]
    assert data(post("claim"))["items"] == []
    assert post("confirm", {**claim, "reference": "DEMO-11", "closed": True}).status_code == 404
    assert data(post("confirm", {**claim, "closed": False}))["state"] == "awaiting_support"
    assert data(post("confirm", {**claim, "closed": True}))["state"] == "completed"
    assert data(post("confirm", {**claim, "closed": False}))["state"] == "completed"


def test_proposal_to_house_auction_and_limited_reviewer(h):
    configure(h, required=True)
    body = dict(house_id=str(h.house), key=str(uuid4()), title="New ticket", description="Scope")
    key = data(portal(h, "POST", "/work/requests", json=body))["id"]
    options = data(dash(h, "GET", "/work/options/" + str(h.house)))
    assert len(options["testers"]) == 2
    path = "/work/requests/" + key + "/publish"
    publish = dict(
        title="Auction",
        description="Scope",
        estimated_points=20,
        execution_mode="solo",
        auction={"min_points": 1, "max_points": 20, "audience": "house"},
    )
    assert data(dash(h, "POST", path, json=publish))["id"]
    assert portal(h, "GET", "/work/submissions", "tester1").status_code in [403, 404, 405]


def test_removing_and_restoring_access_does_not_restore_old_assignment(h):
    configure(h)
    key = handed_in(h)
    tester = str(h.employees["tester1"].id)
    assign = {"submission_id": latest_id(h, key), "employees": [tester]}
    data(dash(h, "POST", "/work/testers", json=assign))
    check = data(portal(h, "GET", "/work/tests", "tester1"))["items"][0]["id"]
    access = "/work/access/" + str(h.house)

    def save(policy):
        policy.pop("manager_ids")
        for gr in policy["grants"]:
            gr.pop("name")
        return data(owner_access(h, "PUT", access, "owner", json=policy))

    policy = data(owner_access(h, "GET", access, "owner"))
    original = [dict(g) for g in policy["grants"]]
    policy["grants"] = [g for g in policy["grants"] if g["employee_id"] != tester]
    removed = save(policy)
    assert not data(portal(h, "GET", "/work/tests", "tester1"))["items"]
    removed["grants"] = original
    save(removed)
    body = {"result": "pass", "note": "Attempted on old version"}
    assert portal(h, "POST", "/work/tests/" + check, "tester1", json=body).status_code == 409
    assert accept(h, key).status_code == 409
    data(dash(h, "POST", "/work/testers", json=assign))
    assert check != data(portal(h, "GET", "/work/tests", "tester1"))["items"][0]["id"]


def test_request_to_team_needs_both_members_and_keeps_exact_total(h):
    from auction_world import answer_share
    from test_auction_plans import crew

    configure(h, required=False)
    proposal = dict(
        house_id=str(h.house), key=str(uuid4()), title="Team test", description="Share this"
    )
    key = data(portal(h, "POST", "/work/requests", json=proposal))["id"]
    path = "/work/requests/" + key + "/publish"
    body = payload(h, points=100, execution_mode="team", crew=crew(h))
    task = data(dash(h, "POST", path, json=body))["id"]
    data(answer_share(h, task, "ada"))
    assert hand_in(h, task).status_code == 409
    data(answer_share(h, task, "bob"))
    data(hand_in(h, task))
    posted = data(accept(h, task))["posted"]
    assert posted["total"] == 100
    assert sorted(x["points"] for x in posted["payouts"]) == [20, 30, 50]
