# Component and interaction specification

All values refer to [tokens.css](tokens.css). Inspect the Style board and Component
sheet through [index.html](index.html); their visuals share these tokens with the
product screens. Use the existing shadcn/admin wrappers when implementing. The
standalone prototype uses native elements to demonstrate the intended behavior.

## Shared anatomy

Controls have a minimum 44px height, 8px radius, 16px text and explicit labels.
Primary action: violet fill/white text. Secondary: white fill, `--input` boundary
and essential text. Ghost: text with a quiet hover surface. Destructive: red with
white text only for a destructive operation, not an ordinary cancellation.

Cards have a 1px quiet boundary, 12px radius, 24px desktop padding and 20px mobile
padding. Put title and description together; reserve one aligned area for status
or a primary action. Prefer a divider or spacing over a second nested card.

## Component inventory

| Component | Anatomy and exact behavior | Narrow screen behavior |
| --- | --- | --- |
| Button | Minimum 44px high; 16px horizontal/10px vertical padding; icon 20px, gap 8px; one leading or trailing icon. Native button for actions, anchor for navigation. Icon-only target 44×44px with accessible name. | Primary page/form actions can fill the width; allow label wrapping rather than clipping. |
| Workspace card | One anchor for the whole card, no nested interactive controls. 28px padding, 56px icon tile, workspace name, purpose, compact feature tags, status and bottom CTA separated by a divider. Hover changes border/shadow, never position. | 24px padding; one card per row; no fixed height. Both cards remain visible and readable. |
| Employee identity/card | 40px initials/photo, name, HR title, explicit status. Profile header uses 72px avatar (56px mobile), code and HR facts. No status encoded by avatar color. | Wrap facts to one column; keep the full name and code. |
| Team card | Team name, department, active status, owner identity, overlapping 36px avatars with 3px surface outline and textual member count. Use the full text to identify members. | One card per row. Keep owner and count visible; no hover-only actions. |
| Navigation | 240px sidebar at ≥1024px, 48px rows, icon + label, stable ordering. Selected state uses a contrasting fill, white text and 3px left marker with `aria-current=page`. Workspace switch leads back to entry. | Menu disclosure at <1024px, explicit expanded state, normal document flow and no focus trap. On route change collapse it and focus the new H1. |
| Tabs | 48px target, 16px label (14px on mobile); 3px underline and stronger text for selection. Route changes use links; local panels use tablist/tab/tabpanel and one roving tab stop. | Wrap into rows without truncation. Selection, keyboard order and labels remain visible. |
| Breadcrumb | 14px text, 8px gaps, decorative 14px chevrons, linked ancestors with 44px target height; current location is text. Use `nav aria-label=Breadcrumb`. | Wrap at separator boundaries; do not hide the parent navigation entirely. |
| Table | Header 14px/600, cells 16px, 12px/16px header padding, 16px cell padding. Explicit caption and scoped headers. Row action names include the record title. Do not make an entire row a competing click target. | Library rows become labeled vertical records, retaining version, status, updated date and action. Preserve table semantics or render an equivalent semantic list; verify with AT. |
| Search | Visible label, search icon, `type=search`, input 44px high; input text 16px. Search icon is decorative. Filtering announces count after the result updates. | Full-width search, then full-width filters; no screen-wide overflow. |
| Filters | Visible individual labels and explicit All option. Show Clear filters. Reset page index when scope/filter changes. Production requests bounded and cancellable; approximately 250ms search debounce. Prototype filters six local fictional records immediately. | Stack; keep current choices readable. |
| Pagination | “Showing X–Y of Z” when totals are known; Previous/Next buttons, current page. Minimum 44px actions. Disable unavailable directions. Preserve filters. Never label a failed partial collection as complete. | Wrap status above controls. The prototype has one page and truthfully disables both directions. |
| Input/textarea | Label above, 8px gap, 1px `--input` border, 8px radius; helper is 14px strong secondary text; required stated in text. Textarea grows vertically and remains user-resizable. | 16px editable text, full available width, no clipped label or placeholder-only label. |
| Fixed select | Native select for short choices in prototype; use existing Radix Select wrapper during integration. Empty choice describes what to do. Selected IDs, not labels, are submitted. | Full width, native or collision-aware popup. |
| Searchable select | Trigger 44px, label, current value + chevron. Popover matches trigger width, 8px internal padding, 232px max list height, 44px options; search is labeled. Popup is out of layout flow. | Fit available width. Flip popup above if necessary; list scrolls independently. No neighboring input grows when it opens. |
| Dialog | Maximum 520px wide, viewport−32px maximum, 24px padding, 16px radius; explicit H2 title, body, least destructive action first. Native `showModal` in prototype; existing Radix Dialog/AlertDialog in React. | Retain 16px outer margin and internal vertical scroll. Wrap buttons without hiding Cancel/Keep editing. |
| Badge | 14px text, 4px vertical/10px horizontal padding, 6px icon gap, pill shape; status word required. 14px icon optional. Badge is noninteractive. | Allow wrapping or multiple rows; never shrink text to fit. |
| Inline notice | Icon + short title + actionable explanation, 16px vertical/20px horizontal padding; 8px radius. Information near the affected task. Error uses `role=alert` only when it occurs dynamically. | 16px padding; actions below the text. |
| Toast | Polite live status, bottom right, 24px inset, max 420px width, 16px/20px padding, 8px radius; success remains visible for 6 seconds in prototype. Persistent inline confirmation is retained for important saves. | Width limited to viewport−48px. Never put the only essential recovery action in a timed toast. |
| Notification | Short event title, assignment name, explicit date/time/zone, View assignment action. No answers, sensitive results or private scoring details. | Readable dialog/notification item with a 44px action. No blocking interruption for routine updates. |
| Progress | Native progress semantics; 8px track and explicit “3 of 4” label. Violet fill. Only setup completion, not a performance score. | Full width; same label and meaning. |

## State matrix

| State | Presentation | Behavior / announcement |
| --- | --- | --- |
| Default | Surface, essential label, appropriate boundary | Available by keyboard and pointer. |
| Hover | Primary deepens; secondary/ghost gets subtle fill | No movement or disclosure of essential actions. |
| Keyboard focus | 3px rose outline, 3px offset; white outline on sidebar | Never remove interactive focus. Do not obscure it with a header/footer. Programmatic noninteractive H1 focus has no ornamental ring. |
| Selected | Text + underline/marker/check and contrasting surface | Set `aria-selected`, `aria-current` or `aria-pressed` according to the control pattern. |
| Disabled | Explicit disabled attribute, quiet fill/text; no pointer action | Explain the prerequisite nearby. Do not use disabled styling to stand in for authorization. |
| Loading action | “Saving…” or “Retrying…”, stable action width, `aria-busy` | Prevent duplicate submissions; keep context and selections. No endless spinner. |
| Initial read loading | Static skeleton + “Loading employee profiles…” | Reserve content space. No zero-valued summary before success. |
| True empty | “No assignments yet” plus explanation/next step | Only after a successful read with zero records. |
| Filtered empty | “No matching content” + Clear filters | Keep search/filters available. |
| Read failure | “Could not load assignments” + Try again | Keep independent of empty state; do not show invented zero counts. Retry announces success/failure. |
| Validation error | Inline error near label/field; 2px error border; summary for multiple fields | Retain input, set `aria-invalid`, associate error text, focus first invalid field. Error text explains the fix. |
| Save failure | “Not saved. Your changes are still here.” + Try saving again | Retain dirty state and original selection. No success toast. |
| Permission denied | “You do not have access” + allowed return path | Do not reveal protected names/records. In a scoped API, not-found may be required instead of confirming existence. |
| Conflict | “This profile changed elsewhere” + explicit Load latest | Preserve the local draft until the user chooses. Explain overwrite risk; never silently replace current fields. |
| Unsaved changes | Persistent “You have unsaved changes” and leave guard | See save contract below. |
| Save success | Check + “Assessment setup saved”, persistent inline confirmation, optional toast | Announce only after acknowledged persistence in production. Clear dirty state then. |
| Incomplete setup | “Confirm a department first” or a field-specific next step | No misleading generic unavailable message; show the action needed. |

Loading, error and empty are separate typed states. After a same-record refresh
failure, previously acknowledged data may be retained only if clearly labeled
as out of date with retry. On employee/account/date scope changes, clear the
old record from the current view; never present another scope's data as current.

The component sheet displays default, hover, focus, selected, disabled, loading,
empty, validation, permission, save failure and save success. Retry, notification
and leave guard are interactive. A real network save failure/conflict is specified
here but not simulated by the profile form; no backend is connected.

## Save and unsaved-change contract

1. Start with acknowledged values and a revision. Editing sets a dirty flag and
   a persistent “You have unsaved changes” message.
2. Save validates required fields, retains values and focuses the first invalid
   control. Eligibility is checked on the server as well as in the presentation.
3. While saving, show Saving… and prevent duplicate edits/submissions. Preserve
   the exact draft being submitted. Do not navigate away and treat it as saved.
4. Only a successful acknowledgement clears dirty state and shows “Assessment
   setup saved.” Announce it politely; do not move keyboard focus unexpectedly.
5. A failed request retains the draft with retry. A stale revision shows a
   conflict with explicit reload; do not claim a success or overwrite another edit.
6. Leaving dirty content offers **Keep editing** (initial focus) and **Discard
   changes**. Escape means keep editing. Discard restores last acknowledged
   values. Browser close/reload uses the platform's unsaved-changes prompt.
7. If a save's outcome is uncertain, report that uncertainty and reconcile by the
   original identity/revision before retrying. Late responses from another employee
   or screen may not update this record.

The local prototype imitates saving for 650ms and holds selections only in memory.
It clearly labels that feedback “in this preview.” Production confirmation must
come from the existing feature action adapter; do not copy the delay as a save.

## Keyboard specifications

- Ordinary controls: natural Tab/Shift+Tab order; Enter activates a button/link,
  Space activates buttons/checks; no positive tabindex.
- Fixed selects: retain the platform/Radix keyboard behavior and accessible label.
- Searchable select: Enter/Space or ArrowDown opens; focus the labeled search;
  ArrowUp/Down moves the active option; Enter selects; Escape closes and returns
  to trigger; Tab closes and continues. Search uses `role=combobox`,
  `aria-controls`, `aria-activedescendant`; options use listbox/option semantics.
  Announce no matching options without inserting focusable blank rows.
- Local tabs: Left/Right, Home/End change the active tab and roving tab stop.
  Route tabs remain links and use ordinary navigation behavior.
- Modal: initial focus on Keep editing/Cancel for destructive decisions; trap
  Tab/Shift+Tab; Escape dismisses; restore opener focus on close. Page behind is
  inert. Use AlertDialog for a critical destructive decision when integrating.
- Navigation disclosure: Enter/Space toggles `aria-expanded`; its content stays
  in the document order. It is not a modal and must not trap focus.
- On navigation, announce the new page title and focus the H1 without scrolling
  an unrelated control into view. On filter updates, keep input focus and announce
  the result count rather than re-focusing the list.

Follow the [W3C combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/),
[tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) and
[modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) patterns;
verify the actual component implementation with assistive technology.

## Assignment and assessment entry behavior

- Not started → View instructions; In progress → Resume activity; Completed →
  View submission or permitted result. Do not imply a result is available just
  because an activity was submitted.
- Show purpose, duration estimate, exact due date/time/zone, language, assigned
  version, intended response visibility and support before the primary Start action.
- Estimate and enforced time limit are distinct. The example is untimed; timed
  exams require server deadlines and approved adjustment/pause behavior.
- Review before submit and confirm irreversible submission. Errors preserve
  responses and explain retry. “Saved” requires server acknowledgement.
- Keep question navigation and progress stable, one task at a time, with essential
  actions visible without hover. Use approved content and scales as supplied.
- The optional sample prompt demonstrates interaction only: no correct answer,
  rubric, score, real submission or scientific claim. Resuming the fictional
  service activity retains its title, due date and version even though that
  version is retired from new library use.
- Arabic content receives `lang=ar` and appropriate `dir=rtl` locally. Shell
  navigation remains English/LTR. Do not mirror diagrams or scientific stimuli.
- Assessor keys, explanations and restricted rubrics never enter participant
  markup, client bundles, hidden DOM or response payloads. Hiding a panel is not
  access control. Well-being/anonymous flows require separately approved designs.
