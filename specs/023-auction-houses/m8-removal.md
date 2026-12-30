# M8: what goes, what stays

Written before anything was deleted, from commit `54c03df1`.

## 1. Belongs only to the old system: removed

### Tables and columns

Dropped by the last migration, which refuses while old rows exist.

| Table | What it held |
|---|---|
| `projects` | Projects, and the "General Work" project of each team |
| `task_workflow_requests` | Requests to approve a new task or a finished one |
| `task_collaborators` | People added to an old task. Houses use `task_shares` |
| `task_deliveries`, `task_bids` | Old agreed points, auctions and bids (spec 013) |

| Column | Table |
|---|---|
| `project_id` | `tasks`, `work_sessions`, `screenshots`, `meeting_records` |
| `recurrence_rule`, `review_note`, `completion_note`, `reviewed_by_admin_user_id`, `reviewed_at` | `tasks` |
| `workflow_request_id` | `task_notifications` |

`tasks.house_id` becomes required, and the rules `uq_tasks_project_name` and `ck_tasks_one_parent` go with `project_id`.

### Server

| Where | What |
|---|---|
| `api/v1/projects.py` | Every `/projects`, `/tasks`, `/project-summaries` and `/task-metrics` address of the dashboard. The three `/notifications` addresses move to `api/v1/notifications.py` |
| `api/v1/task_delivery.py` | Every address of old points and auctions. `/agent/task-notifications` and `/agent/task-board` stay for installed trackers |
| `api/v1/employee_portal.py` | `/employee-portal/projects` and `/employee-portal/tasks…` |
| `api/v1/agent.py` | The work behind `/agent/projects` and `/agent/tasks…`. The addresses still answer, see section 4 |
| Services | `projects`, `project_queries`, `task_delivery`, most of `task_workflow` |
| Other | `domain/task_points.py`, `schemas/task_delivery.py`, models `Project`, `TaskWorkflowRequest`, `TaskCollaborator`, `TaskDelivery`, `TaskBid` |
| General Work | Creating it with a team, and choosing it when tracking starts without a task |
| Flag | `TASK_POINTS_ENABLED`. A line left in the live settings file is ignored |
| Permissions | `projects.view`, `projects.manage`, `tasks.auctions.manage`, `tasks.quality.review`, `tasks.rewards.approve` |
| Notification types | Task approval, review, assignment, comment, blocked, deadline and old auction notices. They are created while a list is opened; there is no scheduled job |

### Screens

| Where | What |
|---|---|
| Dashboard | Projects & Tasks (`_app.projects.tsx`, `_app.projects.$projectId.tsx`), `features/projects`, `features/task-delivery`, `api/projects.ts`; its menu entry; the task and project parts of the team page; approve and return buttons on Notifications; task points history on the employee page |
| Portal | The old tasks tab with its drawers (`AddTaskDrawer`, `TaskDrawer`, `TaskTable`), old auctions, delivery panel and history |
| Tracker | `TaskInbox`, the old task list and picker, "New task", changing a stage and the checklist outside houses |

## 2. Shared with auction houses: stays

`tasks`, `task_checklist_items`, `task_comments`, `task_attachments`, `task_dependencies`, `task_activities`, `task_notifications`,
`task_point_entries` (the ledger), `work_focus_requests`; the services `task_time`, `task_history_cache`, `task_attachments`; from `task_workflow`:
recording activity, creating a notification, blocking a task, and the notification lists.
Notices about profiles and job descriptions use the same table and stay.

## 3. Places that read `project_id` or an old task

| Place | After M8 |
|---|---|
| `session_tracking` | A session names a house task or none |
| `activity_timeline` (Timesheets, Reports, Monitoring, day views) | Task name, house name, or "No task" |
| `api/v1/sessions`, `screenshots`, `employees` | The same. The `project_id` filter is gone; `project_id` in answers stays and is empty, because installed trackers read it |
| `services/screenshots`, `meetings` | The same |
| `employee_queries` (tasks on the employee page) | House tasks only |
| `manual_overtime`, exports | No task, as before |
| Attendance, payroll, cycle review, deductions | Never read a task or a project |

`work_sessions.team_id` is not part of the link and is not changed.

## 4. What an installed tracker gets

| It calls | It gets |
|---|---|
| `GET /agent/projects` | An empty list |
| `GET /agent/tasks`, `/agent/tasks/recent` | The person's house tasks, or an empty list |
| `GET /agent/task-board` | "Not enabled", an empty page |
| `GET /agent/task-notifications` | An empty list, and the arrival times it also carried. Installed trackers read house notices at their own address already; here they would come twice |
| `POST /agent/tasks`, `PATCH /agent/tasks/…`, its checklist | 410 and "Update Khaliduo…", in plain words |
| Start, switch or a meeting that names an old or deleted task | It works, with no task. Time is never refused because of a task |

## 5. The order on the live site

The migration that drops tables cannot travel with the first deploy: a deploy runs every migration it finds, this one would refuse, and
the deploy would put the old code back. It therefore sits in its own branch, `feat/023-m8-drop-old-tables`, one commit after this one,
to merge after the removal command has been run. The code of M8 runs on the database before and after it.
