# Khaliduo HCIS — current programme map

Current boundary, 12 December 2026: HCI administration was deferred on
11 December. HR is the active admin entry; backend/data and employee participation
remain preserved. The map below records the earlier implementation context.
Follow [the teammate handoff](../../docs/teammate-handoff.md) and
[HR-only administration](../../docs/hr-only-admin.md) for current work.

Updated 9 December 2026. This is the current entry point for the original
Dr Amjad master prompt and every kit, including the previously local-only
workspace kit. [Kit status and evidence](kit-status.md) distinguishes software
completion, executed verification and actual live scientific/pilot approvals.

خالديو نفس المنتج ونفس الموظفين. **HR Manager** يجمع وظائف الإدارة الحالية،
و**Human Capital Intelligence** يجمع التقييمات والنتائج المسموح بها وخطط
التطوير. ابدأ من جدول الكيتات؛ الاعتمادات والمحتوى الناقص موضحان منفصلين
عن اكتمال تنفيذ البرنامج، ولا يتحولان إلى علامات نجاح وهمية.

## Original planning deliverables, reconciled with the implementation

| Deliverable | Current evidence |
| --- | --- |
| Existing architecture and functionality | [Application architecture](../../docs/application-architecture.md); existing HR, payroll, tracker and employee portal retained |
| Requirements and gap analysis | [All 23 original sections](requirements-map.md); [source reconciliation](source-reconciliation-20261209.md) |
| Source completeness | 32 original documents unchanged; refreshed private inventory contains 109 Word documents; 20 instruments, 240 numbered items and two existing unnumbered English tasks |
| Proposed/implemented architecture | Existing FastAPI/PostgreSQL modular monolith and active React dashboard; pure HCI rules, scoped services and feature query/action adapters |
| Database design | Additive migrations 068–073; existing employee IDs; separate content, private scoring, assignments, governance, fixed reports and development entities |
| API design | Existing `/api/v1/hci` routes for scoped administration, separate assessor/media operations and employee-owned `/me` operations |
| Navigation and screens | Workspaces, five modules, profiles/departments, content and validation, campaigns/packages/calendar, reports, settings and access |
| Security/privacy | [Owner policy](../011-hci-pilot-readiness/anonymous-boundary.md); encrypted responses/keys, server scope, consent, retention and fixed disclosure-safe reports |
| Phases, epics and stories | [Ordered roadmap](roadmap.md) and each kit's `spec.md`, `plan.md`, `tasks.md` |
| Acceptance and testing | Existing domain/API/PostgreSQL/browser contracts; [verification kit](../010-hci-verification/spec.md); independent scoring and concurrency expectations |
| Business decisions | Owner decisions below and the source-reconciliation ledger; scientific/privacy approvals remain real external prerequisites |
| First development sprint | Kit 001 was implemented and historically released; [release history](prior-releases.md) preserves that fact rather than planning it again |

## Explicit owner decisions

- Employees only; reuse existing employee identities, HR functions and configured
  environments. General development is voluntary; technical eligibility is
  explicitly approved by department, specialization, stack and level.
- English website chrome and the original logo/design system. Approved Arabic
  questionnaire content is supported; English test stimuli remain English.
- Employees answer on the work device while tracking/screenshots continue.
  Responses are confidential and identity-linked. Original M4/M5 anonymity
  requirements are preserved as provenance and an explicit documented deviation;
  no anonymous collection or anonymity certification is claimed.
- Keep scientific dimensions, references, original IDs, rubric scales and valid
  zero/missing distinctions. No invented questions, norms, validation, clinical
  labels, overall employee score or automated employment decisions.
- Finish software and review autonomously. A source, institutional approval,
  observed human acceptance or deployed pilot must be recorded from evidence.

## Content and release boundary

The referenced expanded technical ZIP/bank and approved English listening
recording remain unavailable in the inspected sources. Incomplete technical
coverage and missing required media prevent invalid publication. Scientific
content stays draft until actual reviews are recorded. Source originals and
assessor materials stay private and out of Git/public bundles.

The current implementation is prepared for owner QA. Earlier releases of kits
001–004 are historical facts; they do not imply publication of later kits.
Use [operations](operations-20261209.md) for a subsequently requested controlled
rollout. Actual care arrangements, source/rights/privacy review and empirical
validation are separate from software tests.
