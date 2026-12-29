# Contract: task requests from employees (28 Dec 2026)

An employee asks to do a task of one of their houses, without an auction. Once agreed it is an ordinary house task.

## Data

`house_task_requests` (migration `20270104_000102`), one row per task. The task is made with the request, with
`tasks.status = "requested"`, no holder and no place on a board. Every route names a request by its **task id**.

| State | Meaning | Next |
|---|---|---|
| `waiting` | sent, nobody answered | `agreed`, `offered`, `declined`, `withdrawn` |
| `offered` | a manager answered and the employee has to say yes | `agreed`, `refused`, `declined`, or `offered` again |
| `agreed` | the task is `active`, held by the employee, with an award of source `direct` | the task goes its own way |
| `declined`, `refused`, `withdrawn` | closed | none |

`version` starts at 1 and goes up with every manager's answer. Every decision names the version it was made on; another
one is 409 `REQUEST_CHANGED`, a closed request 409 `REQUEST_CLOSED`. `asked` keeps the first terms and `agreed` the
last ones. Locks: the request, its task, its house.

## What counts as a change

The answer holds the **complete** terms: a field left out is empty. Title, points, deadline, start date, description,
estimate, priority, labels, metrics and checklist are compared with what was asked, and every rule of the task with
its house. Nothing different and `requests.employee_accepts = changed`: agreed at once. Otherwise `offered`.

## Routes

| | Employee (portal and tracker) | Managers (dashboard and Manage houses) |
|---|---|---|
| Lists | `GET /requests`, `GET /requests/form` | `GET /requests?state=waiting\|offered\|closed&house_id&before` |
| One | `GET /requests/{task}` | `GET /requests/{task}` |
| Write | `POST /requests` (`request` + `files`), `POST .../withdraw`, `.../accept`, `.../refuse` | `POST .../answer`, `.../decline` |
| File | `GET .../files/{file}` | `GET .../files/{file}` |

Other refusals: `HOUSE_NOT_FOUND` (not in that house), `REQUESTS_OFF`, `OWN_REQUEST` (403), `SELF_ACCEPTOR`,
`LIMIT_REASON_REQUIRED`, `REQUEST_NOT_FOUND` (404: somebody else's, or another house's), and those of the task form.

Also: `REQUEST_LIMIT` (409, `limit`) and `BANNED_FROM_ASKING` (403) when sending; `OWN_TASK_LIMIT` (409) when the
employee accepts an answer after reaching a house limit that blocks. `GET /requests/form` gives each house `blocked`:
null, `{reason: "limit", waiting, limit}` or `{reason: "banned"}`, about the reader only. The managers' `answer` checks the
open-task limit with the same function as an award: `LIMIT_REASON_REQUIRED` under `warn`, `OPEN_TASK_LIMIT` under `block`.

## Time

While a request is open and `requests.track_while_waiting` is on, the employee can select it like a task. When it ends
without an agreement, `task_id` of its sessions, screenshots and meetings becomes empty, and nothing else of those
rows changes. No attendance, payroll, idle or capture code is involved.

## Settings (company, house)

| Key | Starts as |
|---|---|
| `requests.allowed` | on |
| `requests.employee_accepts` | `changed` (or `always`) |
| `requests.track_while_waiting` | on |
| `requests.max_waiting` | no limit; counts `waiting` requests in this house only |
| `requests.banned_may_request` | on |
| `notifications.requested`: sent, taken back | house managers (or admins) |
| `notifications.request_answered`: agreed, sent back, declined (to the person); accepted, refused (to managers) | the person who asked and the house managers |
