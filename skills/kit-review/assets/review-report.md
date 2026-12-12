# Kit review: <scope>

Verdict: ARTIFACT_REVIEW_ONLY | CHANGES_NEEDED | INCOMPLETE | READY_FOR_REVIEW | READY_FOR_REQUESTED_RELEASE

Target: review / requested release. Source: <commit + scoped working/index identity, or explicit file/version identity>.
Project context: <relevant platform, existing checks and applicable project rules>.
Artifact checked: <prototype / integrated build / staged build / deployed service, as relevant>.
Depth and reason: <light / standard / focused deep; actual consequence>.

<Lead with the practical outcome. Keep a small review small; omit unused sections.>

## Requirements and evidence

| Requirement / contract | Implementation or gap | Evidence and status |
| --- | --- | --- |
| <criterion> | <path/behavior> | <executed test, labelled code trace, NOT RUN or N/A with reason> |

## Findings

For each confirmed finding: severity, location, trigger, expected/actual behavior,
impact and evidence. Keep uncertain leads and optional improvements separate.
No padding is required when no actionable finding survives verification.
For UI/UX findings, include the affected task/state and the supporting requirement,
design rule or accessibility criterion. Identify the device/viewport/input actually
checked; keep aesthetic preferences and untested usability hypotheses separate.

## Verification

| Check | Command / method | Actual outcome | Source / environment / limits |
| --- | --- | --- | --- |
| <check> | <reproducible, redacted> | PASS / FAIL / SKIPPED / NOT RUN / N/A | <bounded evidence> |

## Remaining work

<Critical unknowns, external blockers and exact next action. Identify reused
evidence and why it still applies. For a release target, state mandatory gates,
rollout/recovery evidence and any post-deploy checks actually performed.>

<For changed UI, distinguish functional checks from any design acceptance required
by the task. A new or rejected design is not approved by the earlier test results.>
