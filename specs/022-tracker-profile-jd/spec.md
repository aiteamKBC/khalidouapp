# Spec 022: Assessments and Profile in the tracker, no-code exams on the assigned device, job descriptions

Owner brief of 16 Dec 2026 (worked unattended). Contracts: `contracts.md`.
Findings: `findings.md`. Decisions taken without the owner are listed in the
final report and below.

## Parts
1. **Proving the device.** A single-use 60 s ticket for the employee's
   currently assigned, active device (no pending change, not revoked, tracker
   at or above `ASSESSMENT_OWN_DEVICE_MIN_AGENT_VERSION`). Redeemed only in the
   tracker's own exam window; the session opens every ready exam without an HR
   code. `/exam` in a browser is unchanged.
2. **Assessments in the tracker.** Exams, requests, due questionnaires /
   survey / check-ins (open the portal players), released results, a badge.
   Availability windows on assignments. A locked exam window. The idle alert is
   held during an exam (measurement unchanged). Plain refusal messages.
3. **HR side.** Own device / HR code per session with the device name;
   assigned device on the Employees list and panel; company switch (default
   ON); logs and audit.
4. **My Profile** in the portal and the tracker from one endpoint; About me
   and photo editable; "Request a correction"; HR and leader views (leader
   without the job description and documents).
5. **Job descriptions.** Versioned, Draft → Sent → Approved / Changes
   requested; import screen and CLI; HR list, editor, queue, reminders,
   notifications, timeline; approved PDF for hand signing; combined PDF;
   signed on paper; job title update switch; CSV export.

## Decisions made without the owner
- "Approved device" = `devices.status == active` and not revoked (there is no
  approval state); "pending a change" = an unresolved sign-in attempt by
  another employee on that computer.
- Exam device (owner's rule of 16 Dec, replacing "most recently seen"): the
  device HR or a general admin marked "Exam device"; else the only active
  device; else none ("several devices, none chosen", HR code path only).
  Revoke and reassign clear the mark; registering never sets or moves it.
- The ticket is bound to a per-window key that only the tracker's main
  process knows and adds as a request header in its own isolated window; an
  own-device session keeps requiring it, so a copied session token is useless
  in a browser.
- More than one screen (27 Dec): while the tracker's exam window is open every
  other screen is covered with a blank window that cannot take focus, also a
  screen plugged in later. The exam is not refused, nothing is counted as an
  exit and nothing is reported to HR. It covers this window only: an exam taken
  in a browser with HR's code cannot cover other screens.
- Questionnaires, the staff survey and check-ins open the existing portal
  players (via the existing handoff) instead of being rebuilt in the tracker,
  so the screenshot-pause rules apply unchanged.
- The tracker gets i18n only for the new screens (English/Arabic toggle).
- Scanned signed copies are not uploaded: there is no safe HR document store;
  "Signed on paper" with a date is built.
- Effective date in the handbook is free text; it is kept as text and parsed
  to a date when it is unambiguous.
