# Spec 022 findings (build-order step 1)

Branch `feat/022-tracker-profile-jd` from `feat/021-exam-rules-and-logs`
(`ceec082`; 021 is not merged). Design and contracts: `contracts.md`.

## Devices: registered, assigned, changed
- Table `devices` (`backend/app/models/device.py`). Status is only `active` or
  `revoked`. There is no "pending approval" state: a new installation is
  active at once (`services/device_enrollment.py: enroll_employee_device`).
- One computer belongs to one employee. A different employee signing in on it
  is refused (409 `DEVICE_ALREADY_ENROLLED`) and recorded in
  `device_sign_in_attempts` until HR resolves it (reassign or dismiss). That
  unresolved row is the only "pending change" that exists, so it is what
  "pending a change" means for tickets.
- HR / general admin: reassign (`POST /devices/{id}/reassign`, closes work
  sessions and revokes tokens), revoke, reactivate (`api/v1/devices.py`).
- An employee can own more than one active device (old laptops are rarely
  revoked; on the live system 13 employees have two or more active devices).
  "Most recently seen" was too loose to decide which one may open exams
  without a code, so the owner set the rule (16 Dec): the **exam device** is
  the device HR or a general admin marked "Exam device"; else his only active,
  non-revoked device; else none. Two or more active devices and no mark =
  "several devices, none chosen": no computer opens exams without a code
  until HR chooses; the HR code path still works. One mark per employee
  (marking another moves it, audit `exam_device_marked`); registering a
  device never creates or moves it; revoking or reassigning the marked
  device clears it (with exactly one active device left, rule 1 applies
  again); reactivating does not bring it back.

## What the tracker holds
- A device JWT (`type=device`) stored encrypted with `safeStorage` in
  `userData/identity.json`, hash-checked against `device_tokens`
  (`api/deps.py:get_current_device`). The employee password is used only at
  enrollment and never stored.
- All HTTP runs in the Electron main process (`electron/services/agentApi.ts`);
  the renderer talks through `window.khaliduo` (preload, contextIsolation) and
  never sees the token.
- The version is sent in request bodies (`agent_version` in heartbeats and
  enrollment), not a header. `update_required` comes back on the heartbeat.

## Tracker screens and web content
- One frameless `BrowserWindow` loading local files (`dist-khaliduo`); no
  remote content, no webview, no partitions. `setWindowOpenHandler` denies,
  `will-navigate` blocks other URLs; CSP meta in `index.html`.
- Views in `src/App.tsx` (one 5,600-line component): Tracker, Tasks,
  Requests, Meeting, Insights, Settings (`src/ui/shell/TopBar.tsx`). No
  router, **no i18n** (English only), tokens `--k-*` in
  `src/ui/theme/tokens.css`, Tailwind 3, Remix icons, SweetAlert2 dialogs.
- The idle alert is not a separate window: it is an overlay in the main
  window, which is forced on top (`setAlwaysOnTop(true,"screen-saver")`,
  focus, flashFrame) by `setIdleAlertAttention`. Update attention and the
  tracking-start prompt do the same. Idle is measured (`powerMonitor` +
  input probe) and recorded (`idle_started` state event, heartbeats)
  independently of the overlay.
- The portal opens in the default browser with a 120 s handoff token
  (`POST /agent/employee-portal-handoff`, `KHALIDUO_EMPLOYEE_PORTAL_URL`).
- Screenshot pause for the staff survey: server-driven (`capture_pause_check`
  on the heartbeat, then `GET /agent/capture-pause`).
- Tests: `node --test tests/*.test.ts` (85 files), lint `oxlint`, type check
  only through `tsc` in the build scripts. Current version 2.0.23.

## Portal profile today
- `GET/PATCH /employee-auth/me` (name and avatar only). No profile page; the
  portal is one route with tabs (`EmployeeWorkspace.tsx`).

## Employee fields that exist
name, email, employee_code, job_title, primary team and `team_members`
(leaders are `team_owners` admin users), start_date (join date), status,
archived_at, timezone, avatar_url (photo), professional specialisation /
seniority / stack, annual_leave_days and `leave_balances`, schedule in
`employee_work_profiles` (shift, working days, required daily minutes,
schedule type). Salary, bank, deduction and overtime columns live on
`employee_work_profiles` and payroll tables and are never read by the
profile service.

## Exams today (spec 015/021)
- `/exam` station sessions (`assessment_exam_station_sessions`, `kxs_`
  token, 11 h, one per person, takeover). Employees need an HR code that
  covers every exam ready at reveal time; candidates use email + password.
- Requests (`assessment_exam_requests`) hold approval state and `due_at`; no
  availability window existed on assignments.
- Spec 021 exits: `assessment_exam_exits`, `record_exit`, forced submit.

## Protected areas touched
- **R05 (identity and session)**: device tickets, own-device sessions, the
  tracker window key; new tracker IPC and window.
- **R08 (permissions)**: own-device sessions open exams without a code; job
  descriptions visible to the employee, HR and general admin only; leader
  profile view.
- **R03/R09 (idle and privacy)**: the idle alert is held during an exam (the
  measurement and recording are unchanged); screenshots continue as today.
- **R10 (release)**: tracker version bump to 2.0.24 (no installer built).
No rule requires an owner decision before the change; warnings are given in
Arabic in the report and commit messages.

## Design summary
- Ticket: device-authenticated, single use, 60 s, bound to employee + device
  + a per-window key that only the tracker's main process knows and injects as
  a request header into its own isolated window. A pasted ticket has no key
  and is refused. Own-device sessions keep requiring that header.
- Availability window on exam requests, checked once before open/start.
- Idle alert hold from a server "exam hold" query; tracker focus events make
  overlapping exits non-counted.
- Profile: one service, three viewers (self, HR, leader without JD).
- Job descriptions: versioned structured content, states, import (screen and
  CLI share code), PDF via the spec 017 WeasyPrint renderer.

## Migration
One migration `20261219_000092_tracker_profile_job_descriptions.py` (single
head after 000091). Tables and columns are listed in `contracts.md` §0.
