# Contract: house managers are employees (28 Dec 2026)

Replaces what contract-m1.md says about `manager_ids`. Everything else in M1 to M7 stands.

## Accounts

What managers do is still recorded against an `admin_users` row, so nothing that keys on one changed.

| The employee has | What they manage with |
|---|---|
| a linked, active dashboard account | that account, in the dashboard |
| an active dashboard account with the same email, not linked | it is linked when they are chosen |
| none, or one that was taken away | a **house-only account**: status `house_manager`, no permissions, no usable password |

A house-only account cannot sign in anywhere. Every dashboard route and list asks for `active`. The
routes of `app/api/auction_deps.py` (all `/api/v1/auction-houses/...`) also take the **employee portal
token** of a person whose house-only account manages at least one house. It ends when they are taken
off their last house, when their employee record is no longer active, or when the feature is off.
An employee with a dashboard account who sends a portal token gets 403 `NOT_A_HOUSE_MANAGER`.

When somebody with a house-only account is given a real one (People, Users), the same row becomes it,
also after they were archived. When an earlier dashboard account with their email exists, a new role in
People brings that one back and it takes over from the house-only one; an invitation or Users answers 409
`ADMIN_EMAIL_EXISTS`, as it always did. The Users routes do not know a house-only account (404).
Taking over moves houses, waiting steps and notices, and the rules that name the account.

## Sign-in

A link made or taken back in Accounts, or by choosing an employee whose account has the same email, sets
`admin_users.keeps_own_sign_in`. From then on neither side's name, email or password is copied to the other:
not at sign-in, on the Users page, after a password change or reset, or with a new role in People. The
account's password does not open the portal, nor the employee's the dashboard. A password typed with a new
role goes to the side that role is about. Accounts without the mark work as they always did
(`person_access.ensure_tracked_employee`). The mark goes when an account is given a sign-in anew.
409 `EMPLOYEE_HAS_OWN_ACCOUNT`: another unlinked account has the employee's email; it would be refused at its
next sign-in, so that one is linked instead.

## Shapes

- `POST /auction-houses`: `manager_ids` are **employee** ids, 1 to 50.
- `PATCH /auction-houses/{id}`: `manager_ids` (employee ids) replaces the list. `unlinked_manager_ids`
  (account ids) keeps managers from before whose account is linked to nobody; only managers this house
  already has are accepted, else 422 `INVALID_MANAGER`. At least one manager over both.
- `HouseCard.managers[]`: `Person` (id = account id) plus `employee_id: string | null` and
  `has_account: boolean` (false: house-only).
- `GET /auction-houses/directory`: `employees[]` have `job_title` and `has_account` (an active dashboard account, linked or with the
  same email); new `leaders: {team_id, employee_id}[]`,
  the team leaders already set in Khaliduo (`team_owners`).
- `GET /auction-houses/status`: new `account_id`.
- `GET /auction-houses/accounts` (company admins): `{unlinked: Account[], linked: Account[]}`,
  `Account = {id, name, email, role, is_admin, houses: Name[], employee: Person | null, can_change}`.
  In `unlinked`, `employee` is the one with the same email, as a suggestion.
- `PUT /auction-houses/accounts/{id}/employee` `{employee_id}` and `DELETE` on the same path answer with
  the list again. Audit entries `account_linked` and `account_unlinked`, entity `admin_user`.
  Errors: 404 `ACCOUNT_NOT_FOUND`, `EMPLOYEE_NOT_FOUND`; 403 `ACCOUNT_PROTECTED` (your own, the owner's
  or a higher role's); 409 `ACCOUNT_ALREADY_LINKED`, `EMPLOYEE_ALREADY_LINKED`, `MANAGERS_NOT_LINKED`
  (unlinking a manager where managers may bid).
- `GET /auction-houses/notices?before=` and `POST /auction-houses/notices/seen`: the manager's own house
  notices, same shape as the tracker's list.
- `GET /employee-portal/auction-houses/status` (and the tracker's): new
  `manages: {house_count, unread_count, review_count} | null`, null for managers with a dashboard account.

## Linking

Linking moves the houses, waiting acceptance steps and notices of a house-only account to the linked
one. In auctions that are still undecided, where the account could read the bids as nobody's, its owner
can no longer start bidding; a bid already sent stays.

## Returned work, and comments

- Work that came back, in a house where managers may bid: its old price, its old bids and its history
  figures are sealed (`points_hidden`) for every manager who takes part in the house, until they open
  them. `TaskDetail.returned.sealed` says so. `POST /auction-houses/tasks/{id}/returned/open` opens them,
  ends that manager's chance to bid on the task, and answers with the task.
- `POST .../tasks/{id}/comments` takes `for_worker: boolean` (default false; ignored from an employee).
  A manager's comment written while an auction runs, or after work came back and before somebody has it
  again, is shown to the people on the work only with `for_worker`. `TaskDetail.comment_private` says
  whether a comment written now would be kept back; `comments[].private` says it of each one.
- While the feature is off, `/employee-portal/notifications` and `/notifications` leave out notices whose
  type starts with `house_`, before the limit of 100 is applied.
