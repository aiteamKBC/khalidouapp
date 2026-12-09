# Modern Human Capital interaction design

Status: **READY_FOR_REVIEW — design prototype only.** Generated in Lovable, saved locally, and checked in an actual browser. Not integrated or deployed to the product.

The owner requested three primary areas: assessment administration, employees with individual assessment dashboards, and an overall dashboard. The previous HCI navigation exposed implementation concepts and repeated destinations as cards; that is the usability problem this proposal addresses.

The original HR/tracker's plum/lilac/rose identity and original shield remain the brand reference. New styling must use one token/component system shared by the eventual HCI and HR surfaces. HR data stays canonical; source instruments, attempt versions, scoring and confidential access retain their existing contracts.

## Design decisions before generation

- One primary navigation rail, three HCI destinations, and contextual detail tabs.
- Branded progress panel as the memorable visual element; quieter useful data rows elsewhere.
- 16px body text, readable metadata, touch targets, explicit status labels and reduced motion.
- Fictional preview dataset only, explicitly labelled; no employee data or source answer keys uploaded to a builder.
- Used assessments remain immutable; admin edits create a draft version.
- Completion, exam success and survey dimensions are distinct concepts.

Self-critique: a grid of identical rounded cards would repeat the rejected information architecture. Replace it with a completion panel, actionable list and filterable data table. A giant brand hero would displace the employee's work; keep branding in the shell and progress panel. A visual prototype is not proof that backend functionality or scientific content is ready.

## Sources inspected on 9 December 2026

- [Anthropic frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design): deliberate subject-specific visual direction, useful copy, restrained motion and screenshot critique.
- [Vercel web-design-guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines): semantic controls, focus, labels, responsive layout and reduced-motion verification. Review uses the installed bundled reference snapshot.
- [GOV.UK task list](https://design-system.service.gov.uk/components/task-list/): explicit completion states and simplifying a flow before adding more steps.
- Original Khaliduo HR/tracker styles in `frontend/admin-dashboard/src/components/admin/admin.css` and `components/tracker-ui`.
- Authorized read-only Readdy preview of the original tracker, version 15260688: https://readdy.cc/preview/daf9820f-f19f-4eeb-98d5-07878050b82c/15260688 .

The two reviewed upstream design skills were installed in the owner's local Codex skills folder. No scripts from them need to run in the application.

Final builder source: `ab654812b980210473b6d717a65fa32d33a501c7`. Scoped verification passed 13 checks across 25 viewport/text-size cases. See the report for the exact scope, asset fallback and build limits; this is not human design acceptance or production release approval.

## Open the design

- [Lovable editor and preview](https://lovable.dev/projects/987c5d2a-6387-41be-b4a1-3631d5c26e33) — use the existing authorized Lovable account. The project is unpublished.
- Local running preview: http://127.0.0.1:5192 . To start it again on Windows, run `./design/hci-modern-ui/preview.ps1` from this checkout. It reuses the existing admin-dashboard dependencies and starts no backend or database.
- `prototype/` preserves the selected builder source and a small client-rendering harness. The builder's original TanStack Start source remains under `prototype/src`; the local harness omits its server-owned HTML shell.

The original logo is copied unchanged from the product. The nine fictional portraits are hosted behind Lovable's asset access; the portable local preview demonstrates the intended initials fallback when they are unavailable. No real employee image is substituted. The Lovable editor's preview shows its generated portraits.

Try Overview → department filter → completion metric; Assessments → Questions → Edit draft; Assign → eligible employee → dates → review/create; Employees → profile → Results / HR snapshot; workspace switch → HR Manager. Toggle the moon icon to compare themes. Preview records clear on reload; this is not persistence against the live application.

See [BUILDER-PROMPT.md](BUILDER-PROMPT.md) for the exact request, [INTEGRATION.md](INTEGRATION.md) for the product integration map, and [REVIEW.md](REVIEW.md) for source-bound observations and limits.
