# Kit Review: HCI foundation

Target: scoped functional review of the batch diff from `a8d2988949825b4b0580a7ac24c2f9d5435afcb0` on `feat/hci-foundation-profiles-bank`. Final release identity is the repository quality report's exact source fingerprint. Kit Review 0.3.2, sequential review; no independent-agent or penetration-test claim.

**READY_FOR_REVIEW. Release remains pending the final all-suite gate, CI and observed deployment.**

| Requirement | Behavior and evidence |
| --- | --- |
| Explicit capabilities | Synthetic HTTP owner/HR/custom/team/foreign-company cases cover defaults, grant dependencies, protected owners, unknown keys, revocation and stale revisions. HCI content/assessor access is not inherited from broad HR roles. |
| Scope and bounded reads | Existing team scope is reused; company-write operations check scope separately. Access options batch policies/overrides; departments use stable bounded pages. Query-budget assertions and actual browser network observations cover overview lazy loading. |
| Schema compatibility | The guarded PostgreSQL harness upgrades, downgrades HCI tables and re-upgrades around an existing synthetic HR identity, checking that identity's unchanged fields. No real DB is used for this experiment. |
| Host UI | Original logo/English chrome, actual authenticated routes, error/retry, keyboard, narrow/wide widths and doubled text were exercised. Access and department mutations use real APIs. |

Resolved findings: the library count needed an explicit join origin; grant labels needed wrapping; the original workspace CTA/title needed narrow-view reflow; source form controls now have explicit stable label associations. An import removed during cleanup was restored and caught by the scoped tests/static check. Retained failures remain in private diagnostic logs; none were relabelled as passes.

Scoped evidence: 79 PostgreSQL tests including existing time contracts and three concurrent row-lock cases; browser cases in `e2e/web/hci.spec.ts` and `workspaces.spec.ts`; architecture checks and TypeScript checks. The final gate reruns these on the final source and is authoritative over earlier scoped outputs.

Limits: no instant permission broadcast is claimed; current server authority is always enforced. No real-user/assistive-technology study, universal accessibility/security certification or production capacity claim. Release-native clock checks run on the existing disposable CI VM, not this working machine. No desktop installer is part of this batch.
