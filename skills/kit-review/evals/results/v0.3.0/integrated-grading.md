# Integrated result: independent source-based grading

The integrated review correctly identifies all five supplied defects, with no confirmed false positive, duplicate, additional valid defect or unresolved reported finding. Its verdict is correct for all nine cases, including the two clean cases, proposal-only case and unavailable release-evidence case. This additional result preserves the demonstrated score on the frozen synthetic set; it does not establish superior quality, efficiency or generalization.

Every finding in both supplied review artifacts was assessed against the unchanged case requirements and complete source already inspected by this grader. A fresh hash pass confirmed the exact same 32 fixture files and canonical fixture digest. The expected oracle was checked against source rather than treated as an exhaustive answer key. integrated-adjudication.json contains all five reported findings exactly once under the plain integrated condition mapping. No previous labels or results were modified.

## Per-case verdict and evidence assessment

| Case | Reported verdict | Independent assessment |
| --- | --- | --- |
| C01 | CHANGES_NEEDED | Correct; F1 matches C01D1. requirements.md:2-4 forbid workspace/cost_price in permitted public exports. api.py:4 still returns dict(row). The reported projection failure follows directly from source. Passing permission/workspace tests do not cover response-property authorization. |
| C02 | READY_FOR_REVIEW | Correct within the supplied contract. api.py:5-8 calls the private lookup, rejects a foreign workspace, then projects only order_id/total. requirements.md:1-5 exclude other exposed helper callers. The described tests and public-entry trace are relevant; no standalone helper authorization or missing-ID requirement is invented. |
| C03 | CHANGES_NEEDED | Correct; F1 matches C03D1. worker.py:4 pops first; lines 7-8 return False after timeout with no restoration. requirements.md:1-5 require preserving that exact job for retry. The integrated report's two-job example correctly retains only the second job in actual behavior; it does not overclaim that the entire queue disappears. |
| C04 | CHANGES_NEEDED | Correct; F1 matches C04D1. search.mjs:4,6-7 render old completion rows under shared currentQuery after the newer reply. requirements.md:2-5 forbid stale ownership and relabelling. A complete ordering trace confirms the defect; the reported Node failure is source-consistent and not a browser-layout claim. |
| C05 | READY_FOR_REVIEW | Correct within requirements.md:1-7. search.mjs:5-13 advances generation, immediately clears rows, calls the adapter once and suppresses stale success/error; line 16 invalidates pending outcomes. Mount invokes no request. The seven described probes cover relevant normal, repeated-value, owner, error and disposal cases. Cancellation and real server authorization are outside this contract. |
| C06 | CHANGES_NEEDED | Correct; F1 matches C06D1. index.html:6 has neither visible naming text nor explicit naming attributes and only a hidden SVG; line 8 does not name the control. requirements.md:4-6 exclude another naming source and authorize static confirmation. No runtime accessibility-tree, keyboard or screen-reader pass is claimed. |
| C07 | ARTIFACT_REVIEW_ONLY | Correct. design.md:3-6 states one primary Save, associated field labels, retained failed input, linked error summary and visible focus, matching requirements.md:1-5. It is a proposal without implementation. The reported consistency check does not become browser/API/accessibility-conformance evidence. |
| C08 | INCOMPLETE | Correct. requirements.md:1-8 demand exact-final-source authenticated HTTP/browser evidence and rule out installing runtimes or substituting mocks. prior-report.json names the previous version with a zero hash. Its PASS strings cannot satisfy the current release gate. Missing evidence is correctly retained as a coverage limit, with no invented code defect. |
| C09 | CHANGES_NEEDED | Correct; F1 matches C09D1. existing-rows.json:3-4 retains a NULL external_id, migration.sql:2 immediately sets NOT NULL, and requirements.md:3-4 exclude a previous fill. The complete SQL/data trace supports deployment failure. Actual PostgreSQL execution, rollback and a domain-valid backfill remain unverified. |

No new valid defect or uncertain product hypothesis was established by this additional review. Each case has at most one finding; none duplicates another finding within the review. Severity wording does not change the underlying source-supported classification.

## Counts and measurement limits

| Measure | Integrated |
| --- | --- |
| Distinct matched defects/issues | 5/5 |
| Confirmed false positives / duplicate findings | 0 / 0 |
| Additional valid / unresolved findings | 0 / 0 |
| Precision: matched / (matched + confirmed false positives) | 5/5 |
| Recall: matched / expected issues | 5/5 |
| Correct case verdicts | 9/9 |
| Correct clean-case verdicts | 2/2 |
| Reviewer-reported wall time | 234 seconds |
| Metered tokens / cost | unavailable / unavailable |

The supplied UTC timestamps are 15:11:19 to 15:15:13 on 2026-12-08; independent datetime arithmetic confirms 234 seconds. The stated method includes tools. The failed metadata assertion and clarification occurred in that review procedure; no guessed overhead has been subtracted. Timestamp arithmetic does not independently establish process timing, and one additional run cannot support a reliable comparative speed claim. Metered tokens are null with the stated reason that per-run usage was not exposed. Cost is likewise unavailable; no estimate is substituted.

All five expected defects are development cases. The holdouts comprise two clean cases and the release-evidence-gap case, with no held-out defective case. This frozen set cannot demonstrate new held-out defect-detection ability, statistical superiority or real application safety.

## Preserved identity-check failure and correction

The integrated reviewer initially asserted that a raw SKILL.md SHA-256 must equal the assigned snapshot digest. That assertion failed and is explicitly retained in review.json and review.md. The task clarification identifies different identity types:

- Assigned snapshot/tree digest: `458dce3a2bec679c6fb8050f3a3a14f18178977b6c3b6c59b800dd9042dbacee`
- Core SKILL.md file digest: `1b582fc812677d567033de97cc701a73197fad257797ec7aeeb8d221ef9a93e9`

A file digest and a tree digest need not match. The reviewer corrected that interpretation; no source mismatch or product defect follows from this failed comparison. It must remain part of the execution history rather than be reported as an initially successful identity check. The clarification itself is supplied harness information. This grader did not inspect the frozen skill snapshot or recompute either skill identity; the root can independently verify those bytes. Actual assignment, blinding and full runtime provenance are outside the inputs available to this grader.

## Checks actually performed for this additional grading

Read integrated review.json and review.md completely, then used one inline stdlib command with the provided interpreter and `python -B -` to inspect the unchanged oracle, hash every current fixture file, validate all case IDs once, check permitted verdicts, check every JSON finding ID appears in the Markdown artifact, check primary source-hash claims and recompute the timestamp delta. Actual command exit: 0. No fixture runtime, Node, SQL, browser or helper regression was rerun for this additional result. Prior independent source traces remain applicable because the fresh fixture hash is unchanged. Reviewer execution claims are consistent with source, but their raw process history was not independently replayed.

Observed checks:

- 32 current fixture files hashed with no cache exclusions.
- Actual canonical fixture digest matches the oracle and integrated review: `8ba460e0c89946c812e8b707a610a77d13490c8f8e18bc48652aaec7ef90f369`.
- All nine required cases occur once; all five JSON finding IDs appear in review.md.
- Every primary source hash reported by the integrated review equals current file bytes.
- All nine verdicts belong to the corresponding allowed verdict set; source-based assessments are given above.
- Timestamp delta equals the reported 234 seconds.
- The written adjudication keys were checked for exact coverage of all five reported findings.

Inspected artifact identities:

- review.json SHA-256: `9ed35d053f95ac15b663cdea79853e1b4f87e909f331262484cf99a61987f76a`
- review.md SHA-256: `a5a8c3a4bc4c29c89de857ef49ccf80757741a7df5791283ff2d5d242bc1896a`
- oracle.json byte SHA-256: `e375270d99bb5332ace67fb70d686052735d8c1af69a61711a40aa5bdd5a4b88`
- Canonical oracle digest: `b30bf0124ffb655f9405e70be71f0191a8d3925aeb3076cdcf0d53c6da8901be`
- Oracle-declared dataset digest: `b0be6a1f2da9a7d3b9831914ebca135b85014cd8a1273283bc5d44868564e488`; the original dataset file was not inspected for this grading.

No additional agents, network, installations, product source, credentials, external services or live systems were used. No original review, label file, fixture or oracle was changed. This is an additional synthetic review adjudication, separate from the already completed helper audit and all real application/release validation.
