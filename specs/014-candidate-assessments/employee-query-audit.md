# 014 — Employee query audit (spec section 6)

A candidate is an `employees` row with `status = "candidate"`. This file lists
every backend query on employees that was checked, what it filtered before and
what changed. Lead: everything outside the `assessment_*` services. Agent A:
the `assessment_*` services and the exam device (section C).

Method: every `select(...Employee...)`, `join(Employee)`, `db.get(Employee)`
and `Employee.status` use under `backend/app` (101 sites outside the
assessment services, 79 files with any `Employee` reference), plus raw SQL on
`employees` (none). Each site was read, not only grepped.

Why most sites are safe by construction: a candidate has no portal password
(`portal_password_hash` stays empty), no device, device token, work session,
screenshot, attendance, leave, meeting, shift reschedule, time adjustment,
payroll entry, task or team membership. A query that starts from one of those
tables, or from an authenticated device/portal token, can never reach him.

## A. Central changes (cover many call sites)

| Where | Before | After |
| --- | --- | --- |
| `services/employee_archive.py` `HIDDEN_EMPLOYEE_STATUSES` / `current_employee_clause()` | hides `deleted`, `archived` | also hides `candidate`. Used by 32 queries in 12 files: attendance, dashboard, employees (overview, monitoring, list default), leave requests, meetings, payroll (team picks), shift reschedules, teams (members), time adjustments, report options, timesheets |
| `services/employee_archive.py` new `staff_clause()` | — | `status not in ("candidate",)`; ANDed into queries that deliberately keep archived people |
| `services/team_scope.py` `ensure_employee_access` | any company employee (HR) | 404 `EMPLOYEE_NOT_FOUND` for a candidate. 59 call sites: every per-employee admin endpoint (profile, edit, archive, attendance, timesheets, payroll, deductions, devices, screenshots, enrollment codes, team member add, schedules) |

## B. Sites read one by one (outside the assessment services)

Legend: SAFE-ACTIVE = filters `status == "active"` (or active/invited);
SAFE-ROW = starts from a row a candidate never has, or from a device/portal
token; CLAUSE = uses `current_employee_clause()` (now hides candidates);
CHANGED = edited in this branch.

| File:line (approx.) | Query | Status filter before | Result |
| --- | --- | --- | --- |
| api/deps.py:86 | device token auth (Device+DeviceToken+Employee) | active | SAFE-ACTIVE |
| api/deps.py:252 | employee portal token auth | active | SAFE-ACTIVE |
| api/v1/employee_auth.py:80 | portal login by email | active + portal hash | SAFE-ACTIVE |
| api/v1/employee_auth.py:~100 | portal login via admin account -> `ensure_tracked_employee` | admin active | CHANGED (see person_access) |
| api/v1/employee_auth.py:146 | desktop-to-portal handoff | active | SAFE-ACTIVE |
| api/v1/auth.py:52 | admin's tracked employee | by admin link | SAFE-ROW (link refused for candidates) |
| api/v1/agent.py:325…1638 (13) | `db.get(Employee, device.employee_id)` | none | SAFE-ROW (device; enrolment needs active) |
| services/device_enrollment.py:111 | enrolment | `!= "active"` refused | SAFE-ACTIVE |
| api/v1/devices.py:117 | names for listed devices | none | SAFE-ROW |
| api/v1/devices.py:263 | reassign device | refuses `!= "active"` | SAFE-ACTIVE |
| services/session_tracking.py:67,83,280,303,376 | timezone/company of session employee | none | SAFE-ROW |
| services/screenshots.py:256,358 | screenshot upload owner | `!= "active"` refused / device | SAFE-ROW |
| services/screenshot_deletion.py:85 | screenshot owner | none | SAFE-ROW |
| services/closed_session_recovery.py:131 | device owner | none | SAFE-ROW |
| services/meetings.py:61,73 | device owner, lock | none | SAFE-ROW |
| services/time_adjustments.py:81 | device owner | none | SAFE-ROW |
| services/task_time.py:116 | employee of task time | none | SAFE-ROW |
| api/v1/attendance.py:234,322 | attendance roster, recalculation | CLAUSE | SAFE (clause) |
| api/v1/dashboard.py:98 | idle employees (WorkSession+Device join) | none | SAFE-ROW; headcounts use CLAUSE |
| api/v1/deductions.py:186 | deduction report employees | `!= "deleted"` | CHANGED: `+ staff_clause()` |
| api/v1/employees.py:136 | `/employees` list (incl. `?status=`) | `!= "deleted"` | CHANGED: `+ staff_clause()` (explicit `?status=candidate` returns nothing) |
| api/v1/employees.py:209 | employee export/profile columns | CLAUSE | SAFE (clause) |
| api/v1/employees.py:408 | `/employees-overview` (incl. `include_archived`, `employee_id`) | `!= "deleted"` | CHANGED: `+ staff_clause()` |
| api/v1/employees.py:~720 | `/employees-monitoring` | CLAUSE | SAFE (clause) |
| api/v1/employees.py:918 | `get_employee_or_404` (detail, edit, invite resend…) | via `ensure_employee_access` | CHANGED (central) |
| api/v1/employees.py:PATCH | status change | schema allows only active/inactive | SAFE (cannot set `candidate`) |
| api/v1/employee_portal.py:574 | names of comment authors | none | SAFE-ROW |
| api/v1/leave_requests.py:110,138 | leave queue / balances | CLAUSE / active+invited | SAFE |
| api/v1/meetings.py:74 | meetings list (join from MeetingRecord) | CLAUSE | SAFE |
| api/v1/payroll.py:905 | bulk schedule: all employees | CLAUSE | SAFE (clause) |
| api/v1/payroll.py:985,1056 | rows for chosen ids / item names | none | SAFE-ROW |
| api/v1/payroll.py:1124 | cancel company override: affected employees | `!= "deleted"` | CHANGED: `+ staff_clause()` |
| services/payroll.py:807 | draft payroll run employees | `!= "deleted"` | CHANGED: `+ staff_clause()` |
| services/payroll.py:829 | stale entry owner | none | SAFE-ROW (entry) |
| api/v1/people.py:101 | create person: existing employee by email | none | CHANGED: 409 `CANDIDATE_EMAIL_EXISTS` for any kind (it would have turned the candidate into an invited employee) |
| api/v1/people.py:287,328,377 | invitation owner | none | SAFE-ROW (a candidate has no invitation) |
| api/v1/people.py:468,472 | `resolve_person` (role, archive, restore, delete) | none | CHANGED: `+ staff_clause()` -> 404 |
| api/v1/people.py:685 | archived employees list | `== "archived"` | SAFE |
| services/person_access.py:42 | `ensure_tracked_employee` (admin identity by email; sets status active) | none | CHANGED: 409 `EMPLOYEE_IS_CANDIDATE` |
| api/v1/users.py:81 | `team_owner_employee_identity` (by email; creates/reuses) | none | CHANGED: 409 `EMPLOYEE_IS_CANDIDATE` |
| api/v1/projects.py:102,121,907 | task assignee (needs active team member) / names | active | SAFE-ACTIVE / SAFE-ROW |
| services/project_queries.py:184 | member names | none | SAFE-ROW (team members) |
| services/task_workflow.py:221,307 | task requests | none | SAFE-ROW |
| api/v1/screenshots.py:61,408,533,577 | timezones by id / filters / capture events | active or row | SAFE |
| api/v1/shift_reschedules.py:74; services/shift_reschedules.py:173,283,435 | reschedule rows | CLAUSE / row | SAFE |
| api/v1/teams.py:230 | team members | CLAUSE + membership | SAFE |
| api/v1/teams.py:~257 | add team member | `ensure_employee_access` | CHANGED (central) |
| api/v1/teams.py:515 | team idle employees | none | SAFE-ROW |
| api/v1/time_adjustments.py:46,88,134 | adjustment rows | CLAUSE / row | SAFE |
| api/v1/timesheets.py:93 | timesheet employees | active | SAFE-ACTIVE |
| services/timesheets.py:274,458,490,700,745 | leave/adjustment joins, ids from the list | row / ids | SAFE-ROW |
| services/report_queries.py:16 | report employee options | CLAUSE | SAFE (clause) |
| services/schedules.py, services/task_history_cache.py | by team membership | membership | SAFE-ROW |
| services/employee_profiles.py:41 `profile_source` | professional profiles (`active_only=False` path) | active only when asked | CHANGED: `+ staff_clause()` always |
| services/employee_profiles.py:144 | profile edit | active | SAFE-ACTIVE |
| services/employee_invitations.py:39 | onboarding status | status read | SAFE |
| services/hci_workspace.py:81 | old HCI workspace roster count | none (company) | CHANGED: `+ staff_clause()` |
| services/hci_workspace_profiles.py:27 | old HCI profile by id | none | CHANGED: `+ staff_clause()` |
| services/hci_reporting.py:25 | old HCI results (join HciCampaign) | none | SAFE-ROW (candidate attempts have no campaign) |
| services/hci_delivery.py:315; hci_planning.py:221; hci_profiles.py:77; hci_recurring.py:173 | old HCI targeting | active | SAFE-ACTIVE |
| services/hci_workspace_audience.py | old HCI audience | active (via profile_source) | SAFE |
| cli/seed.py:66 | seed | n/a (never against real data) | n/a |

Emails and notifications outside the assessment area: employee invitation
emails (`employees.py`, `people.py`) only through endpoints that now refuse a
candidate; request notifications (leave, time) and task notifications need
rows a candidate never has; old HCI notifications target active profiles.

## C. Assessment services and exam device (agent A, checked by the lead)

| File:function (line approx.) | Before | Result |
| --- | --- | --- |
| assessment_exams.py `non_staff_ids` (77), `is_candidate` (88) | — | new helpers on `STAFF_EXCLUDED_STATUSES` |
| assessment_exams.py `admin_requests` (777), H1/L1 | company only | CHANGED: candidates left out |
| assessment_exams.py `exam_sessions` (1168), H2 | approved/completed requests | CHANGED: candidates left out |
| assessment_exams.py `reveal_code` (972), 013 per-exam code | no person check | CHANGED: 409 `CANDIDATE_USE_CANDIDATE_CODE` |
| assessment_exams.py `direct_assign` | active only | SAFE-ACTIVE (404 for a candidate) |
| assessment_results.py `release` (194) | always notified and queued a plan | CHANGED: no notification, no plan for a candidate |
| assessment_results.py `results` leader (393), `_hr_results` (448), H9/L2 | no status filter | CHANGED: candidates left out |
| assessment_results.py `results_grid` | active team members | SAFE-ACTIVE |
| assessment_results.py `employee_assessments` (013 profile tab) | by id | LEFT: HR can open it with a candidate id (shows his results, which HR may see); a leader gets 404 (no team) |
| assessment_plans.py `_employee` (91), generate / criteria test | no status filter | CHANGED: 404 for a candidate |
| assessment_plans.py `request_refresh` (695) | no status filter | CHANGED: skips a candidate |
| assessment_plans.py `run_monthly` | active | SAFE-ACTIVE |
| assessment_survey.py `eligible_count`, `_active_employee_ids`, `remind`; portal side | active / portal token | SAFE-ACTIVE |
| capture pause (portal and agent) | portal token / tracker device | SAFE-ROW |
| assessment_open.py `_audience` (rollout, check-ins) | active | SAFE-ACTIVE |
| assessment_notifications.py `_recipient` (every channel) | active | SAFE-ACTIVE |
| portal exam catalogue and requests | portal token (active) | SAFE-ACTIVE |
| marker picker | admin users only | SAFE (marking queue keeps candidates, as the spec says) |
| assessment_devices.py `in_use_by` | session person | shows a candidate's name to HR on the device list (HR may see it) |
| assessment_station.py `authenticate_session`, `sign_in` | active only | CHANGED: also a candidate whose sign-in is not refused; ends his session on expiry or outcome |
| assessment_station.py `_candidate_list` | — | new; lead fix: voided attempts no longer shadow a live one |
| hci_jobs.py `maintain` | — | CHANGED: `delete_due` (20 per run, runs even with the switch off, as a retention duty) |

The server rule (a candidate never receives a result) was checked by reading
every station response builder: `_attempt_view`, `_intro`, `submit`,
`_candidate_list`, `candidate_unlock`, sign-in. None carries a score, pass,
section score, pass mark, feedback or key. The pass mark stays inside the
sealed form. `test_candidate_station.py` walks every response for these keys.
