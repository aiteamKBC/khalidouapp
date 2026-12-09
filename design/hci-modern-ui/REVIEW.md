# Admin workflow and shared employee profile review

Verdict: **READY_FOR_REVIEW — published Lovable prototype**. The public admin/photo workflow was exercised. The requested VPS path failed its global configuration gate and was rolled back, so it is not ready/published there. See [PUBLICATION.md](PUBLICATION.md) for both targets. Human design acceptance and product integration remain outstanding.

## Source and target

- Review base: local design commit `17f0842`; all relevant changed and new preview files were included. Product baseline remains `0aab401ba1b1358cb738a89e5f07c23f0d7e9b8a`.
- Final Lovable source: `dd72d902cd305b72951f5245f4adac07a1534886`, project `987c5d2a-6387-41be-b4a1-3631d5c26e33`. The selected client graph preserves 54 source files.
- Hosted source/harness fingerprint: `71ba7f4574fe95986ac031e284494f661c68063c365fe33652de6a2989b393b5`. Admin verification matched before and after execution; the regression run has the same fingerprint. This supersedes the root-only preview fingerprint recorded in commit `2f7922e`.
- Artifact: unpublished builder prototype plus the explicit client harness. The hosted-layout build was exercised at `http://127.0.0.1:5193/hci-preview/#/`. It uses fragment navigation and prefixed public asset URLs within the preview directory. The pinned builder source is unchanged.
- Review depth: standard interaction/data-flow review, with focused checks of asynchronous image ownership and cancellation. Application, backend, database, desktop agent, instructions and deployment configuration were not changed.

## Requirements and independent evidence

| Contract | Executed observation |
| --- | --- |
| Manual administration | Clean startup has zero assignments. Empty submission and reversed dates produce feedback. Only confirmation allocates. |
| Individual customization | One named employee receives one version-bound assignment with its own instructions/dates; questionnaire content and scoring stay unchanged. |
| Whole department | People Operations produces exactly Leila and Marcus. Repeat allocation shows both as already assigned. Foreign technical audiences are excluded; the AI review shows four recipients and the former employee excluded with a reason. |
| Later joiners | An employee added after the department allocation receives no assessment automatically. |
| Shared profile | Add employee opens the one new ID, with Active employment and a separate Pilot cohort flag. Changing Pilot preserves employment and creates no assignment. |
| Shared photo | A public logo fixture selected as a photo appears in the HCI directory/profile and selected HR summary through client navigation. Remove returns to initials. |
| Invalid files | SVG, spoofed PNG, truncated PNG and a file above 2MB are rejected; the previous valid image remains. |
| Asynchronous photo lifecycle | Delayed decoding cannot restore an image after Reset or Remove; owned object URLs are revoked. Reset works after a photo-only or Pilot-only change. |
| Same employee tracker scope | The new person's HR link retains `employee=n01`; the summary stays Not verified, with no borrowed work time or invented observation. |
| Optional results | Examples load only on explicit request. One manual pair plus 31 examples preserves the manual instructions and avoids a duplicate. |
| Existing assessment behavior | Scoped AI overview remains 8/13. Combined filters survive drill-downs. Empty-question validation and category/question editing create a new draft; the original result remains 86%, and surveys have no pass/fail. |
| Identity and language | Original shield/horse, faint decorative watermark and English shell inspected. Canonical logo hash remains `78fe070121255d0c64996fdacf2fa808f4d5ed393405614cfc699a74ca6da4ff`. |
| Mobile and keyboard | Existing mobile result/preview actions and focus return work. New dialog headings keep whole words without close-button overlap; an individual assignment was actually created at 320px with 200% text. |
| Privacy boundary | No page errors or mutating HTTP requests in the inspected journeys; no employee/photo records in browser storage. The theme preference is the only allowed localStorage entry. |

## Verification

[verification.json](verification.json) contains the source-bound observations.

| Check | Result and scope |
| --- | --- |
| `node design/hci-modern-ui/verify-admin.mjs` | PASS: 13 grouped admin/photo checks on the final source. |
| `node design/hci-modern-ui/verify.mjs` | PASS: 13 grouped regression checks and 25 layout cases; illustrative examples are now explicitly loaded. Existing result/scope assertions were retained. |
| `node design/hci-modern-ui/verify-layouts.mjs` | PASS: 12 new-dialog cases at 1440/390/320px, normal/200% text, plus an actual 320px/200% assignment. |
| Strict client TypeScript check | PASS: `node frontend/admin-dashboard/node_modules/typescript/bin/tsc --project design/hci-modern-ui/prototype/tsconfig.preview.json`. Includes routes, helpers and harness; excludes Vitest files. |
| Client build | PASS: `node frontend/admin-dashboard/node_modules/vite/bin/vite.js build --config design/hci-modern-ui/prototype/vite.config.mjs --base /hci-preview/`. Single entry 633.26KB minified / 188.74KB gzip; Vite's >500KB advisory remains. Browser scripts used `HCI_PREVIEW_URL=http://127.0.0.1:5193/hci-preview/#/`. |
| Publication recovery | PASS on Linux: 3 temporary-filesystem tests cover archive checksum rejection, configuration-test failure and bad HTTP artifact bytes after reload. Previous configuration, permissions and preview symlink are restored. |
| Whitespace and product scope | `git diff --check` passed. No changed paths under backend, frontend, .github or root AGENTS.md. |

Desktop/mobile screenshots, the watermark and dialog views were inspected. These are 26 grouped browser checks and 37 layout cases, not a claim of exhaustive coverage or WCAG certification. Text enlargement uses root font resizing, not real browser zoom.

## Findings corrected

1. **Late photo restoration:** holding decode, resetting, then releasing it restored the old image onto an existing employee. A provider-owned lifecycle now checks the global generation and employee request token after asynchronous boundaries; reset/removal invalidate old work. The same deterministic trigger passes after the fix.
2. **Reset incorrectly disabled:** the clean-state predicate ignored photo/Pilot changes. Reset is now available for those changes and returns to the unassigned sample state.
3. **Narrow dialog heading:** Assign assessment split a word at 320px/200% text. Phone headers now reserve a separate row for Close; both dialogs were checked.
4. **Empty-state overflow:** the unassigned overview's filters and Assign button widened the page at 320px/200%. Shared filter/action wrapping now preserves the text size and all control words; related directory filter padding was adjusted.

Earlier harness failures from a paragraph treated as a heading, mobile navigation and a closing dialog were corrected against the observed controls. They were not counted as application passes. The final complete runs passed.

## Limits and later integration

- Everything here is fictional and held in tab memory. No real employee was created, photo uploaded, questionnaire allocated, notification sent or device enrolled. Reload resets the preview.
- Employee delivery, authorization, server persistence, canonical HR photo writes, real roster pagination and atomic/idempotent allocation still require the product integration mapped in [INTEGRATION.md](INTEGRATION.md). Do not port sample validation bounds as new HR policy.
- HR time/timeline values are explicitly illustrative. Valid selected employee IDs are covered; an unrecognized HR query currently falls back to the default sample employee. The production adapter must treat a missing or forbidden requested identity as unavailable rather than copying that preview fallback.
- The nine generated fictional portraits need Lovable asset access. The local export uses initials when they are unavailable; the original brand image is present locally.
- Upstream reported 21/21 rule tests and additional Linux browser checks. Those reports are separate from the independent checks above. Local Vitest, the builder's full SSR build, native screen-reader use, real browser zoom and every dark-state combination were not rerun.
- At extreme 320px/200% text, upstream reported residual mid-word wrapping in long page titles, Settings theme labels and some table links. The scoped task controls and tested actions work; complete typography/accessibility polish is not claimed.
- A future production port must preserve lazy routes, bounded/cancelled queries, identity-scoped caches, confidential response/assessor access, approved source instruments and immutable attempts. The requested publication serves only the static preview. Its actual observed result is recorded separately in PUBLICATION.md; no GitHub/main push or desktop installer is included.

The reusable review lesson is to test the clean empty state separately from optional examples, and to exercise cancellation across navigation/reset. The existing general Kit Review lenses already require these states; no project-specific policy was added to the reusable skill.
