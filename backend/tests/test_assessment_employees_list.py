# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 020 part 4: the admin Employees list (assessment_employees_list), the
Overview's ``employees_assessed`` and the export's ``employees`` source.

The data is the Overview's worked example (``test_assessment_overview.seeded``),
period 4-17 Nov 2026. Expected numbers, worked out by hand from that table:

  Fixture visible (team 1, "Engineer"): released in period 1, 2, 3 = 10.0 pass,
    8.0 pass, 6.0 fail -> 3 done, 2 passed, average 8.0, last released 6 Nov
    13:00 London. Waiting (any date): awaiting marking, held for HR, the reset
    paper's request and the voided paper's request = 4. Total 7.
  Fixture hidden (team 2): 4, 5 = 0.5 fail, 9.0 pass -> 2 done, 1 passed,
    average 4.75 -> 4.8 (half up), waiting: one approved request not taken = 1.
  Fixture leader person (team 1, "Leader"): nothing -> never assessed.
  Candidates X and Y: never listed. Fixture foreign: other company.
"""

from datetime import UTC, date, datetime, time
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import event

from app.core.exceptions import ApiError
from app.domain.assessments import export_scope
from app.models import AdminUser, Employee, TeamMember
from app.services import assessment_employees_list as listing
from app.services import assessment_export_data as export_data
from app.services import assessment_overview as overview
from app.services.assessment_access import access_for
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_overview import END, START, fresh_cache, seed, seeded, stats  # noqa: F401
from test_candidate_admin import cand  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

ZONE = ZoneInfo("Europe/London")
VISIBLE, HIDDEN, LEADER = "Fixture visible", "Fixture hidden", "Fixture leader person"


def listed(h, actor="hr", page=1, page_size=25, **kwargs):
    kwargs.setdefault("date_from", START)
    kwargs.setdefault("date_to", END)
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins[actor].id))
        rows, meta = listing.employees(
            db, access, listing.EmployeeFilters(**kwargs), page, page_size
        )
    return rows, meta


def names(rows):
    return [row["name"] for row in rows]


def by_name(rows):
    return {row["name"]: row for row in rows}


# ---- who is listed -------------------------------------------------------------------


def test_hr_sees_every_current_employee_with_the_worked_numbers(seeded):
    h = seeded
    rows, meta = listed(h)
    assert names(rows) == [HIDDEN, LEADER, VISIBLE]
    assert meta["total"] == 3
    rows = by_name(rows)
    assert rows[VISIBLE] == {
        "employee_id": str(h.employees["visible"].id),
        "name": VISIBLE,
        "team": {"id": str(h.team_id), "name": "Fixture team"},
        "job_title": "Engineer",
        "exams_done": 3,
        "exams_total": 7,
        "passed": 2,
        "average_score": 8.0,
        "last_exam_at": datetime.combine(date(2026, 11, 6), time(13), ZONE)
        .astimezone(UTC)
        .isoformat(),
        "waiting": 4,
        # Spec 022: no tracker registered for him in this fixture.
        "assigned_device": None,
        "exam_device": {"state": "none", "active_devices": 0},
    }
    hidden = rows[HIDDEN]
    assert (hidden["exams_done"], hidden["passed"], hidden["average_score"]) == (2, 1, 4.8)
    assert (hidden["waiting"], hidden["exams_total"]) == (1, 3)
    assert hidden["team"] == {"id": str(h.other_team_id), "name": "Other team"}
    # Never assessed: listed, with nulls the web shows as dashes.
    assert rows[LEADER] == {
        "employee_id": str(h.employees["leademp"].id),
        "name": LEADER,
        "team": {"id": str(h.team_id), "name": "Fixture team"},
        "job_title": "Leader",
        "exams_done": 0,
        "exams_total": 0,
        "passed": 0,
        "average_score": None,
        "last_exam_at": None,
        "waiting": 0,
        "assigned_device": None,
        "exam_device": {"state": "none", "active_devices": 0},
    }


def test_archived_deleted_and_candidates_are_never_listed(seeded):
    h = seeded
    with h.factory() as db:
        for status in ("archived", "deleted"):
            person = Employee(
                company_id=h.company_id,
                name=f"Gone {status}",
                email=f"gone-{status}@example.invalid",
                employee_code=f"gone-{status}",
                status=status,
            )
            db.add(person)
            db.flush()
            db.add(
                TeamMember(team_id=h.team_id, employee_id=person.id, status="active", role="member")
            )
        db.commit()
    everyone = names(listed(h, date_from=None, date_to=None)[0])
    assert everyone == [HIDDEN, LEADER, VISIBLE]
    assert "Synthetic Candidate X" not in everyone and "Expired Candidate Y" not in everyone


def test_leader_sees_only_his_team_members(seeded):
    h = seeded
    rows, meta = listed(h, "lead")
    assert names(rows) == [LEADER, VISIBLE] and meta["total"] == 2
    visible = by_name(rows)[VISIBLE]
    # His Results scope: team 1's papers only.
    assert (visible["exams_done"], visible["waiting"]) == (3, 4)
    assert names(listed(h, "lead", team_id=h.team_id)[0]) == [LEADER, VISIBLE]
    with pytest.raises(ApiError) as refused:
        listed(h, "lead", team_id=h.other_team_id)
    assert (refused.value.status_code, refused.value.code) == (404, "ASSESSMENTS_NOT_FOUND")
    with pytest.raises(ApiError) as nobody:
        listed(h, "empty")
    assert nobody.value.status_code == 403


def test_other_company_sees_only_its_own(seeded):
    h = seeded
    assert names(listed(h, "foreign")[0]) == ["Fixture foreign"]


# ---- filters, status, sort, paging ---------------------------------------------------------


def test_filters_and_status(seeded):
    h = seeded
    assert names(listed(h, team_id=h.other_team_id)[0]) == [HIDDEN]
    assert names(listed(h, search="VISI")[0]) == [VISIBLE]
    assert names(listed(h, search="%")[0]) == []
    assert names(listed(h, status="never")[0]) == [LEADER]
    assert names(listed(h, status="waiting")[0]) == [HIDDEN, VISIBLE]
    # A test filter narrows attempts and waiting alike: hidden took paper A (4)
    # and waits for paper A; visible took A (1, 2) and waits for B only.
    paper_a = listed(h, instrument_id=UUID(str(h.paper_a)))[0]
    rows = by_name(paper_a)
    assert (rows[VISIBLE]["exams_done"], rows[VISIBLE]["waiting"]) == (2, 2)
    assert (rows[HIDDEN]["exams_done"], rows[HIDDEN]["waiting"]) == (1, 1)
    # Nothing waiting for paper B on hidden's side: hidden is "all done" there.
    paper_b = listed(h, instrument_id=UUID(str(h.paper_b)), status="all_done")[0]
    assert names(paper_b) == [HIDDEN]
    # Another period: 18 Nov only holds visible's late paper.
    late = by_name(listed(h, date_from=date(2026, 11, 18), date_to=date(2026, 11, 18))[0])
    assert late[VISIBLE]["exams_done"] == 1 and late[HIDDEN]["exams_done"] == 0
    assert names(
        listed(h, date_from=date(2026, 11, 18), date_to=date(2026, 11, 18), status="never")[0]
    ) == [HIDDEN, LEADER]


def test_sorting_and_paging(seeded):
    h = seeded
    assert names(listed(h, sort="name", direction="desc")[0]) == [VISIBLE, LEADER, HIDDEN]
    assert names(listed(h, sort="done", direction="desc")[0]) == [VISIBLE, HIDDEN, LEADER]
    # Without an average or an exam the row is last, whatever the direction.
    assert names(listed(h, sort="average", direction="desc")[0]) == [VISIBLE, HIDDEN, LEADER]
    assert names(listed(h, sort="average", direction="asc")[0]) == [HIDDEN, VISIBLE, LEADER]
    assert names(listed(h, sort="last_exam", direction="desc")[0]) == [HIDDEN, VISIBLE, LEADER]
    assert names(listed(h, sort="team", direction="asc")[0]) == [LEADER, VISIBLE, HIDDEN]
    first, meta = listed(h, page=1, page_size=2)
    second, _ = listed(h, page=2, page_size=2)
    assert names(first) + names(second) == [HIDDEN, LEADER, VISIBLE]
    assert meta == {"page": 1, "page_size": 2, "total": 3, "total_pages": 2}


def test_validation(seeded):
    h = seeded
    for kwargs, status in (
        ({"status": "lost"}, 422),
        ({"sort": "salary"}, 422),
        ({"direction": "up"}, 422),
        ({"date_from": END, "date_to": START}, 400),
        ({"date_from": date(2025, 1, 1), "date_to": date(2026, 1, 2)}, 400),
    ):
        with pytest.raises(ApiError) as refused:
            listed(h, **kwargs)
        assert refused.value.status_code == status


def test_route(seeded):
    h = seeded

    def get(actor="hr", **params):
        return h.api("GET", "/assessments/employees", actor, params=params)

    response = get(date_from="2026-11-04", date_to="2026-11-17", sort="done", direction="desc")
    assert [row["name"] for row in data(response)] == [VISIBLE, HIDDEN, LEADER]
    assert response.json()["meta"]["total"] == 3
    assert get(status="lost").status_code == 422
    assert get(page_size=101).status_code == 422
    assert get(date_from="04/11/2026").status_code == 422
    assert get("lead", team_id=str(h.other_team_id)).status_code == 404
    # The person route next to it still answers.
    person = h.employees["visible"].id
    assert h.api("GET", f"/assessments/employees/{person}/assessments", "hr").status_code == 200


def test_query_count_is_fixed(seeded):
    h = seeded
    statements = []

    def record(_connection, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins["hr"].id))
        event.listen(h.engine, "before_cursor_execute", record)
        try:
            listing.employees(db, access, listing.EmployeeFilters(), 1, 25)
            without_dates = len(statements)
            statements.clear()
            listing.employees(
                db, access, listing.EmployeeFilters(date_from=START, date_to=END), 1, 25
            )
            with_dates = len(statements)
        finally:
            event.remove(h.engine, "before_cursor_execute", record)
    # One count, one page query and (spec 022) one assigned-device query for the
    # page; dates add the company time zone (catalog reads).
    assert without_dates == 3
    assert with_dates <= 5


# ---- the same numbers as the Overview ---------------------------------------------------


@pytest.mark.parametrize("actor", ["hr", "lead"])
def test_counts_match_the_overview(seeded, actor):
    h = seeded
    rows, _ = listed(h, actor)
    body = stats(h, actor, person_type="employee")
    done = sum(row["exams_done"] for row in rows)
    passed = sum(row["passed"] for row in rows)
    assert done == body["tiles"]["exams_taken"]["value"]
    assert round(passed * 100 / done, 1) == body["tiles"]["pass_rate"]["value"]
    weighted = sum(row["average_score"] * row["exams_done"] for row in rows if row["exams_done"])
    # Per-person averages are rounded to one decimal; the weighted mean stays within 0.1.
    assert abs(weighted / done - body["tiles"]["average_score"]["value"]) <= 0.1
    never = listed(h, actor, status="never")[1]["total"]
    assessed = body["employees_assessed"]
    assert assessed["total"] == len(rows)
    assert assessed["assessed"] == assessed["total"] - never


def test_overview_employees_assessed(seeded):
    h = seeded
    assert stats(h)["employees_assessed"] == {"assessed": 2, "total": 3}
    assert stats(h, "lead")["employees_assessed"] == {"assessed": 1, "total": 2}
    assert stats(h, team_id=h.other_team_id)["employees_assessed"] == {"assessed": 1, "total": 1}
    late = stats(h, date_from=date(2026, 11, 18), date_to=date(2026, 11, 18))
    assert late["employees_assessed"] == {"assessed": 1, "total": 3}
    assert stats(h, person_type="candidate")["employees_assessed"] is None


def test_overview_employees_assessed_counts_current_staff_only(seeded):
    """An archived employee who was assessed is in neither N nor M, so the
    Overview line matches the Employees list it links to."""
    h = seeded
    before = stats(h)["employees_assessed"]
    rows, _ = listed(h)
    gone = next(row for row in rows if row["exams_done"] > 0)
    with h.factory() as db:
        db.get(Employee, UUID(str(gone["employee_id"]))).status = "archived"
        db.commit()
    overview.clear_cache()
    after = stats(h)["employees_assessed"]
    assert after == {"assessed": before["assessed"] - 1, "total": before["total"] - 1}
    rows, meta = listed(h)
    assert gone["name"] not in names(rows)
    never = listed(h, status="never")[1]["total"]
    assert after["total"] == meta["total"] == len(rows)
    assert after["assessed"] == after["total"] - never


def test_overview_query_count_is_unchanged(seeded):
    """The two new numbers ride in the point-in-time statement (no extra query)."""
    from test_assessment_overview import count_selects

    h = seeded
    overview.clear_cache()
    assert count_selects(h) == count_selects(h, date_from=START)


# ---- export source "employees" -------------------------------------------------------------


def preview(h, scope, actor="hr"):
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins[actor].id))
        return export_data.preview(db, access, scope)


def test_export_employees_with_filters_matches_the_list(seeded):
    h = seeded
    filters = {"date_from": "2026-11-04", "date_to": "2026-11-17"}
    everyone = preview(h, {"source": "employees", "filters": filters})
    rows, _ = listed(h)
    # The never-assessed person is in the export too (no attempts).
    assert everyone["people_count"] == len(rows) == 3
    assert everyone["attempt_count"] == sum(row["exams_done"] for row in rows) == 5
    never = preview(h, {"source": "employees", "filters": {**filters, "status": "never"}})
    assert (never["people_count"], never["attempt_count"]) == (1, 0)
    team = preview(
        h, {"source": "employees", "filters": {**filters, "team_id": str(h.other_team_id)}}
    )
    assert (team["people_count"], team["attempt_count"]) == (1, 2)
    searched = preview(h, {"source": "employees", "filters": {**filters, "search": "visible"}})
    assert (searched["people_count"], searched["attempt_count"]) == (1, 3)


def test_export_with_the_exam_device_filter_matches_the_list(seeded):
    """Spec 022: "Several devices, none chosen" narrows the export exactly as
    it narrows the list."""
    from test_own_device_exams import make_device

    h = seeded
    filters = {"date_from": "2026-11-04", "date_to": "2026-11-17"}
    assert preview(h, {"source": "employees", "filters": {**filters, "exam_device": "unchosen"}})[
        "people_count"
    ] == 0
    make_device(h, "visible", name="Invented office PC")
    make_device(h, "visible", name="Invented home laptop")
    unchosen = preview(
        h, {"source": "employees", "filters": {**filters, "exam_device": "unchosen"}}
    )
    rows = data(h.api("GET", "/assessments/employees", params={"exam_device": "unchosen"}))
    assert unchosen["people_count"] == len(rows) == 1
    with pytest.raises(ValueError):
        export_scope.parse_scope(
            {"source": "results", "filters": {"exam_device": "unchosen"}}, require_format=False
        )


def test_export_employees_ticked_people(seeded):
    h = seeded
    ticked = [str(h.employees["visible"].id), str(h.employees["leademp"].id), h.x]
    found = preview(
        h,
        {
            "source": "employees",
            "people": ticked,
            "filters": {"date_from": "2026-11-04", "date_to": "2026-11-17"},
        },
    )
    # A ticked candidate is never exported from the Employees list.
    assert (found["people_count"], found["attempt_count"]) == (2, 3)


def test_export_employees_is_hr_only(seeded):
    h = seeded
    with pytest.raises(ApiError) as refused:
        preview(h, {"source": "employees", "filters": {}}, actor="lead")
    assert refused.value.status_code == 403


def test_export_scope_parses_the_employees_source():
    scope = export_scope.parse_scope(
        {"source": "employees", "filters": {"status": "never", "person_type": "candidate"}},
        require_format=False,
    )
    assert scope.source == "employees"
    assert scope.filters.status == "never" and scope.filters.person_type == "employee"
    assert scope.to_json()["filters"]["status"] == "never"
    with pytest.raises(ValueError):
        export_scope.parse_scope({"filters": {"status": "never"}}, require_format=False)
    with pytest.raises(ValueError):
        export_scope.parse_scope(
            {"source": "employees", "filters": {"status": "lost"}}, require_format=False
        )


def test_export_route_preview_with_the_employees_source(seeded):
    h = seeded
    response = h.api(
        "POST",
        "/assessments/admin/exports/preview",
        "hr",
        json={
            "source": "employees",
            "people": None,
            "filters": {"date_from": "2026-11-04", "date_to": "2026-11-17", "status": "waiting"},
        },
    )
    body = data(response)
    assert (body["people_count"], body["attempt_count"]) == (2, 5)
