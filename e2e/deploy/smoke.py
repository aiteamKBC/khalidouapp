"""Smoke of the OLD code over HTTP: sign-in, every plain GET page, and the writes that touch the changed tables."""

import json, sys, uuid, urllib.request, urllib.error, datetime as dt
import os

B = os.environ.get("SMOKE", "http://127.0.0.1:8100") + "/api/v1"
S = json.load(open("/tmp/seed.json"))


def call(m, p, tok=None, body=None):
    r = urllib.request.Request(
        B + p,
        method=m,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + tok} if tok else {})},
    )
    try:
        with urllib.request.urlopen(r, timeout=30) as x:
            c = x.status
            t = x.read()
    except urllib.error.HTTPError as e:
        c = e.code
        t = e.read()
    try:
        return c, json.loads(t)
    except Exception:
        return c, t[:200]


bad = []
out = {}


def want(n, r, ok=(200, 201)):
    out[n] = r[0]
    if r[0] not in ok:
        bad.append((n, r[0], str(r[1])[:220]))
    return r[1].get("data") if isinstance(r[1], dict) else None


a = want(
    "admin login",
    call("POST", "/auth/login", None, {"email": S["admins"]["super"]["email"], "password": S["adminPassword"]}),
)
e = want(
    "employee login",
    call(
        "POST",
        "/employee-auth/login",
        None,
        {"email": S["employees"]["day"]["email"], "password": S["employeePassword"]},
    ),
)
if a and e:
    A, E = a["access_token"], e["access_token"]
    tag = uuid.uuid4().hex[:6]
    made = call("POST", "/projects", A, {"name": "P " + tag, "team_id": S["teams"]["a"]["id"]})
    # From M8 of spec 023 on there are no projects: the tracker then works with no task.
    removed = made[0] == 404
    p = None if removed else want("make a project", made)
    t = (
        want(
            "make a task",
            call(
                "POST",
                "/tasks",
                A,
                {
                    "name": "T " + tag,
                    "project_id": p["id"],
                    "assignee_employee_id": S["employees"]["day"]["id"],
                    "stage": "assigned",
                    "delivery": {"points": 20, "acceptance_criteria": "It works"},
                },
            ),
        )
        if p
        else None
    )
    if t:
        i = t["id"]
        want("change the task", call("PATCH", f"/tasks/{i}", A, {"position": 3}))
        want("checklist item", call("POST", f"/tasks/{i}/checklist", A, {"title": "one"}))
        want("comment", call("POST", f"/tasks/{i}/comments", A, {"body": "hello"}))
        want("employee reads tasks", call("GET", "/employee-portal/tasks", E))
        want("employee notifications", call("GET", "/employee-portal/notifications", E))
    d = want(
        "tracker enrols",
        call(
            "POST",
            "/agent/enroll-authenticated",
            E,
            {
                "device": {
                    "installation_id": "smoke-" + tag,
                    "device_name": "Smoke " + tag,
                    "operating_system": "Windows 10",
                    "agent_version": "2.0.25",
                    "timezone": S["timezone"],
                }
            },
        ),
    )
    X = (d or {}).get("device_token")
    if X and (t or removed):
        now = lambda: dt.datetime.now(dt.timezone.utc).isoformat()
        want("tracker reads tasks", call("GET", "/agent/tasks", X))
        s0 = want("tracker starts", call("POST", "/agent/sessions/start", X, {})) or {}
        sid = s0.get("id") or (s0.get("session") or {}).get("id")
        gone = str(uuid.uuid4())
        want(
            "tracker works on the task",
            call("POST", f"/agent/sessions/{sid}/task", X, {"task_id": gone if removed else i}),
        )
        want(
            "tracker heartbeat",
            call(
                "POST",
                f"/agent/sessions/{sid}/heartbeat",
                X,
                {
                    "event_id": str(uuid.uuid4()),
                    "timestamp": now(),
                    "status": "active",
                    "idle_seconds": 0,
                    "agent_version": "2.0.25",
                },
            ),
        )
        if removed:
            want("tracker is told to update", call("POST", f"/agent/tasks/{gone}/checklist", X, {"title": "two"}), (410,))
        else:
            want("tracker checklist", call("POST", f"/agent/tasks/{i}/checklist", X, {"title": "two"}))
        want(
            "tracker ends",
            call(
                "POST",
                f"/agent/sessions/{sid}/end",
                X,
                {"event_id": str(uuid.uuid4()), "ended_at": now(), "reason": "smoke"},
            ),
        )
    want("admin profile", call("GET", "/auth/me", A))
    spec = json.load(open("/tmp/openapi.json"))
    n = 0
    for path, ms in sorted(spec["paths"].items()):
        if "get" not in ms or "{" in path:
            continue
        if (
            any(x.get("required") for x in ms["get"].get("parameters", []) if x["in"] == "query")
            or "download" in path
            or "updates" in path
        ):
            continue
        q = path.replace("/api/v1", "", 1)
        for who, tok in (("admin", A), ("employee", E), ("tracker", X)):
            c, b = call("GET", q, tok)
            out[f"{who} GET {q}"] = c
            n += 1
            if c >= 500 and c != 503:
                bad.append((f"{who} GET {q}", c, str(b)[:200]))
    print("pages read:", n)
json.dump(out, open(sys.argv[1], "w"))
from collections import Counter

print(len(out), "checks", dict(Counter(out.values())), "| WRONG:", len(bad))
[print("   ", *x) for x in bad[:12]]
if len(sys.argv) > 2:
    o = json.load(open(sys.argv[2]))
    d = [(k, o.get(k), out.get(k)) for k in {*o, *out} if o.get(k) != out.get(k)]
    print("answers other than before the upgrade:", d or "none")
