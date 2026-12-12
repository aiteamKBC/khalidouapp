# UI, UX and accessibility lens

Load for changes to visible interfaces or user journeys. A backend-only change
does not require a visual audit unless it changes a user-facing contract. For an
implemented frontend, combine with [frontend](frontend.md) and reuse the same
journey, screenshots and checks; do not run a duplicate review.

## Establish the basis

Identify the intended user, task, platform, supported devices/input/languages,
acceptance criteria and existing design system or approved design. Review the
changed journey and its immediate affected states, not every screen. Missing
business rules stay explicit; do not invent a new workflow or brand style.

Compare the rendered identity and copy with the approved assets and language
scope. Distinguish interface chrome, document/content language and user-entered
data; the language of the conversation does not authorize a bilingual interface
or translation of stored data. Verify asset identity/proportions rather than
accepting a generator's substitute mark. A prototype handoff needs the actual
assets and host integration checked, not just their names in a prompt.

Use the project's design system for visual consistency, [Nielsen's heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)
for interaction reasoning, and applicable [WCAG 2.2 criteria](https://www.w3.org/WAI/WCAG22/quickref/)
for web accessibility. These are complementary references, not an automatic
certification. Check native platform guidance when relevant; web CSS measurements
do not automatically establish native app compliance. Consult linked references
only when needed to resolve a finding, not through routine research on every kit.

## Review the affected journey

- Verify a clear entry point and primary action, understandable labels, useful
  grouping and navigation. Assess extra steps against the user's task; there is
  no universal maximum click count.
- Exercise the main task and relevant loading, empty, success, validation,
  failure and retry states. Check that feedback explains what happened and what
  to do next; pending work must not look completed.
- Check accidental submission/deletion prevention, cancellation/back, recovery
  and unsaved input where relevant. A failed operation should not silently lose
  the user's work. Confirm the actual behavior rather than inferring it from copy.
- Check the supported narrow/wide layout, long/localized text and zoom for clipped
  content, overlaps, hidden actions and unusable scrolling. Cover RTL only where
  supported; preserve intentional direction for numbers, code and other content.

## Inspect visual and accessible behavior

- Review hierarchy, typography, spacing, alignment, component states and imagery
  against the approved design and content priorities. Separate an observed task
  problem or design-system mismatch from a personal aesthetic preference.
- Check whether essential information is visible at rest and actions are clear
  without exploratory hovering. Review animation, interruptions and information
  density against the intended task and audience; verify reduced-motion behavior
  when motion is affected. Use the project's typography and target-size needs,
  not an assumed universal age, diagnosis, font size or click-count formula.
- For the affected web controls, check keyboard operation, logical focus order,
  visible/unobscured focus, accessible names/labels, understandable field errors
  and status feedback. Include screen-reader behavior when relevant and available;
  a source label alone does not prove the interaction works.
- Verify relevant text/control contrast, non-color cues, text resizing/reflow and
  pointer target size/spacing. Record the criterion and its applicable exceptions
  before claiming a failure; do not turn one numeric guideline into a universal rule.
- Use an existing accessibility scanner or visual baseline when available and
  useful. Confirm flagged issues and interpret intended design changes. Neither
  a clean automated scan nor a changed snapshot alone decides overall quality.

## Evidence and prioritization

Record the route/screen, task/state, role where relevant, viewport/device/input,
expected behavior, observation and supporting screenshot/trace or labelled code
trace. Cite the project requirement, design rule or accessibility criterion that
supports each finding. Redact personal data and credentials in captured evidence.

Distinguish executed interaction, screenshot inspection, static reasoning and
user research. A screenshot supports only its visible state; it cannot prove
keyboard, responsive or recovery behavior. Static/mockup-only work remains an
artifact review. Missing critical runtime evidence means INCOMPLETE unless a
confirmed blocker already makes CHANGES_NEEDED the primary verdict.

Keep functional evidence and design acceptance separate. Passing code/tests do
not cancel a confirmed brand, language or workflow mismatch. If the user rejects
a required design condition, the old ready verdict cannot approve that revision;
retain the earlier test evidence with its actual scope. Require human acceptance
only where the task or project requires it, not as a new blanket approval gate.

Prioritize by task impact, observed frequency and persistence, following the
reasoning in [Nielsen's severity guidance](https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems/).
Keep unknown frequency unknown. Explain whether an issue blocks a task, risks
data loss, slows/confuses users, or is cosmetic, and suggest a scoped correction.
Do not invent a numerical UX score or allow cosmetic strengths to cancel a blocker.

An expert review identifies likely usability problems; claims about real user
understanding, task success or preference need appropriate user evidence. Suggest
a focused user test for unresolved critical questions without pretending it ran
or making user research mandatory for every small edit.
