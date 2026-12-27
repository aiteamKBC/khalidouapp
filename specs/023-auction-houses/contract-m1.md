# M1 contract

Written by the lead before the parallel work. Response shapes are in
`frontend/admin-dashboard/src/features/auction-houses/model/types.ts`; request
bodies in `backend/app/schemas/auction_houses.py`. Change either only together
with this file.

Every answer uses the usual envelope: `{success, data}` or
`{success: false, error: {code, message, details?}}`.

## Flag

`AUCTION_HOUSES_ENABLED`, default off. While off, every route below answers 404
`NOT_FOUND`, except the three `status` routes, which answer `{enabled: false}`
with zero counts. No old route, query, screen or tracker behaviour changes.

## Who

- **Admin**: `auction_scope.is_house_admin` (full company admin, HR, Super Admin).
- **Manager**: a dashboard account named on the house. Sees only those houses.
- **Employee**: takes part through a team, or in a house open to everyone. Sees
  only the work he holds.
- A house, task or team outside the caller's scope answers 404, never 403.

## Dashboard routes, prefix `/auction-houses` (admin token)

| Route | Who | Body | Data |
|---|---|---|---|
| GET `/status` | any | | `AdminStatus` |
| GET `` `?status=active\|archived` | both | | `HouseList` |
| POST `` | admin | `HouseCreate` | `HouseCard` (201) |
| GET `/directory` | both | | `Directory`. A manager gets the teams, employees and managers of his houses only |
| PUT `/teams/{team_id}/arms` | admin | `ArmsUpdate` | `Team`. 409 `CREST_TAKEN`, `details.team_name` |
| GET `/settings/catalogue` | both | | `Catalogue` |
| GET `/settings?level=&owner_id=` | admin: all; manager: his houses and their tasks | | `SettingsAt` |
| PUT `/settings` | same | `SettingsUpdate` | `SettingsAt`. 422 `INVALID_SETTING`, `details.key` |
| GET `/settings/history?level=&owner_id=&limit=` | same | | `SettingChange[]`, newest first, limit 1 to 100. At house level it includes that house's tasks; at company level it includes everything |
| PATCH `/{house_id}` | admin | `HouseUpdate` | `HouseCard` |
| GET `/{house_id}/board` | both | | `Board` |
| GET `/{house_id}/form?task_id=` | both | | `TaskForm` |
| POST `/{house_id}/tasks` | both | `HouseTaskCreate` | `TaskDetail` (201) |
| GET `/tasks/{task_id}` | both | | `TaskDetail` |
| PATCH `/tasks/{task_id}` | both | `HouseTaskUpdate` | `TaskDetail` |
| POST `/tasks/{task_id}/assign` | both | `Assignment` | `TaskDetail`. Ends the present award and starts a new one |
| POST `/tasks/{task_id}/archive` | both | `ArchiveTask` | `{archived: true}` |
| Shared task routes, below | both | | |

Literal paths (`status`, `directory`, `teams`, `settings`, `tasks`) are declared
before `/{house_id}`.

## Employee routes, twice with one implementation

`/employee-portal/auction-houses` (employee token) and `/agent/auction-houses`
(device token). Built by one function that takes the auth dependency, so the two
can never differ.

| Route | Body | Data |
|---|---|---|
| GET `/status` | | `EmployeeStatus` |
| GET `/work?house_id=` | | `MyWork`. Without `house_id`: every house he takes part in or holds work in |
| GET `/tasks/{task_id}` | | `TaskDetail` |
| POST `/tasks/{task_id}/move` | `MoveTask` | `TaskDetail` |
| GET `/focus` | | `Focus`. `other_work` is true while the tracker is on a task from the old projects |
| PUT `/focus` | `FocusChoice` | `Focus`. Portal only; the desktop app uses its existing session route |
| GET `/notices` | | Unread house notices for the tracker. Tracker only, same shape as its present notice feed |
| Shared task routes, below | | |

## Shared task routes (dashboard and employee prefixes)

| Route | Body | Data |
|---|---|---|
| POST `/tasks/{task_id}/checklist` | `ChecklistAdd` | `TaskDetail` |
| PATCH `/tasks/{task_id}/checklist/{item_id}` | `ChecklistChange` | `TaskDetail` |
| DELETE `/tasks/{task_id}/checklist/{item_id}` | | `TaskDetail` |
| POST `/tasks/{task_id}/comments` | `CommentAdd` | `TaskDetail` |
| POST `/tasks/{task_id}/attachments` | multipart `file` | `TaskDetail` |
| GET `/tasks/{task_id}/attachments/{attachment_id}/file` | | the file |
| POST `/tasks/{task_id}/block` | `BlockTask` | `TaskDetail` |
| POST `/tasks/{task_id}/unblock` | `UnblockTask` | `TaskDetail` |
| POST `/tasks/{task_id}/dependencies` (dashboard only) | `DependencyAdd` | `TaskDetail`. 409 `DEPENDENCY_CYCLE` on any loop, not only direct ones |
| DELETE `/tasks/{task_id}/dependencies/{dependency_id}` (dashboard only) | | `TaskDetail` |

## Rules the server applies

- `tasks.stage` of a house task holds a meaning (`auction` … `done`).
  `tasks.house_column_id` holds the column; `domain/auction_houses/board.column_for`
  finds a home when the column was removed.
- `tasks.project_id` is empty for a house task, so every old query that joins
  projects never sees one.
- Creating assigns at once: stage `held`, one active `task_awards` row, and
  `tasks.assignee_employee_id` kept equal to it.
- `assignment.direct` off: 409 `DIRECT_ASSIGNMENT_OFF`.
- The person must be able to take part in the house: 422 `NOT_IN_HOUSE`.
- `points.precision` whole or half: 422 `POINTS_PRECISION`.
- `work.max_open_tasks` reached: with `work.limit_action` = block, 409
  `OPEN_TASK_LIMIT`; with warn and no `over_limit_reason`, 409
  `LIMIT_REASON_REQUIRED`. Both carry `details: {open_tasks, limit}`. Counted under
  the house lock.
- `task_form.*`: `required` and empty on create gives 422 `FIELD_REQUIRED` with
  `details.field`; `off` and sent gives 422 `FIELD_HIDDEN`.
- `metrics.list`: a score for a metric that is not active gives 422
  `UNKNOWN_METRIC`. `task_settings` and `house_settings` are saved first, through the
  same path as PUT `/settings`, in the same transaction.
- Moves use `board.refusal`. Only the holder moves; managers do not. Codes:
  `ONLY_HOLDER_MOVES`, `MOVE_IS_A_DECISION`, `TASK_BLOCKED`,
  `WAITING_FOR_DEPENDENCIES`, all 409.
- The award's `over_limit_reason`, colleagues' names and work, and rule history
  never appear in an employee answer. A manager's own comments and actions are signed;
  a comment by someone who held the work before has no author. Employee answers are built by naming each
  field, never by removing fields from a manager's answer.
- Other refusals. 409: `TASK_ARCHIVED`, `TASK_FINISHED`, `HOUSE_ARCHIVED`, `NOT_BLOCKED`,
  `DEPENDENCY_CYCLE`. 422: `DEADLINE_BEFORE_START`, `DEPENDENCY_NOT_IN_HOUSE`. 403:
  `CHECKLIST_LOCKED`, `BLOCK_NOT_ALLOWED`. A missing piece is 404 with its own name.
- `task_form.attachments` = required is checked by the form only: files are uploaded after
  the task exists.
- Writers lock the task row, then the house row (`auction_scope`), then write.
- Every admin write calls `record_audit_log`; every task change calls
  `record_task_activity`.

## "Working on this now"

- Desktop: the existing `POST /agent/sessions/{id}/task`. After it succeeds, the
  route calls `auction_tracking.task_selected`, which clears a pending portal
  choice and, when `board.follow_working_on` is on, moves a held card to the first
  working column (respecting `board.refusal`).
- Portal: `PUT /focus` saves a `work_focus_requests` row. The tracker reads it from
  `GET /agent/auction-houses/focus` every 30 seconds with its notices and applies it
  with its own existing call. The portal never changes a session, so time is
  never touched from the web.

## Tracking without a task (flag on)

- A session that starts with no task stays with no task. Today the server picks the
  first assigned one.
- A session restarted by a heartbeat or a long idle keeps its task only while that
  task can still be selected; otherwise it continues with no task and no error.
- New teams get no "General Work" project, and a quick task without a project
  answers 400 `PROJECT_REQUIRED`.
- `list_employee_tasks` returns old assigned tasks plus held house tasks whose
  meaning is `held` or `working`. To the tracker a house task looks like: stage
  `assigned` or `in_progress`, `project_id: null`, `project_name` the house name,
  `team_id: null`, `house_id` set.
- `get_employee_task_context` stays as it is for old tasks. House tasks go through
  `auction_tracking.selectable_task`.

## Notifications in M1

`create_notification` with type `house_assigned`, `house_comment` or
`house_blocked`, sent to the roles chosen in `notifications.assigned`,
`notifications.comment` and `notifications.blocked`. Never to the person who acted.
"Admins" means full admins of the company.

## Seams between the parallel work

Signatures are fixed; the owner of a file may add to it.

**`services/auction_settings.py`** (houses and settings)
- `values_for(db, company_id, *, house_id=None, task_id=None) -> dict[str, Any]`: every resolved rule.
- `values_for_houses(db, company_id, house_ids) -> dict[UUID, dict[str, Any]]`: one query for a list.
- `save(db, admin, *, level, owner_id, set_values, clear) -> None`: validates, checks scope and
  company-only rules, writes values and history. Flushes, never commits.
- `drop_task_layer(db, task_id)`: not needed in M1.

**`services/auction_houses.py`** (houses and settings)
- `arms_by_team(db, company_id) -> dict[UUID, tuple[str, str]]`
- `badges(db, houses) -> dict[UUID, dict]`: `HouseBadge` by house id.
- `people(db, company_id, *, employee_ids=(), admin_ids=()) -> dict[tuple[str, UUID], dict]`:
  `Person` by `("employee" | "admin", id)`.
- `house_card(db, admin, house) -> dict`: `HouseCard`.

**`services/auction_tasks.py`** (tasks)
- `start_if_held(db, employee, task) -> bool`: moves a held card to the first working column when
  `board.refusal` allows it. Flushes, never commits, never raises for a refusal.

**`services/auction_tracking.py`** (tracking and desktop)
- `selectable_task(db, employee, task_id) -> tuple[Task, AuctionHouse] | None`
- `tracker_tasks(db, employee) -> list[dict]`: held house work in the old tracker shape.
- `task_selected(db, employee, task_id | None)`, `focus(db, employee) -> dict`,
  `request_focus(db, employee, task_id) -> dict`.

Routes: `api/v1/auction_houses.py` (houses, settings, crests), `api/v1/auction_tasks.py` (board, form,
tasks, and `employee_routes(dependency)`), `api/v1/auction_focus.py` (GET `/focus` on both employee
prefixes, PUT `/focus` on the portal). Services flush; the route commits once.

**Frontend.** `employee/` (shared by portal and desktop: no `@/` imports, no React Query, no host
APIs; data only through `EmployeeClient`), `components/` (dashboard), `queries/`, `api/`.
`employee/TaskBody.tsx` and `employee/HouseBoard.tsx` serve both sides; their props are fixed.
