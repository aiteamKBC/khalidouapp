# Khaliduo design proposal

One recommended direction for Kent Business College: **Calm clarity, shared purpose**.

This is an independent design deliverable dated 8 December 2026. Application code,
configuration, employee data and assessment sources were not changed or connected.
Every person, team, count, email, content record and assignment in this package is
fictional. No scientific scoring model is supplied.

## Open and inspect

Open [index.html](index.html) in a modern browser. No build, login, server or network
connection is required. Keep its sibling files and `assets` directory together.
Use the screen selector to move between designs; **Mobile preview** constrains the
product canvas to 390px. Resizing the browser also exercises the responsive layouts.
The review toolbar is outside the proposed product UI.

The prototype is the editable design source: inspect elements and edit
`tokens.css`, `prototype.css` and `prototype.js`. It is not a React implementation
or a Figma file. Its local, in-memory interactions reset when the document reloads.

## Deliverables

| File | Purpose |
| --- | --- |
| [index.html](index.html) | Inspectable prototype and review controls |
| [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md) | Color, type, layout, motion, rationale and product decisions |
| [COMPONENTS.md](COMPONENTS.md) | Component anatomy, states, keyboard and responsive specifications |
| [ACCESSIBILITY.md](ACCESSIBILITY.md) | Measured contrast pairs, checked behavior and remaining checks |
| [tokens.css](tokens.css) | Semantic CSS variables compatible with the current Tailwind/shadcn naming |
| [prototype.css](prototype.css) | Reference composition and responsive rules |
| [prototype.js](prototype.js) | Editable fictional screens and local demonstrations |
| [verification.json](verification.json) | Machine-readable, scoped check results |
| [previews](previews) | Desktop and mobile PNG views generated from the prototype |
| [verify.mjs](verify.mjs) | Reproducible design-only browser and contrast checks |

## Screen coverage

| Selector | Design | Availability represented |
| --- | --- | --- |
| 01 | Two-workspace entry | Existing workspace model, proposed unified presentation |
| 02 | HCI overview | Proposed workflow dashboard; fictional readiness/activity counts |
| 03 | Employee profile + assessment setup | Existing profile concept; proposed conditional eligibility presentation |
| 04 | Content library + metadata details | Existing versioned library concept; proposed unified presentation |
| 05 | Employee assignments | Proposed participant experience |
| 06 | Assessment entry + one unscored sample | Proposed participant experience; no assessment execution |
| 07 | Visual style board | Palette, typography, sample components and rationale |
| 08 | Reusable component sheet | Default, hover, focus, disabled, loading, empty, error, retry and feedback |
| 09 | Teams continuity | Proposed HR reference retaining recognizable Teams patterns |

Mobile PNGs cover entry, profile, assignments and assessment entry at 390px.
All nine screens reflow at 320px. The profile demonstrates a non-engineering
employee so that “Quality” is not automatically treated as software QA.

## Useful review paths

1. Workspaces → Human Capital → Review profiles → choose a level → search for
   a specialization → save. Navigate away before saving to inspect the guard.
2. Change the confirmed department to Engineering, then back to Academic Quality.
   Specialization is cleared and eligible choices change without moving neighboring
   fields. Clear the department to see the next-step guidance.
3. Library → search or filter → view metadata. Search for a nonexistent title to
   inspect a true no-match state.
4. My assignments → View instructions → acknowledge → Start sample → Finish
   preview. Resume activity retains that activity's title, due date and version.
5. Component sheet → Try again, unsaved-change dialog, save feedback and notification.

Prototype navigation switches fictional review personas to expose the requested
employee screens. It does not define a production permission model or authorize
admins to act as employees. Production admin allocation and employee participation
must retain separate routes and capabilities.

## Reproduce verification

From the repository root, with its existing `e2e/node_modules` installed:

```powershell
node --check design/khaliduo-system/prototype.js
node design/khaliduo-system/verify.mjs
```

The script uses Playwright directly on this static document. It does not load the
project's E2E configuration, seed data, start services or read environment files.
It regenerates PNGs and `verification.json`. The accessibility record describes
the limits of those checks; this package makes no WCAG compliance claim.

## Reference provenance

Read-only references: active app `src/styles.css`, workspace/HCI presentation,
Teams route and shared typography; existing profile and content specifications.
No supplied Teams screenshots were available, so continuity is grounded in source
patterns rather than a claimed screenshot comparison.

The existing `public/admin/khaliduo-logo.png` was copied byte for byte. Its colors
and the current purple/rose UI guided the proposal; exact proposed colors are
design choices, not a claim of an approved corporate brand specification.
Inter and Tajawal files were copied from the app's bundled fonts with their
licenses. Final brand and typeface sign-off remains open.
