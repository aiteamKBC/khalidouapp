# Application integration — 9 December 2026

The original proposal remains here as the design reference. Its prototype, fictional
records and verification results describe that standalone artifact. Product UI uses
the existing employee identities, source versions, query/action adapters and server
permissions. The prototype JavaScript is not imported by the application.

## Adopted in this increment

| Proposal | Application integration |
| --- | --- |
| Light semantic palette and bundled type | `features/admin-workspaces/design-tokens.css`; semantic values scoped with `--kds-`, local compatibility aliases; self-hosted existing Inter/Tajawal files |
| Two-workspace entry | Existing logo, purpose-led cards, compact feature tags, quiet hover/focus feedback and shared-identity note |
| HCI shell | 240px violet desktop sidebar, permission-filtered links; keyboard mobile disclosure in normal flow; focus moves when the destination heading mounts |
| Profile | HR identity card/initials, plain “Assessment setup”, department before specialization, explicit eligibility guidance, unsaved status and reset to acknowledged values |
| Searchable department picker | Existing Radix portaled popover with labeled paged search, collision handling, Escape/outside dismissal and restored trigger focus; neighboring form geometry stays fixed |
| Library and other admin pages | Shared scoped typography, surfaces, controls, statuses and layout. Existing semantic record lists preserve bounded loading and their metadata/actions on mobile |
| Employee assessments | Purpose/status/due time with explicit timezone, instructions before participation, visible confidentiality/screenshot disclosure, clear primary actions and question-position progress |
| Content language | English navigation; approved Arabic questions alone receive local Arabic language/direction/font. Stimuli are not mirrored |

The short fixed specialization/seniority choices retain accessible native selects.
The department selector is a paged dialog with naturally ordered search/buttons,
not a claim of a local combobox or a fabricated complete department list.
Workspace purpose text remains 18px for the existing enlarged-text acceptance
contract; ordinary body/control text follows the 16px design baseline.

Existing dark-theme/employee-skin behavior is preserved as a compatibility extension;
the supplied palette itself specifies light mode. No new dark brand approval is
claimed. HR Manager's existing Teams implementation and native desktop tracker are
outside this presentation increment.

## Product rules take precedence over illustrative screens

No illustrative people, departments, specialization taxonomy, readiness numbers,
scores or activity counts are copied into the product. The overview retains useful
permission-aware actions without adding eager roster/content/report requests.
No HR title, score or team name infers specialization or seniority.

The owner selected continuing tracking/screenshots with confidential identity-linked
answers. That later decision supersedes the proposal's anonymous-flow assumption;
source provenance and the explicit adaptation/consent/result boundaries remain intact.
No source questions, scoring methods, timing rules, backend endpoints, production
settings or installed desktop behavior change here.

## Verification scope

Use the repository architecture/type checks and existing dashboard unit checks.
Run the production-bundle browser contracts in `hci-delivery.spec.ts`, `hci.spec.ts`
and `workspaces.spec.ts`. Added journeys exercise mobile disclosure/destination
focus and portaled picker geometry/Escape/reset; existing save/retry/permission,
language/logo, reduced-motion and doubled-text assertions are preserved.

Inspect actual product screenshots and responsive layouts, independently from the
prototype's 45-layout report. Final measured execution evidence is retained in the
private `.local-dev/hci-completion` handoff, bound to its reviewed source. The earlier
1,793-case all/quick report belongs to commit `6237c3c`; it does not authorize a later
UI revision. No screen-reader, clinical/ADHD usability or WCAG conformance claim is made.

User visual acceptance, source/expanded-bank/addendum review and actual institutional
care arrangements remain prerequisites to a real employee pilot.
