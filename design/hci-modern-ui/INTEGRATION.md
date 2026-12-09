# Integration map for the approved visual direction

This is an implementation map, not a claim that the new interface is integrated. The Lovable prototype has fictional data and no API writes. Existing routes and capabilities must remain reachable when the product navigation is simplified.

## Manual assignment / shared profile owner revision

The owner added Individual and Department assignment modes, a separate pilot marker, canonical employee creation and one shared photo. See [ADMIN-WORKFLOW.md](ADMIN-WORKFLOW.md). Employee delivery is explicitly deferred.

- Existing production identity already has `Employee.avatar_url` (`backend/app/models/employee.py`); standard HR serialization exposes it in `api/v1/admin_utils.py`. Employee self-profile update uses `/employee-auth/me`, validates through `validate_avatar`, and stores the same field. These are inspected code paths, not a claim that HCI currently supports an authorized admin photo upload.
- Port HCI image reads to the canonical scoped HR field; do not add an HCI photo column or send browser blob URLs to the server. Any admin photo write needs actual HR rights, validated image handling and the existing canonical update contract. The preview's memory-only image selector does not implement persistent storage or server-side authorization.
- The inspected self-profile schema bounds avatar text at 2,000,000 characters, and its existing validator currently checks the data-URL prefix. The preview's decoded-image checks/2MB file limit are not an assertion that the current server has the same binary-image validation or transport budget. Review/align those boundaries before real photo persistence rather than posting a preview blob URL or oversized base64 value.
- New employee creation belongs to the canonical HR service and must not grant HCI/assessor access, enroll a device, create a portal password or allocate an assessment by default. Preview Add employee is one shared in-memory record, not an actual account.
- Pilot participation is an assessment-cohort concept, separate from Employee employment status, attendance, payroll and professional seniority.
- Individual customization is assignment purpose/instructions and dates against a chosen reviewed version. Editing instrument questions still creates a separate draft/version; source formulas, IDs and old attempts remain stable.
- Department assignment captures the confirmed eligible employee IDs at creation. Later memberships do not silently extend it. Reuse scoped current memberships, reviewed technical eligibility, atomic allocation and duplicate/idempotency guarantees.
- Whole-department selection must cover the complete authorized membership, not just the current directory page. Use a bounded scoped preview/aggregate and explicit recipient snapshot; revalidate membership/eligibility at confirmation and show exclusions/changes. The small local prototype roster is not evidence that real paginated selection is complete.
- Tracker state must be read for the same employee/date/device scope. Missing evidence is unknown, not inactive/zero work. The UI may show enrollment readiness but cannot assert a real device is recording/synced without actual device evidence.
- The synthetic admin preview now starts unassigned. Optional loading of illustrative results is a deliberate demo action and must never translate into deleting or seeding production records.

## Product navigation

| New user-facing area | Existing implementation to reuse | Boundary |
| --- | --- | --- |
| Overview | Scoped reports and allocation summaries | New operational metrics may need a bounded server aggregate; do not download every employee/attempt to manufacture totals. Employee and assignment denominators remain distinct. |
| Assessments: library/modules | `ContentLibrary`, `ModulesPage`, `ContentVersionDetail`, `VersionPage` | Keep original question IDs/source metadata, scientific review state, immutable used versions and restricted assessor separation. |
| Assessments: question/category draft | `DraftEditor`, `ValidationPanel`, `queries/data.ts` | Edit an authorized draft version, validate and handle revision conflict; preserve unsaved input. |
| Assessments: audience/assignment | `EligibilitySetup`, `WorkflowsPage`, `CalendarPage`, delivery/governance adapters | Show these as contextual tabs/drawers in the exam workflow. Reuse reviewed eligibility and real atomic allocations; no job-title guessing. |
| Employees: directory/profile | `EmployeeDirectory`, `EmployeeHciProfile`, `EmployeeDevelopment` | Canonical HR identity, Team memberships and professional metadata are read-only here. Leave HR editing in the canonical HR surface. |
| Employee: results | `useHistory`, `useResult`, `useHumanResponses`, existing result capabilities | Completion, scores and source-defined survey dimensions remain separate. Human-response views must be separately authorized. |
| Settings | Existing catalogs, defaults and access surfaces | Preserve capability checks; reducing navigation never grants access or deletes a tool. HR departments are a projection of Teams. |
| HR preview/shared components | Existing admin tokens, HR profile and tracker presentation | Share styling/components after acceptance. Preserve attendance arithmetic, recording, device ownership, privacy and sync semantics. |

## Required implementation checks

1. Use feature query/action adapters, cancellation, scoped query keys and bounded lazy requests; no API imports directly in feature views.
2. Reflect supported route/filter/tab state in URLs. Retain old deep links or redirect deliberately, preserving accessible entry points and permissions.
3. Preserve actual source states and pending/error distinctions. A failed query is not a zero count, a disabled assessment is not ready, and a template draft is not an activated campaign.
4. Scope new design tokens to HCI/shared shell before any HR rollout; avoid changing every site's controls through unscoped element selectors.
5. Preview/source question requests exclude assessor payloads. The owner chose identity-linked confidential participation with continuing screenshots, not anonymity.
6. Verify the actual integrated app with appropriate architecture/type checks and focused browser/API journeys. Prototype checks do not establish production authorization, live data correctness or scientific validity.
7. New attendance or desktop functionality requires its own requested scope and sensitive-behavior warning/testing; this visual design does not alter it.

## Builder identity

- Lovable workspace: Kent's Lovable.
- Project: `987c5d2a-6387-41be-b4a1-3631d5c26e33`.
- Editor: https://lovable.dev/projects/987c5d2a-6387-41be-b4a1-3631d5c26e33 .
- Preview supplied by builder (readiness verified separately): https://id-preview--987c5d2a-6387-41be-b4a1-3631d5c26e33.lovable.app .
- Original request: `umsg_01m9djtx18f3bs53kww97yk6kc`.
- No production GitHub connection, database or deployment requested.
