# Benchmark helper forward-validation audit

Scope: only `scripts/benchmark.py`, `scripts/test_benchmark.py` and `references/evaluation.md` in this skill. No product source, credentials, network, installations or model-review outputs were read during this audit. No source edits were made. This is helper validation, not reviewer-performance or product validation.

## Checks and result

Command (exit 0):

```powershell
& 'python' -B '<maintainer-workspace>\skills\kit-review\scripts\test_benchmark.py'
```

Python 3.12.10: **12 tests passed**, 0.118 seconds reported by unittest. This is helper-test runtime only, not model review time or token usage.

Additional command (exit 0): a PowerShell single-quoted here-string piped to `& 'python' -B -`, importing only `benchmark` and the provided `test_benchmark` builders. It used `tempfile.TemporaryDirectory()` for preparation/verification probes and in-memory data for summary probes. Confirmed results follow; none of these failing expectations are erased by the green unit suite.

## Confirmed defects

1. **P2 — Windows aliases overwrite fixture input before successful preparation returns** (`benchmark.py:33-38,53-59,79-81`). Using the existing test dataset with the first case's files replaced by `{'source.py':'first\n','source.py.':'second\n'}` passes validation. On this Windows host, prepare returned `cases=2`, but the first case contained only `source.py`, with bytes `b'second\n'`. Subsequent verify failed with `ValueError: Fixture contents changed`. The manifest claims two distinct inputs while one was lost. Normalize/reject Windows trailing-dot/space aliases and reserved names before writing, or otherwise ensure the output is representable on the target platform; extend the collision regression test.

2. **P2 — Verification silently ignores unlisted inputs and disagrees with preparation** (`benchmark.py:175-178`). After normal preparation, adding `T01/extra.pyc` and `T01/__pycache__/review_input.txt` left verify successful with `files_verified=3`, although the fixture tree contained 5 files. No generated-cache provenance was checked; arbitrary files in that directory are also ignored. Conversely, preparation accepts an explicitly listed `source.pyc` fixture, but immediate verification fails with `Fixture contents changed`. A fixture identity claim therefore omits inputs visible to reviewers, and some accepted fixtures cannot verify. Either account for every supplied file or define/enforce a narrow generated-artifact policy consistently at preparation and verification.

3. **P2 — A missing findings field becomes a complete, zero-findings review** (`benchmark.py:114-115,148`). Deleting `findings` from T01 in the provided review builder, and providing `{'sample':{}}` adjudication, is accepted. Actual result: `grading_complete=true`, `matched_issues=0`, `expected_issues=2`, `recall=0.0`, `precision=null`. This conflates missing review input with an explicitly reviewed empty list, contrary to the documented instruction not to silently drop missing findings. Require each case's findings list to be present and correctly typed; retain `[]` as the explicit no-findings representation.

4. **P2 — Dataset/oracle identity is not retained or checked by aggregation** (`benchmark.py:82-83,102-103,166`). The generated oracle has `dataset_digest`, but summarize checks only fixture identity and syntactic skill hash. An oracle with dataset digest `a` repeated 64 times and a review containing a differing dataset digest `b` repeated 64 times is accepted, and the returned result contains no dataset digest. Fixture hashes cover files only; changed expected issues, verdict rules or splits can therefore produce a report with the same source identity despite changed grading truth/denominators. The current review help does not define a dataset identity field, so simply requiring an undocumented reviewer field is not the fix: bind and preserve the grading dataset/oracle identity explicitly in the workflow and output. This falls short of evaluation.md's dataset/hash mismatch and source-identity reporting instructions.

## Sound behavior observed and limits

The existing tests demonstrate explicit adjudication, duplicate issue-count protection, false-positive and clean-verdict denominators, refusal of missing/duplicate cases, unused labels, unresolved/additional-valid suppression of precision and recall, invalid numeric measurements, and null usage reporting. They do not exercise the four cases above.

Source-based truth grading and actual model/skill provenance remain human/harness responsibilities. The helper does not validate that a supplied skill digest is the snapshot actually used or that a claimed token source is a runtime meter. No fabricated token counts or reviewer elapsed-time claims were introduced here. No application/browser, production, model quality or statistical significance claim follows from these tests.

SHA-256 identities of inspected files:

- benchmark.py: `3a8ff6ab2025832a0bfdc76e190fec8fd48fa150484a53b5adc852d2390f3651`
- test_benchmark.py: `7f7b7a2a78e28f5849d6dd857d9c2b3f3b22e3d5684910c88c4152ffa475804c`
- evaluation.md: `34ddb58835afde718058c8a91a156ad846897746ffadae9486a3c0e38eeeeb7d4`

Distribution recommendation: correct the confirmed input/identity defects and preserve this pre-fix evidence, then rerun the suite and the failing probes. The current unit pass alone is insufficient.

## Final narrow revalidation after fixes

The four original failures and identities above are retained as pre-fix evidence. At the final inspected snapshot, each demonstrated input now behaves correctly: trailing-dot/space and ordinary reserved Windows fixture names fail before writing; arbitrary added bytecode/cache files fail strict verification; explicitly manifest-listed bytecode/cache inputs verify; missing findings with an empty adjudication mapping fail explicitly; and adjudication is bound to the dataset plus canonical oracle digest, which are retained in results.

The parent also corrected the missing-findings regression to use `bind({'sample': {}})` and rebound the deliberately duplicate oracle-ID test to that changed oracle. Source inspection confirms neither check now relies on the earlier unrelated error path. The intermediate regression weakness and in-memory guard-removal probe are preserved in tool-audit-followup.md; that weakness is now addressed.

Final command: the same provided Python interpreter with `-B scripts/test_benchmark.py` from the skill scripts directory. Actual result: **exit 0; 15 tests passed in 0.178s**. No model reviews were rerun, and no reviewer labels, oracle or fixtures were edited by this auditor. The original helper failure probes were run against disposable data, and the targeted post-fix probes passed as detailed in tool-audit-followup.md. This closes the four confirmed findings for the tested triggers; it is not an exhaustive parser/filesystem audit.

Final inspected SHA-256 values:

- benchmark.py: `b3006b3c76ddb5dd32d031234260f137e89449e602d79b7fd69b0a1189ac8da6`
- test_benchmark.py: `883ff058883a978b7813aabad85eea7fecac88f74f91a557fe1c22be96b83095`
- evaluation.md: `b5d31ae3b95a7cb9ffdcee4afc9d909086182bb99e1cef538e309dfd5fd827e3`

The pre-fix distribution recommendation is superseded only for these demonstrated defects by this successful narrow revalidation. All original coverage limits remain.
