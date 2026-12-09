# Khaliduo Human Capital — modern interaction design

Create a high-fidelity, working frontend design prototype called **Khaliduo Human Capital Studio**. The owner has rejected the existing HCI screens as dated, confusing, and too similar to old desktop forms. Solve the information hierarchy and the interaction flow as well as the visual finish. This is a design preview for an existing product, not a new production HR system.

## Boundaries

- Use React and TypeScript with reusable components and shared semantic CSS tokens. This will later be integrated into an existing React/Tailwind/shadcn app with a FastAPI backend.
- Use local fictional records only. Show a quiet, persistent “Design preview · Sample data” label. No real employees, HR information, screenshots, credentials, production API calls, database provisioning, authentication setup, GitHub linking, or deployment. Local demo changes must be clearly described as preview changes.
- Keep the whole application shell in English. Individual questionnaire content may support another language later.
- Preserve the original Khaliduo shield image unchanged: https://khaliduoapp.kentbusinesscollege.net/admin/khaliduo-logo.png . Use the complete image, object-fit contain, with explicit width/height and the adjacent text “Khaliduo” / “Kent Business College”. Do not draw a substitute logo or add three strokes. Download the public image into the project when possible.

## Design direction: contemporary people operations with Khaliduo identity

Use the original HR/tracker identity as the anchor: deep plum, lilac, restrained rose accents, and crisp readable surfaces. The original tracker reference is https://readdy.cc/preview/daf9820f-f19f-4eeb-98d5-07878050b82c/15260688 . It is a design reference, not a data source.

Core palette: plum #2E2355; rose #9D145E; soft lilac #ECE6F5; canvas #F5F3F8; white #FFFFFF; ink #1C1636. Success and warning have separate semantic tokens. Use a deep-plum navigation rail, a quiet light canvas, and a single distinctive plum progress panel. Give the light surfaces enough contrast and the brand room to breathe. Offer a polished dark theme using the same tokens, if feasible after the complete light-theme workflow works.

Typography: Manrope for the product UI, with a system sans fallback. Use a clear scale: 30–34px page titles, 20–24px section titles, 16px body and row labels, 14px secondary metadata. Use tabular numerals for metrics, normal sentence case, strong readable secondary text, 44px interactive targets, and comfortable row spacing. Set useful line lengths. Avoid tiny uppercase labels.

Structure: a 224px left rail with only Overview, Assessments, and Employees as primary HCI destinations. Workspace switch at the top; Settings in a secondary bottom position. The main area should fit a 1440x900 desktop naturally with no huge empty margins. On mobile use an accessible compact menu. Do not repeat navigation as a dashboard full of identical destination cards.

Use a modern data-product visual language: deliberate alignment, softly rounded 12–18px surfaces, small dimensional shadows, contextual toolbars, visible avatar photos with initials fallback, legible status pills, compact progress indicators and useful charts with text equivalents. Inputs should look like a polished web application, not large native selects, dashed buttons, or heavy black outlined forms. Use Lucide-style icons consistently. Avoid generic decorative gradients on every card, glass blur over data, excessive borders, noisy charts, and decorative photography banners.

Motion: short 140–200ms opacity/transform transitions responding to navigation, drawer opening and confirmed actions. Respect prefers-reduced-motion. Do not animate counters or run continuous decorative loops.

Before coding, briefly define the tokens and layout, critique the plan against this brief, and correct any generic template choices. Then implement the complete connected prototype.

## The product: three coherent areas

### 1. Overview — overall assessment dashboard

Open here. Provide a short operational title and one clear primary action, “Assign assessment”. Show four small useful summary values, derived from the same demo records: employees assigned, completed assignments, in progress, overdue. Differentiate employee counts from assignment counts.

Make the main feature a well-designed completion panel showing completed / assigned and a breakdown by department. Pair it with a focused “Needs attention” list. Below, show a concise recent assessment activity table with employee identity, assessment, department, status and date. Metrics and rows should navigate to the corresponding filtered assessments or employee detail.

Filters: department and assessment. Filter changes update the metrics, chart and rows consistently. Empty filters show a useful empty state, never invented zeros presented as real production evidence. Prefer a small, informative visualization to multiple decorative charts.

### 2. Assessments — admin's exam and survey workspace

This is where all exam and survey administration lives. Search and filter by module, type, status and audience. Provide a polished table/list with assessment name, module, type, audience, number assigned, completion and source/version status. Include visible actions Preview, Edit draft, and Assign.

Use the five official source module labels as navigation/filter metadata:
M1 Employee profiling; M2 Psychological development; M3 Career development; M4 Organisational health; M5 HR effectiveness.

Questions in this prototype must be clearly illustrative, not represented as Dr Amjad's approved content. Use only a few short neutral example questions. Display source metadata as a design example awaiting reviewed source, not a verified SharePoint connection. Do not invent scientific references, scoring formulas or approval history.

Assessment detail has three focused tabs: Overview, Questions, Audience. Overview shows purpose, duration, question count and version/source information. Questions supports sections/categories and editing a local draft: change question text, options and order; validate empty text. Audience shows departments and optionally specialization/stack/level, plus actual selected preview employees. The technical audience is AI Team (the software department); all other departments receive general assessments initially. Do not infer specialization from job title.

Editing a used assessment creates a new local draft version while existing attempt records keep their original version and score. Keep the currently used version visible. Preview opens the participant-facing exam without assessor keys. An assignment drawer selects an assessment, eligible employees/departments, start/due dates and an explicit review summary. Confirming updates only the demo records and shows “Preview assignment created”. Dates are assessment dates, not employment dates. Cross-link to the employee profile from the assignee list.

### 3. Employees — directory and individual dashboard

Directory: searchable employee rows/cards with photo, name, job title, department, completed / assigned progress, next due assessment and status. The entire identity link opens their profile; do not add a separate destination for every action.

Employee profile: a polished identity header with photo, name, job title, department and employment status, then compact employment dates. Label the date of joining explicitly; an active employee's missing end date is shown as “—”. Explain the HR source with one small “From HR profile” marker instead of a wall of explanatory copy. These fields are reused read-only from HR in the eventual product; the design preview uses fictional equivalents.

Below the header show their individual assessment dashboard: “3 of 5 completed” style progress, next due item, and three tabs: Assessments, Results, HR snapshot. Assessments lists every assigned exam/survey with status, assessment dates, score availability, and actions Preview / View result as appropriate. Results shows individual exam outcomes and separate released survey dimensions. HR snapshot shows a concise read-only tracker summary, employment dates, team and work schedule; keep work time separate from assessment results. Missing and pending values are explicit, never a fabricated zero.

Completion is not passing. Only objective exams with an explicitly illustrative configured threshold can show pass/fail in the preview. Surveys such as satisfaction or psychological development have separate dimensional results and “No pass/fail” semantics. Never create an overall employee worth score, an invented clinical interpretation, or a combined survey-plus-attendance score. Confidential response details and answer keys are separate restricted surfaces, not part of public question previews. Tracker screenshots continue according to the existing owner decision; participation is confidential and identity-linked, not anonymous.

## Shared HR/tracker design preview

The workspace switch also offers a compact, clearly labelled HR Manager preview using exactly the same logo, palette, type, buttons and avatar components. Show a clean people/work overview and an illustrative tracker summary with current session, work today, sync status with observation time, and a useful timeline. Keep all values static/demo and never claim a real device is connected, synced, recording or updated. This demonstrates a consistent modern family of interfaces; it must not change actual tracking behavior or time calculations.

## Interaction and verification

Build complete connected routes for overview, assessment list/detail, employee directory/detail, and the HR preview. Every visible primary action should do what it says within the demo; avoid dead buttons. Support keyboard interaction, visible focus, labelled controls, accessible dialogs with Escape/focus restoration, non-color-only statuses, semantic tables, input validation, and reduced motion. Consider loading, empty, validation and unavailable-result states.

Use a small deterministic local fictional dataset and derive all dashboard/progress numbers from it. Do not mix employee and attempt denominators or average unlike survey scales. No automatic assignment to real users.

Check desktop at 1440x900 and 1280px, mobile at 390px and 320px, text zoom at 200%, filter consistency, assessment preview, draft editing, assignment to an eligible employee, employee result navigation, workspace switching, keyboard focus, and no horizontal page overflow. Critique the final screenshots and fix visible layout issues. Provide a short list of what was built and any limits. This is a design prototype; do not describe it as a production deployment or verified scientific assessment.
