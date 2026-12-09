# Khaliduo design system — proposal 1.0

**Direction:** Calm clarity, shared purpose. **Date:** 8 December 2026.
**Target:** the existing React + TypeScript + Tailwind + shadcn/ui application.
**Status:** design proposal; no application integration or operational assessment claim.

The inspectable screens, component sheet and `tokens.css` form one specification.
Prototype records are fictional. The English product shell is shared across HR
Manager and Human Capital Intelligence. An individual questionnaire can have
Arabic content without translating or reversing the shell.

## 1. Visual rationale

Keep the familiar dark violet navigation and existing shield logo. Use rose for
small brand accents and keyboard focus, leaving ordinary actions violet. The two
workspaces share card anatomy, avatars, status labels, controls and spacing.

An administrator's first task is to find the next action: confirm a profile,
review content or check a due activity. The overview therefore prioritizes these
actions over charts or speculative intelligence scores. Readiness measures setup
completion only. Employee assignments lead with purpose, deadline and next step.

Inter, 16px body text, strong secondary text and 44px controls are intended to
make repeated use comfortable. A stable navigation order, concise paragraphs,
explicit feedback and secondary details behind disclosure reduce reorientation
and competing demands on attention. These are design intentions, not a claim of
clinical benefit or validated usability for a specific age group.

## 2. Brand and imagery

- Preserve `assets/khaliduo-logo.png` unchanged, aspect ratio 1:1, `object-fit: contain`.
- Display its complete image box at 44px in navigation, 72px on the style board;
  provide at least 8px clear space. Do not crop, recolor, trace or add marks.
- Pair the logo with “Khaliduo” and “Kent Business College” as selectable text.
  Use empty image alt when that same link already contains the product name.
- Initials are a fallback for employee avatars, 40px circles; identity remains text.
  No real employee images are used. Avatar hue conveys no ability or status.
- Use restrained 20px line icons with approximately 1.7px strokes; map to the
  installed Lucide equivalents during integration. Hide decorative icons from AT.

## 3. Color

The palette follows the current violet/rose identity. Every value is an explicit
proposal. `tokens.css` is authoritative; do not introduce screen-local colors.

| Semantic token | HEX | Usage |
| --- | --- | --- |
| `--primary` | `#30264F` | Primary actions, selected tabs, readiness progress |
| `--primary-foreground` | `#FFFFFF` | Content on primary |
| `--primary-hover` | `#211B3A` | Hover on primary buttons |
| `--brand-accent`, `--ring` | `#BA0053` | Small brand accents; 3px focus outline |
| `--accent` | `#FBEAF1` | Rose subtle surface; proposed status |
| `--accent-foreground` | `#A50049` | Text/icons on rose subtle surface |
| `--background` | `#F5F3F8` | Page canvas |
| `--card`, `--popover` | `#FFFFFF` | Cards, inputs, dialogs, dropdowns |
| `--foreground`, `--card-foreground`, `--popover-foreground` | `#242033` | Essential text |
| `--secondary` | `#EEEAF5` | Quiet callouts, selected options, icon tiles |
| `--secondary-foreground` | `#30264F` | Text on secondary |
| `--muted` | `#F0EEF4` | Table headers, progress tracks, neutral badges |
| `--muted-foreground` | `#625C70` | Helper text, metadata, secondary copy |
| `--border` | `#DFDBE7` | Nonessential separators and card boundaries |
| `--input` | `#8A8299` | Required visible control boundaries |
| `--success` | `#176346` | Saved/active/completed text and icons |
| `--success-subtle` | `#EAF5EF` | Success surface |
| `--warning` | `#805300` | Needs setup, approaching deadline, attention |
| `--warning-subtle` | `#FFF4D8` | Attention surface |
| `--destructive` | `#B42335` | Validation failure; destructive action |
| `--destructive-subtle` | `#FDEEF0` | Error surface |
| `--info` | `#245E99` | Instructions and neutral process information |
| `--info-subtle` | `#EDF3FC` | Information surface |
| Status `*-foreground` | `#FFFFFF` | Content on the corresponding solid status color |
| `--sidebar` | `#211B48` | Shared workspace navigation |
| `--sidebar-foreground` | `#E6E1F1` | Sidebar content |
| `--sidebar-muted` | `#BDB4D3` | Secondary sidebar text |
| `--sidebar-accent` | `#3E355E` | Hover/selected navigation surface |
| `--sidebar-accent-foreground`, `--sidebar-ring` | `#FFFFFF` | Selected nav text, active marker and sidebar focus |
| `--disabled` | `#EAE7EE` | Unavailable controls |
| `--disabled-foreground` | `#686170` | Disabled control text |
| `--overlay` | `#17112680` | Modal backdrop only |

Success, warning, error and information always include a label or icon. A quiet
divider is not the only evidence that an input exists: use `--input` for controls.
Do not apply opacity to essential text. Preserve the foreground/background pair
when placing a badge inside a dark shell. Light theme is fully specified here;
dark theme is a separate, unapproved extension.

## 4. Typography

English UI: `Inter, "Segoe UI", Roboto, Arial, sans-serif`, self-hosted variable
font with `font-display: swap`. Inter already exists in the workspace styling;
the current app also uses Roboto, so adopting one family is a proposed migration.
Arabic questionnaire text: `Tajawal, Tahoma, Arial, sans-serif`. Keep Arabic line
height at least 1.65 and use approved item wording without altering test stimuli.

All sizes below are specified at a 16px root and implemented in rem where reusable.

| Role | Size / line height | Weight | Notes |
| --- | --- | --- | --- |
| Workspace display | 40 / 46px | 650 | 32 / 36.8px on mobile; maximum two short lines |
| Page H1 | 32 / 38.4px | 650 | 28 / 33.6px on mobile |
| Profile identity H1 | 28 / 33.6px | 650 | 24 / 28.8px on mobile |
| Section H2 | 24 / 31.2px | 650 | Remains 24px on mobile |
| Card H3 | 18 / 25.2px | 650 | One concise heading |
| Body and table cells | 16 / 24px | 400 | Main information; no dense-mode reduction |
| Form label | 16 / 24px | 600 | Label above input; never placeholder only |
| Button | 16 / 22.4px | 600 | Verb + object where useful |
| Navigation | 16 / 24px | 500–600 | Active label 600 |
| Table header | 14 / 21px | 600 | Strong secondary color |
| Helper, badge, breadcrumb | 14 / 21px | 400–500 | Never use for primary record values |
| Summary number | 32 / 38.4px | 650 | Tabular numerals |

Heading letter spacing: H1 −0.035em, H2 −0.025em; normal body spacing.
Use sentence case. Keep reading text within 45rem / 720px where practical.
Avoid all-caps paragraphs. Small uppercase eyebrows are optional orientation,
never the only label. Prefer explicit dates such as “18 Dec 2026” over “12/18”.

## 5. Layout and geometry

Base spacing: 4, 8, 12, 16, 20, 24, 32, 40, 48px (`--space-1` through
`--space-12` in `tokens.css`). Use 8px between label and control, 8px between icon
and text, 12px between related controls, 24px between fields/cards and 24–32px
between sections. Card header to body: 20px.

| Element | Desktop | Tablet | Mobile |
| --- | --- | --- | --- |
| Breakpoint | ≥1024px | 768–1023px | 320–767px |
| Navigation | 240px sidebar | Menu disclosure | Menu disclosure |
| Page padding | 28px top, 32px sides, 40px bottom; 24px sides at 1024–1150px | 24px | 24px top, 16px sides, 32px bottom |
| Max page width | 1280px inside shell | Available width | Available width |
| Workspace entry | 1120px outer max, two cards | Two cards | One card per row |
| Main/detail grid | 1.6fr / 1fr above 1150px | Stacked | Stacked |
| Summary cards | Three equal columns | Three when labels fit | One per row |
| Form | Two equal columns, align at top | Two columns | One column |
| Card padding | 24px (workspace cards 28px) | 24px | 20px (workspace cards 24px) |
| Control height | Minimum 44px | Minimum 44px | Minimum 44px; full-width primary actions |
| Library | Table | Table | Labeled record rows, all actions retained |

The prototype uses container queries, so its 390px review canvas and actual
viewport resizing produce the same product layout. The review toolbar has its
own viewport rules. At <1024px, navigation expands as a normal-flow disclosure,
with an explicit Open/Close navigation button; it is not a modal drawer.

Radius: controls 8px, cards 12px, dialogs 16px, badges/avatars fully rounded.
Border: 1px normally; input error 2px. Shadows are static and restrained:
cards `0 2px 8px #211B4806`, popovers `0 8px 28px #211B4824`, dialogs
`0 20px 64px #211B4833`. Do not add elevated shadows to every nested section.

Dropdowns are positioned outside normal flow with trigger-matched width. They
must not change a grid row's height, neighboring control size or form alignment.
Use a portaled, collision-aware popup when integrating with shadcn/Radix.

## 6. Motion

| Transition | Duration | Behavior |
| --- | --- | --- |
| Button/option hover | 120ms | Color/border only |
| Workspace card hover | 180ms | Border/shadow only; no bounce or scale |
| Proposed popover/dialog entrance | 180–200ms maximum | Optional opacity only; static in this prototype |
| Status update | Immediate | Text change and one polite announcement |
| Loading | Static | Reserved space, text and static skeleton; no shimmer |

Easing: `cubic-bezier(0.2, 0, 0, 1)`. No continuous animation, autoplay, animated
counters, celebratory confetti or entrance animation on every page element.
`prefers-reduced-motion: reduce` sets durations to zero and removes transitions.

## 7. Product behavior and language

**HR job title and assessment specialization are separate.** Preserve the HR
record. A confirmed department/job family determines eligible tracks by stable
ID/configuration, never by display-name matching. Changing the family clears
the prior specialization and asks for confirmation. No department means no
specialization options and an explicit “Confirm a department first” next step.

The fictional Quality Coordinator belongs to Academic Quality. Their sample
choices are Academic quality and Programme review, not software QA. Engineering
demonstrates Backend, Frontend, Cloud & DevOps and Software QA only after its
family is confirmed. These illustrative lists are not the final eligibility
taxonomy. No title, seniority or assessment result automatically fills a field.

**Assignment** means an assessment/activity allocated to an employee or group.
Always show title, purpose, due date/time/timezone, status and next action.
Do not place anonymous campaign participation in named assignment histories.
Do not expose well-being or assessor-only results through ordinary HR privileges.

| Metadata | Plain English meaning |
| --- | --- |
| Content type | What kind of activity this is |
| Audience | Who this version is intended for; allocation still requires eligibility |
| Content version | The fixed edition used for this activity |
| Source version | The source edition reviewers checked |
| Development level | A manually confirmed level used to choose relevant content |
| Estimated time | How much time to set aside; distinct from an enforced time limit |
| Draft | Still being prepared; not ready for allocation |
| Under review | Waiting for required source/content checks |
| Approved | Review accepted; publication is a separate step |
| Published | Available for permitted library use; not proof of scientific validity |
| Retired | Unavailable for new allocation; prior assigned versions stay fixed |
| No versions yet | An instrument record exists, but no content version exists |

The entry is an **untimed reflection design**, not a template for every scientific
or technical exam. Actual questionnaires retain approved scales, item ordering,
language, stimuli, timing and accommodations. No generated scoring or scientific
validity statements are present. See [COMPONENTS.md](COMPONENTS.md) for feedback,
unsaved changes and save confirmation behavior.

## 8. Developer integration handoff

Use semantic `tokens.css` variables. The current app already maps `--background`,
`--primary`, `--card`, `--ring`, etc. to Tailwind v4 in `src/styles.css`; merge
approved values into that existing mapping during a separately authorized
implementation. Add mappings only for new semantic roles, for example:

```css
/* Proposed integration snippet, not installed in the application. */
@theme inline {
  --color-success-subtle: var(--success-subtle);
  --color-warning-subtle: var(--warning-subtle);
  --color-info-subtle: var(--info-subtle);
  --color-brand-accent: var(--brand-accent);
}
```

Use the existing admin/shared shadcn wrappers rather than creating competing
buttons, dialogs or tables. Apply `min-h-11`, token colors and semantic variants.
Use Radix Select for short fixed choices and Popover + Command for searchable
choices. Reconcile existing `--success-foreground` semantics when migrating:
this proposal pairs white with a solid success color and green text with its
separately named subtle surface. Never put white on a pale status background.

Keep views in the appropriate feature components, use query/action adapters and
existing TanStack Query contracts, and preserve bounded requests, cancellation,
identity/date keys and permission boundaries. Design review navigation is not
an authorization contract. Load details on demand; no employee roster or content
bank is needed by the workspace selector. This package imports nothing into the
application and supplies no backend/schema changes.

## 9. Assumptions and decisions still needed

1. Confirm logo/brand ownership, exact institutional wording and a single UI
   font; this package preserves the project's asset but has no formal brand guide.
2. Confirm department/job-family ownership, multiple memberships and approved
   eligibility/configuration IDs. Sample tracks are illustrative.
3. Confirm capability names and admin allocation versus participant routing.
   No impersonation ability is implied by the review persona switch.
4. Confirm who may see each response/result, retention, consent and the exact
   employee-facing explanation before collection. Example disclosure is proposed.
5. Confirm approved scientific/technical sources, translations, licenses,
   review/publication workflow and accommodations. No source was imported here.
6. Confirm due-date display policy. HCI examples explicitly use Europe/London,
   following intake planning; user-local display may be added with a named zone.
   This does not alter HR or Cairo timekeeping behavior.
7. Confirm autosave/resume/offline, submission, timing and conflict contracts per
   assessment type before turning the proposed employee flow into a product.
8. Validate usability with employees and managers, including older users and
   users with attention difficulties. Complete the remaining accessibility checks
   in [ACCESSIBILITY.md](ACCESSIBILITY.md) before any compliance claim.
