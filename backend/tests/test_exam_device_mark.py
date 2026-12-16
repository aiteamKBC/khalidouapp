# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 022 follow-up: which computer may open exams without a code.

Rule (expected outcomes written from the owner's brief, not the code):
- exactly one active, not-revoked device: that device;
- two or more: none until HR or a general admin marks one "Exam device";
  marking another moves the mark; every mark is audit logged;
- registering a device never creates or moves the mark;
- revoking the marked device leaves none, unless exactly one active device
  remains, which is then the exam device again.
Invented people and computers only.
"""

from sqlalchemy import select

from app.models import AuditLog, Device
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_station import open_from_code, reveal_code, sign_in
from test_hci_foundation import data, hci_api  # noqa: F401
from test_own_device_exams import _refused, ask_ticket, make_device, own_session, ready  # noqa: F401


def mark(h, device_id, actor="hr"):
    return h.client.post(f"/api/v1/devices/{device_id}/exam-device", headers=h.headers[actor])


def revoke(h, device_id):
    response = h.client.post(f"/api/v1/devices/{device_id}/revoke", headers=h.headers["owner"])
    assert response.status_code == 200, response.text


def summary_state(h, headers):
    response = h.client.get("/api/v1/agent/me/assessments/summary", headers=headers)
    assert response.status_code == 200, response.text
    return data(response)["exam_device"]


def employees_row(h, name="Fixture visible", **params):
    rows = data(h.api("GET", "/assessments/employees", params=params))
    return {row["name"]: row for row in rows}.get(name)


def marks(h):
    with h.factory() as db:
        return {
            device.device_name
            for device in db.scalars(select(Device).where(Device.exam_device_marked_at.is_not(None)))
        }


def test_one_active_device_is_the_exam_device_without_a_mark(ready):
    h = ready
    _, headers = make_device(h, name="Invented only laptop")
    assert summary_state(h, headers) == {"state": "only", "this_device": True}
    assert own_session(h, headers)[0]["access"] == "own_device"
    row = employees_row(h)
    assert row["exam_device"] == {"state": "only", "active_devices": 1}
    assert row["assigned_device"]["name"] == "Invented only laptop"


def test_several_devices_need_hr_to_choose_and_the_code_path_still_works(ready):
    h = ready
    first_id, first = make_device(h, seen_minutes_ago=60, name="Invented office PC")
    second_id, second = make_device(h, seen_minutes_ago=1, name="Invented home laptop")
    # Neither computer, not even the most recently seen one.
    for headers in (first, second):
        assert summary_state(h, headers) == {"state": "unchosen", "this_device": False}
        err = _refused(h, ask_ticket(h, headers), "EXAM_DEVICE_NOT_CONFIRMED")
        assert "Ask HR to confirm your exam device" in err["message"]
    row = employees_row(h)
    assert row["exam_device"] == {"state": "unchosen", "active_devices": 2}
    assert row["assigned_device"] is None
    # The HR code path is untouched: an HR code still opens the exam.
    code = data(reveal_code(h, "visible"))["code"]
    intro = open_from_code(h, sign_in(h), code, h.ready_request["id"])
    assert intro["attempt_id"]

    # HR marks the office PC: only that one opens exams without a code.
    assert mark(h, first_id).status_code == 200
    assert summary_state(h, first) == {"state": "chosen", "this_device": True}
    assert summary_state(h, second) == {"state": "chosen", "this_device": False}
    _refused(h, ask_ticket(h, second), "DEVICE_NOT_ASSIGNED")
    assert own_session(h, first)[0]["access"] == "own_device"
    assert employees_row(h)["assigned_device"]["name"] == "Invented office PC"


def test_marking_another_moves_the_mark_and_is_audit_logged(ready):
    h = ready
    first_id, _ = make_device(h, name="Invented office PC")
    second_id, _ = make_device(h, name="Invented home laptop")
    body = data(mark(h, first_id, actor="owner"))  # a general admin may mark too
    assert body["exam_device_marked"] is True
    assert body["employee_exam_device"] == {"state": "chosen", "active_devices": 2}
    data(mark(h, second_id))
    assert marks(h) == {"Invented home laptop"}  # one per employee
    data(mark(h, second_id))  # marking the same one again changes nothing
    with h.factory() as db:
        entries = db.scalars(
            select(AuditLog)
            .where(AuditLog.action == "exam_device_marked")
            .order_by(AuditLog.created_at)
        ).all()
    assert len(entries) == 2
    assert entries[0].details["previous_device_id"] is None
    assert entries[1].details["previous_device_id"] == str(first_id)
    assert entries[1].entity_id == second_id


def test_only_hr_or_a_general_admin_may_mark_and_only_an_active_device(ready):
    h = ready
    device_id, _ = make_device(h)
    assert mark(h, device_id, actor="lead").status_code == 403
    revoke(h, device_id)
    response = mark(h, device_id)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "DEVICE_NOT_ACTIVE"
    # Another company's computer is not found.
    foreign_id, _ = make_device(h, "foreign")
    assert mark(h, foreign_id).status_code == 404


def test_registering_a_new_device_never_creates_or_moves_the_mark(ready):
    h = ready
    first_id, first = make_device(h, name="Invented office PC")
    assert summary_state(h, first)["state"] == "only"
    # A second computer registers: nothing is marked by itself.
    second_id, second = make_device(h, seen_minutes_ago=0, name="Invented new laptop")
    assert marks(h) == set()
    assert summary_state(h, first) == {"state": "unchosen", "this_device": False}
    data(mark(h, first_id))
    # A third registers later: the mark stays on the office PC.
    make_device(h, seen_minutes_ago=0, name="Invented third laptop")
    assert marks(h) == {"Invented office PC"}
    assert summary_state(h, first) == {"state": "chosen", "this_device": True}
    assert summary_state(h, second) == {"state": "chosen", "this_device": False}


def test_revoking_the_marked_device_leaves_none_while_several_remain(ready):
    h = ready
    first_id, _ = make_device(h, name="Invented office PC")
    _, second = make_device(h, name="Invented home laptop")
    _, third = make_device(h, name="Invented spare laptop")
    data(mark(h, first_id))
    revoke(h, first_id)
    assert marks(h) == set()  # revoking clears the mark
    assert summary_state(h, second) == {"state": "unchosen", "this_device": False}
    _refused(h, ask_ticket(h, third), "EXAM_DEVICE_NOT_CONFIRMED")
    with h.factory() as db:
        entry = db.scalar(select(AuditLog).where(AuditLog.action == "revoked"))
        assert entry.details["exam_device_mark_cleared"] is True


def test_revoking_the_marked_device_with_one_left_makes_that_one_the_exam_device(ready):
    h = ready
    first_id, _ = make_device(h, name="Invented office PC")
    _, second = make_device(h, name="Invented home laptop")
    data(mark(h, first_id))
    revoke(h, first_id)
    assert summary_state(h, second) == {"state": "only", "this_device": True}
    assert own_session(h, second)[0]["access"] == "own_device"


def test_reactivating_a_revoked_device_does_not_bring_the_mark_back(ready):
    h = ready
    first_id, _ = make_device(h, name="Invented office PC")
    make_device(h, name="Invented home laptop")
    data(mark(h, first_id))
    revoke(h, first_id)
    response = h.client.post(f"/api/v1/devices/{first_id}/reactivate", headers=h.headers["owner"])
    assert response.status_code == 200, response.text
    assert marks(h) == set()
    assert employees_row(h)["exam_device"]["state"] == "unchosen"


def test_reassigning_the_marked_device_clears_the_mark(ready):
    h = ready
    first_id, _ = make_device(h, name="Invented office PC")
    make_device(h, name="Invented home laptop")
    data(mark(h, first_id))
    response = h.client.post(
        f"/api/v1/devices/{first_id}/reassign",
        headers=h.headers["owner"],
        json={"employee_id": str(h.employees["hidden"].id)},
    )
    assert response.status_code == 200, response.text
    assert marks(h) == set()
    # The new owner has one device and no mark: it is his exam device by rule 1.
    assert employees_row(h, "Fixture hidden")["exam_device"]["state"] == "only"
    assert employees_row(h)["exam_device"]["state"] == "only"


def test_several_devices_none_chosen_filter_on_employees_and_devices(ready):
    h = ready
    first_id, _ = make_device(h, name="Invented office PC")
    second_id, _ = make_device(h, name="Invented home laptop")
    make_device(h, "hidden", name="Invented single laptop")
    listed = data(h.api("GET", "/assessments/employees", params={"exam_device": "unchosen"}))
    assert [row["name"] for row in listed] == ["Fixture visible"]
    devices = h.client.get(
        "/api/v1/devices", params={"exam_device": "unchosen"}, headers=h.headers["hr"]
    )
    assert devices.status_code == 200, devices.text
    rows = data(devices)
    assert {row["device_name"] for row in rows} == {"Invented office PC", "Invented home laptop"}
    assert all(row["employee_exam_device"]["state"] == "unchosen" for row in rows)
    # Choosing one clears him from both lists.
    data(mark(h, second_id))
    assert data(h.api("GET", "/assessments/employees", params={"exam_device": "unchosen"})) == []
    assert data(
        h.client.get("/api/v1/devices", params={"exam_device": "unchosen"}, headers=h.headers["hr"])
    ) == []
    # Revoked computers never count towards "several".
    revoke(h, second_id)
    assert employees_row(h)["exam_device"]["state"] == "only"
    assert data(mark(h, first_id))["employee_exam_device"]["state"] == "chosen"


def test_person_panel_shows_the_exam_device_state(ready):
    h = ready
    make_device(h, name="Invented office PC")
    make_device(h, name="Invented home laptop")
    panel = data(h.api("GET", f"/assessments/employees/{h.employees['visible'].id}/assessments"))
    assert panel["exam_device"] == {"state": "unchosen", "active_devices": 2}
    assert panel["assigned_device"] is None
