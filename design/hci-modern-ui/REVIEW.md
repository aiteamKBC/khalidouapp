# Design preview review

Verdict: **READY_FOR_REVIEW — scoped design prototype**. Human design acceptance is outstanding. This verdict does not approve a production release.

## Source and target

- Product baseline: 0aab401ba1b1358cb738a89e5f07c23f0d7e9b8a. Application/backend/desktop source is unchanged by this task.
- Lovable project: 987c5d2a-6387-41be-b4a1-3631d5c26e33. Final builder source: ab654812b980210473b6d717a65fa32d33a501c7.
- prototype/src preserves 46 text files in the selected client import graph: fictional data, asset references, routes, custom components and referenced UI primitives.
- The explicit local client harness omits the builder's server-owned document shell, reuses existing dependencies, and starts no backend or database.
- Tested source/harness fingerprint: c767d1378f4aed77eb087d872a3f1cf8bfb16e948b0395779bd1a0761723a08f. The final upstream component was compared with the local fix. Serializer-added terminal blank lines were removed before the final complete browser run.

## Requirements and independently executed evidence

| Requirement | Evidence |
| --- | --- |
| Original identity and English shell | Desktop/mobile screenshots; canonical shield copied unchanged, SHA-256 78fe070121255d0c64996fdacf2fa808f4d5ed393405614cfc699a74ca6da4ff |
| Three primary areas | Actual Overview, Assessments, Employees navigation and linked detail views |
| Useful scoped dashboard | AI Team shows 8 completed of 13; Completed and Employees drill-downs preserve department plus assessment |
| Editable assessment content | Empty question validation, category title and question edits save a version-2 draft |
| Assignment workflow | Eligible employee, dates and review; confirmation changes the same in-memory dashboard from 32 to 33 assignments |
| Employee progress and results | After draft edits, the original result remains 86%; surveys retain No pass/fail semantics |
| Shared HR presentation | HR snapshot and switch to the illustrative HR/tracker view |
| Keyboard and feedback | Assignment drawer and mobile menu Escape restore focus; success feedback observed |
| Themes and responsive layout | Dark employee results reviewed; five core routes at 1440/1280/390/320px have no page overflow |
| Legible mobile assignments | Five stacked cards, all five actions fully visible and at least 44px high; actual result and preview actions exercised |
| Text enlargement | Three desktop routes at 200% text; employee cards at 200% text at 390/320px |
| No real data/live writes | Mock store/source traced; no JavaScript page errors or mutating HTTP requests in tested journeys |

[verification.json](verification.json) records 13 grouped checks and 25 layout cases. [verify.mjs](verify.mjs) is the actual browser script. This does not mean every code path or device was tested.

## Findings fixed

1. **Lost filter context:** initial dashboard metrics linked to broader lists. Query scope, visible destination filters and per-assessment counts now agree; combined department/assessment drill-downs were exercised.
2. **Unusable mobile table:** screenshot review found names broken into short fragments and clipped actions despite no page overflow. Small screens now use cards with the same data/actions as the desktop table.
3. **320px at 200% text:** the From HR profile pill widened the page to 360px. A scoped max-width/wrapping fix keeps it at 320px. Tabs retain intentional internal scrolling.

Earlier harness attempts used the wrong query key or control role, or expected a changing theme-toggle label. They were corrected against the rendered UI; the final complete run passed. Their tool outputs were not counted as passes.

## Build and limits

- Final client build passed. Its single JavaScript entry is about 599KB minified / 180KB gzip and raises Vite's >500KB chunk advisory. Real integration must preserve the product's lazy routes, bounded requests, scoped caches and cancellation.
- Upstream builder-reported rule/build/browser checks are separate from the independently executed evidence. Its Linux checks and full SSR build were not rerun here.
- The shield is present locally. The nine generated fictional portraits require Lovable asset access; the local export exercises the intended initials fallback. No real employee photo is substituted.
- Unauthenticated remote preview access redirects to Lovable login. That login page was not counted as app verification. The exported client UI and the builder's actual screenshot were inspected.
- All records, questions, scores, thresholds and tracker values are illustrative. No real employee data, source answer keys or credentials were uploaded.
- Scientific validity, production persistence/authorization, live device sync and payroll are outside this design review. No desktop build, production publication or GitHub/main synchronization was performed.
- Preview edits reset on reload. Production data integration and human design acceptance remain separate work.

## Reusable observation

No page overflow does not establish readable names or visible actions inside a table. Screenshot review and task execution caught that issue. The existing Kit Review UI/UX lens already covers it, so no project-specific rule was added to the general skill.
