# Khaliduo tracker 2.0.24: release notes

Status: source only. No installer has been built or published. The owner
builds the installer himself (see `manual-test-tracker.md`).

## For employees

- **Assessments** (new tab). See the exams that are ready, waiting for HR,
  scheduled for later, closed or done, with the time allowed and when each
  one is available. Press **Start exam** to take a ready exam in its own
  Khaliduo window, without an HR code, on your assigned tracking computer.
  Ask for an optional exam, follow your requests and cancel one. Due
  questionnaires, the staff survey and check-ins open in the employee portal.
  Released results and feedback are listed; correct answers are never shown.
  A badge on the tab shows how many things are ready or due.
- **Profile** (new tab). Your identity, work details, professional details,
  device and Khaliduo version, and an editable "About me" (up to 1,000
  characters). Ask HR to correct anything that is wrong.
- **Job description**. When HR sends you one, a banner and a dot on the
  Profile tab tell you. Read it in full, see "What changed" and the changes
  highlighted against the version you saw before, then **Approve** (one
  confirmation) or **Request changes** (10 to 2,000 characters, optional
  section). After approval: "Approved on <date>", **Save PDF**, and
  **Request an edit**.
- **Arabic**. The Assessments and Profile tabs have an English / Arabic
  switch (right-to-left in Arabic). The rest of the app is unchanged.
- **During an exam** Khaliduo does not pop up the idle alert, the
  "Start work tracking?" or "Tracking is still paused" prompts, or the update
  prompt over the exam. If you are still idle when the exam ends, the alert
  appears as usual. Idle time is still measured and recorded exactly as before.

## If Start does not work

Khaliduo explains why in plain words (exams without a code turned off,
account not active, not your assigned computer, a change of computer waiting
for HR, Khaliduo too old, or no connection) and offers **Open the exam
link**: ask HR for a code and use the normal exam page.

## Technical summary

- Version `2.0.24` (`package.json`, `package-lock.json`). The server's
  `ASSESSMENT_OWN_DEVICE_MIN_AGENT_VERSION` defaults to `2.0.24`.
- New IPC (main process only; the renderer never sees the device token or
  the exam window key): `agent:assessments-summary`,
  `agent:assessments-catalogue`, `agent:assessments-request-exam`,
  `agent:assessments-cancel-request`, `agent:open-exam-window`,
  `agent:open-portal-assessments`, `agent:profile`, `agent:profile-update`,
  `agent:profile-correction`, `agent:jd-get`, `agent:jd-approve`,
  `agent:jd-request-changes`, `agent:jd-request-edit`, `agent:jd-save-pdf`;
  push `agent:exam-window-state`. All input is validated in main.
- Exam window: one at a time, partition `exam-<random>` (in memory, cleared
  on close), sandboxed, context isolation, no preload, no devtools, no menu,
  new windows denied, navigation and redirects limited to the portal origin,
  print/save/view-source/devtools shortcuts and the context menu blocked,
  `window.print` disabled, downloads and permission requests refused. A
  fresh 32-byte window key per window is sent with `POST /agent/exam-ticket`
  and then only as `X-Khaliduo-Window` on requests to the API origin.
  Closing asks for confirmation; the exam page counts the exit (spec 021).
- Exam hold: `exam_hold_check` on the heartbeat starts `GET /agent/exam-hold`
  polling (every 30 s while held). The hold never outlasts `hold_until`; a
  failed poll means no hold. Prompts that would take focus while an exam may
  still be running are reported to `POST /agent/focus-events`.
- An update that finished downloading waits until the exam window closes,
  because installing restarts Khaliduo and would close the exam.

## Protected areas (advisory)

- R03/R09: only the presentation of idle prompts is held; idle detection,
  `idle_started` events, heartbeats and screenshots are unchanged.
- R05: device ticket and per-window key; IPC sender checked.
- R10: version bump only; installer, signing and update flow unchanged except
  that an automatic install waits while the tracker's exam window is open.
