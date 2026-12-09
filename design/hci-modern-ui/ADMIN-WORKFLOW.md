# Owner revision: manual administration and a shared employee profile

Extend the existing Khaliduo People Studio design prototype, preserving the current visual system and working routes. This is the next admin-design increment; employee delivery, notifications and production integration come later. Keep the English shell and the existing preview/sample-data disclosure. Do not publish, connect a database, use production APIs, upload real employee content, or change the real tracker.

## 1. Explicit assignment modes

Give the Assign drawer two clear modes: **Individual** and **Department**.

- Individual: select exactly one employee and an assessment; set start/due dates and optional assignment-specific instructions. This is the employee's custom assignment, not an edit to the global questionnaire or scientific scoring. Preserve the assigned version.
- Department: choose one department and show its complete eligible current employee roster, recipient count, and any excluded employees with reasons (former/outside audience/missing technical metadata/already assigned). The final review states exactly who will receive it before confirmation. Apply the assessment's existing audience, specialization/stack/level constraints. No silent cross-department recipients.
- Capture the selected current recipient IDs when the admin confirms. A later employee joining that department receives nothing automatically. Preserve duplicate prevention and version immutability.
- Keep a clear review area and manual Create preview assignment action. Creating/editing a survey, adding an employee, or changing a department/photo must never generate an assignment by itself.

The current preloaded example assignments confuse the owner. Start the default admin preview with the fictional HR roster and assessment library, but **zero assignments**. Give useful empty states with an Assign assessment action. If existing demonstration results are needed, put an explicit optional **Load example results** action in Settings; never load them on startup or for a new employee. Reset returns to the clean unassigned state. These are changes to synthetic preview defaults only; do not delete real/historical product records.

## 2. One employee identity for HR and Human Capital

Both workspaces must read the exact same employee object/ID. Add a shared **Add employee** form, reachable from Employees and HR Manager, with name, job title, department and date of joining. Validate required fields, dates and useful length limits. Create one local preview employee and open its profile. Do not infer specialization, stack or seniority from title. New people have no assessments and no tracker evidence by default.

Support a separate **Pilot participant / Under evaluation** flag for the admin's test cohort. A new preview employee defaults to this flag, and the admin can change it on the shared profile. It must not change employment status, pay, HR seniority or attendance and must not automatically assign an assessment. Do not create login accounts or enroll devices.

## 3. Shared photo upload

Put an accessible **Change photo** action beside the employee avatar. Show the same photo immediately in the HCI directory/profile, HR directory and the selected employee's HR tracker summary. Use one shared photo control/state, never a second HCI photo field or a separate identity. Allow removing the photo to initials.

This is a **local preview only**: chosen files remain in browser memory; no uploads, network requests, data exports, logging of bytes, or persistent localStorage/base64 storage. Accept JPEG/PNG/WebP only, up to 2MB, and validate actual image decoding before accepting. Reject SVG, wrong types, oversized and malformed images with inline recoverable feedback; keep the previous photo on failure. If using object URLs, own them at provider/store lifetime so route navigation does not break photos; revoke replaced/removed/reset/unmounted URLs. Keep user images out of source commits. Do not generate new portraits or spend image credits.

## 4. Connected HR/tracker summary

Keep Assessments / Results / HR snapshot together in each employee profile. Show a concise tracker-readiness/observation summary, backed by that employee's existing sample tracker object. Link to HR Manager with the same selected employee ID. Let HR Manager select an employee rather than always showing the first person's fixed summary.

A new employee with no tracker evidence must show **Not verified / No tracker data in this preview**, with no fabricated work time, active status, live sync claim or last-seen timestamp. Existing sample observations must remain explicitly labelled as sample values. Tracker readiness is informational and independent of assessment eligibility, payroll and employment status. Employee access/distribution is a later phase.

## 5. Brand treatment requested by the owner

Improve logo presentation without inventing a new mark. Add a restrained oversized background watermark from the original horse-and-shield logo asset, in the overview/identity area with very low opacity, no pointer interaction, and no loss of text/control contrast. Use the existing original asset; no new raster generation. Preserve its proportions. Make light/dark treatments intentional and static under reduced motion. Keep the primary logo clean and legible.

## Review this increment

Use the existing dataset and shared components. Check: default zero assignments; adding an employee and uploading/changing/removing a photo creates no assignment; individual custom instructions apply only to that assignment; department confirmation assigns exactly the current eligible roster, excluding duplicates/foreign audience/former staff; later additions stay unassigned; one shared profile/photo across both workspaces; new employee tracker data remains unknown; invalid image selection retains previous photo; object URLs survive navigation and are cleaned up; existing sample results/version preservation are available only after explicit example loading.

Exercise desktop, 390/320px, 200% text, keyboard focus and actual narrow-layout actions. Reuse the existing stacked mobile assessment cards. Inspect screenshots, not only document overflow. Run affected rule/build checks and concise browser workflows; report exact source and limits. No production publication, employee portal delivery, notifications or device enrollment in this increment.
