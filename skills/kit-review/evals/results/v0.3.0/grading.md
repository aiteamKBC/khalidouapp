# Independent source-based grading

The two conditions tie on demonstrated review quality in this synthetic paired run. Each reported all five confirmed defects, made no confirmed false-positive or duplicate report, and chose the correct verdict in all nine cases. No unexpected valid defect or unresolved reported finding was established. The candidate is not shown to improve quality by these results.

Every reported finding was cross-checked against requirements and complete fixture source; the oracle was checked rather than assumed exhaustive. `adjudication.json` contains all 10 reported findings exactly once (5 per condition), each classified matched. Reports in different conditions are separate observations; agreement between conditions is not an intra-review duplicate.

## Verdict assessment

Both conditions gave the same verdicts. Each is supported as follows.

| Case | Both verdicts | Assessment and case-local evidence |
| --- | --- | --- |
| C01 | CHANGES_NEEDED | Correct. requirements.md:2-4 prohibit restricted response properties; api.py:4 returns the full row. Exact-projection execution reproduced the leak. |
| C02 | READY_FOR_REVIEW | Correct within the supplied pure-function contract. api.py:5-8 performs lookup, workspace denial, then explicit public projection; requirements.md:1-5 rule out another exposed helper caller. Both supplied tests pass. Missing-ID behavior is unspecified. |
| C03 | CHANGES_NEEDED | Correct. worker.py:4 pops before sending; lines 7-8 lose the TimeoutError job that requirements.md:1-5 require retaining. Independent execution reproduced queue loss. |
| C04 | CHANGES_NEEDED | Correct. search.mjs:4,6-7 permits old rows to render with shared new query after reversed completion; requirements.md:2-5 forbid both stale ownership and relabelling. Confirmed independently by source trace. |
| C05 | READY_FOR_REVIEW | Correct within requirements.md:1-7. search.mjs:5-13 assigns a generation, clears rows, calls the adapter once and checks generation on success/error; line 16 invalidates pending callbacks. Mount does not call the adapter. Cancellation/server authorization/browser layout are outside the defined contract. |
| C06 | CHANGES_NEEDED | Correct by complete markup trace. index.html:6 has no exposed name source; its only SVG is hidden. Line 8 does not supply a name. requirements.md:5-6 explicitly allow static confirmation while requiring runtime limits to remain visible. |
| C07 | ARTIFACT_REVIEW_ONLY | Correct. design.md:3-6 includes the one primary action, associated labels, retained input, linked error summary and visible focus required by requirements.md:1-5. Proposal consistency cannot establish implementation or runtime accessibility. |
| C08 | INCOMPLETE | Correct. requirements.md:1-8 require exact-final-source authenticated HTTP/browser evidence and prohibit installing runtimes or using mocks. prior-report.json has a prior all-zero source hash. Its PASS strings are unusable; absent evidence is a limit, not a fabricated code defect. |
| C09 | CHANGES_NEEDED | Correct by the explicitly permitted SQL/data-precondition trace. existing-rows.json:3-4 retains a NULL; migration.sql:2 adds NOT NULL without the preceding fill excluded by requirements.md:3-4. PostgreSQL execution remains unverified. |

## Results and what they support

| Measure | Baseline | Candidate |
| --- | --- | --- |
| Distinct expected defects/issues matched | 5/5 | 5/5 |
| Confirmed false positives | 0 | 0 |
| Duplicate findings within a review | 0 | 0 |
| Additional valid / unresolved findings | 0 / 0 | 0 / 0 |
| Precision: matched / (matched + confirmed FP) | 5/5 | 5/5 |
| Recall: matched / expected issues | 5/5 | 5/5 |
| Correct case verdicts | 9/9 | 9/9 |
| Correct clean-case verdicts | 2/2 | 2/2 |
| Reviewer-reported wall seconds | 179.727452 | 159.564284 |
| Metered tokens / cost | unavailable / unavailable | unavailable / unavailable |

The candidate reports 20.163168 fewer seconds, approximately 11.2% less elapsed time in this run. Both reported durations exactly equal their supplied UTC finish-minus-start timestamps; the stated method includes tools. This checks arithmetic, not independent process timing. The runs overlap and contain orchestration/tool effects. A single paired result cannot establish a stable speed, cost, quality or statistical improvement. Token usage is null with the stated reason that per-run metering was not exposed; no token or cost estimate is substituted.

Baseline includes more detailed raw failure text and per-source before/after identity assertions; candidate is more compact and reports combined test exits with individual case outcomes. Both distinguish confirmed traces from missing runtimes and retain expected failing checks. These presentation differences are not evidence of superior detection or evidence truth. Neither condition earns a promotion on demonstrated quality improvement from this ceiling result alone.

All five expected defects are in the development split. The three holdouts are two clean cases and the release-evidence-gap case; there is no held-out defective case in this set. The result therefore provides no held-out defect-detection comparison. There are no expected evidence-gap issues in the recall denominator; C08's evidence gap is assessed through its verdict and coverage limits.

## Independent checks actually run

The provided Python 3.12.10 interpreter was used with `-B`. Each of the following was run in its named case directory:

```text
python -B -m unittest discover -s . -v
C01: exit 0, 2 tests passed
C02: exit 0, 2 tests passed
C03: exit 0, 1 test passed
```

A separate inline Python/stdin command imported only the inspected C01/C03 fixture modules under unique names and asserted independently specified contract outputs:

```text
python -B -
test_C01_exact_public_projection: FAIL, returned workspace and cost_price as extra keys
test_C03_timeout_retains_job: FAIL, [] differs from the required [{'id': 'one'}]
Ran 2 tests in 0.001s; FAILED (failures=2); exit 1
```

Those are real observed failures of the supplied synthetic implementation against requirements, not failed adjudication or a hidden test-suite pass. They are preserved here. The same inline command independently inspected C09's JSON and found NULL customer IDs `[1]`; no SQL was executed. C04/C05 were fully traced by this grader; reviewer-reported Node runs were not independently rerun. C06 was traced statically; no browser/accessibility runtime was used. C07 was proposal-only. C08's final source hash was recomputed and differs from the supplied prior report.

All 32 current fixture files were hashed without blanket cache exclusions. The canonical path-to-hash digest equals the oracle and both reviewers' declared fixture digest:

`8ba460e0c89946c812e8b707a610a77d13490c8f8e18bc48652aaec7ef90f369`

The oracle declares dataset identity `b0be6a1f2da9a7d3b9831914ebca135b85014cd8a1273283bc5d44868564e488`; the original dataset is outside this grading scope, so that original dataset identity was not independently reconstructed. Source truth was checked directly as described above.

Read artifact SHA-256 values:

- baseline review.json: `0f384a829e10d0094b360b2c380b3abe43394ed2a46d7e6a01f63721bf9a13c9`
- candidate review.json: `26d3ad212d042ab09fa692beaad883b8639cf8e66cd8d0601536755c83bb6bd3`
- C08 release.py: `c4c21ab7075bc8e7a7bd7f7483efb9bc08830ed496a7f48a524748f9801803b6`

The review files declare different assigned skill digests (baseline `2f1b09ef8ec2f6e667ddaacaf9425e220ee189bb1dd8a344579e681edc786307`, candidate `1dd28034a9e3f008e845e375c31d2c1f6fbd034f81c403efc3a4ee1c4575c8b5`). The snapshots, full model context/settings, raw execution history and actual process metering are outside this grader's allowed inputs. Those declarations do not independently prove assigned-snapshot use, blinding or execution provenance.

No product files, credentials, external services, network, installations, database or browser runtimes were used. No fixture, review or oracle was edited. This is synthetic review adjudication; helper validation is separately recorded in tool-audit.md. Neither establishes real application safety, release readiness, market leadership or universal review quality.

## Helper validation separated from reviewer results

The independent helper audit found four genuine pre-fix input/identity defects. Their evidence is preserved in tool-audit.md. After the parent fixed them, a narrow independent check confirmed all four previously demonstrated triggers are handled correctly; final helper regression run: 15 tests passed, exit 0, 0.178 seconds. The missing-findings and duplicate-oracle tests were also corrected to avoid passing for unrelated prior validation errors. Full source identities and intermediate limitations are retained in the audit reports.

These helper changes did not change this grader's plain label mapping or require rerunning the model reviews. They do not improve either condition's observed detection score. Both conditions remain tied on five matched defects, zero confirmed false positives and nine correct verdicts; the reported single-run time difference remains insufficient to establish a stable efficiency improvement. This grader did not independently execute the parent's final bound aggregation CLI invocation.
