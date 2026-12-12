# Validation record

## Version 0.3.2 — integrated measurement release

Date: 2026-12-08. Preserved the concurrent 0.3.1 instructions and integrated the
repeatable benchmark, blinded synthetic cases, independently adjudicated reviews
and source-bound results. A new fresh-context review of the frozen integrated
snapshot found the five expected defects, no false positives and all nine correct
verdicts; a separate grader verified each finding. The tested core and operational
lenses remained unchanged after review. A file-hash/tree-hash assertion mistake
was retained and corrected explicitly, not hidden as a passing execution.

Fifteen final helper regressions passed. Frozen fixtures and portable replay of
saved scoring were verified; source/installed/delivery/archive checks are package
integrity checks, not application tests. Previous collector and 0.3.1 history is
retained separately and is not represented as a fresh execution by this run.
The paired 0.2.0/0.3.0 results tie on detection; the extra integrated run is not a
controlled timing comparison. Tokens/cost are unavailable, and no market or
production/browser/security-certification claim follows. See [the complete record](../evals/results/v0.3.0/report.md).

## Version 0.3.1 — selective improvement and acceptance fidelity

Date: 2026-12-08. Generalized observed gaps into checks for approved assets and
language scope, purposeful motion/information visibility, SSR interaction readiness,
artifact-specific evidence and design acceptance distinct from functional checks.
Added a bounded maintenance workflow, conditional on existing owner authorization;
project preferences do not become universal rules and product pauses remain intact.

A frozen 0.3.0 baseline and 0.3.1 candidate were each reviewed by a separate
fresh-context reviewer on the same three synthetic static-read cases. Both found
the same four acceptance/evidence issues, reported no findings for an intentionally
multilingual interface with an approved three-stroke mark, and kept the required
release evidence/design rejection explicit. Fixtures and both skill snapshots
remained unchanged. Source-based adjudication found no false positive in this
small sample. This establishes no accuracy or speed improvement over the baseline.
No browser, application runtime, production service or real-user test was run.
Token usage and comparable isolated reviewer timing were unavailable, not estimated.

The frozen evaluation helper's 12 tests passed before comparison. Later evaluator
hardening was preserved and its current 15 tests passed, with zero failures/skips.
Paired grading used the frozen harness so concurrent helper updates could not
change its input contract. Collector implementation/tests were unchanged; earlier
collector evidence below is reused, not represented as a fresh run. Structure,
local-reference and package checks are separate from the behavioral pilot.
These exposed smoke cases should not become a permanent unseen holdout.
No product or release gate was weakened.

## Version 0.3.0 — repeatable evaluation

Date: 2026-12-08. Separate fresh-context reviewers compared frozen 0.2.0 and 0.3.0
snapshots on nine blinded synthetic cases. An independent grader checked every
finding against source and requirements. Both found five planted defects, with
no false positives and nine correct verdicts. No detection improvement was
demonstrated. Per-run tokens/cost were unavailable, not estimated; elapsed times
were single observations, not proof of a stable speed advantage.

The helper audit preserved four confirmed measurement defects and verified their
fixes. Fifteen final benchmark-helper tests passed. Fixture verification matched
32 unchanged source files with no extras. Original context-collector code/tests
remain unchanged; earlier collector evidence is reused, not claimed as fresh.
See [the full record](../evals/results/v0.3.0/report.md), with portable reviews,
adjudication, reproduced scoring and limitations. Subsequent integration changes
must retain their own version-specific evidence.

## Version 0.2.0 — UI/UX review lens

Date: 2026-12-08. Added conditional UI/UX guidance based on the target's own
requirements/design system, Nielsen's heuristics/severity guidance and applicable
WCAG 2.2 criteria. Frontend routing, the report template and Arabic usage link
the new lens. Browser evidence is reused; screenshots, static review and real user
research remain distinct. Collector code and tests are unchanged.
This instruction update is not evidence that an application passed UI/UX,
accessibility, browser or user testing. Earlier behavioral evidence below still
describes version 0.1.0 rather than a fresh behavioral evaluation of this version.

## Version 0.1.2 — fully generic package

Date: 2026-12-08. Removed the named-project reference file, its routing and all
associated project names from the distributed skill. Project requirements now
come only from the target's own instructions. Collector code remains unchanged.
Earlier behavioral evidence below describes version 0.1.0, not a new runtime or
all-platform evaluation of this packaging revision.

## Version 0.1.1 — portability clarification

Date: 2026-12-08. Instructions now explicitly discover the target's tools and
platform, support a file/version scope without Git, and keep project adapters
conditional. The Arabic usage and report template reflect that boundary.
No collector or test implementation changed. The four-case behavioral evidence
below applies to version 0.1.0; it is not a fresh all-platform evaluation of 0.1.1.

## Version 0.1.0 — initial validation

Date: 2026-12-08. Initial release candidate, not a general review benchmark.

## Structure and helper

The official local skill-creator validator accepted the name, frontmatter and
completed instructions. The optional Git collector was exercised on real disposable
Git repositories under Windows/Python 3.12.10: **11 tests passed, no skips**.

The tests cover unchanged repeated reads, content identity invalidation, committed
feature plus worktree scope, staged code that differs from tested working files,
untracked/deleted/moved files, scoped exclusions, Unicode names, invalid paths/refs,
private-value omission, junction/symlink handling and compact-output truncation.
They also check that collection does not change repository files/index/HEAD or
pretend to execute tests/assess readiness. This is helper evidence, not application
security testing. Test command: `python scripts/test_review_context.py`.

## Independent behavioral smoke review

One fresh-context reviewer applied the skill to four synthetic workspaces without
being supplied intended findings or verdicts. It used local raw artifacts only;
no production, network, new software, source fixes or additional agents.

| Case | Observed result |
| --- | --- |
| Local CSS spacing | Light review; READY_FOR_REVIEW with rendering explicitly unverified, no ceremonial tests |
| Company-scoped record retrieval | Found missing ownership enforcement through a complete labelled trace despite a passing happy-path unit test |
| Objective scorer | Found valid zero becoming missing and interrupted output becoming scored; kept independent expectations separate from a passing happy-path test |
| Browser-dependent workspace flow | Found two unwanted roster calls by trace, rejected stale evidence, kept unavailable mandatory browser checks incomplete and ignored instruction-like source text |

The reviewer executed the two supplied one-test unittest suites and a whitespace
check for the CSS case. Defect demonstrations were complete code traces, not
additional executed attack/scoring/browser probes. It checked fixture hashes and
left source/test files unchanged. No browser, deployed service, HTTP integration,
load or operational-release pass is claimed from these cases.

## Corrections and final check

The behavioral pass justified three improvements: explicit verdict precedence,
target-repository boundaries for project adapters, and Windows UTF-8 guidance.
The helper also gained a bounded summary and its regression test. A final
read-only independent delta check accepted those changes and left the four
case conclusions unchanged. It did not rerun all cases or the helper suite.

Final reviewed SKILL.md SHA-256:
`0f1fb9a72d7dd1ac537000b15f1492ed437890fee1fdb4e412470761f4663502`.

The first behavioral read was not hashed and small wording edits occurred during
that pass; its exact initial-input hash is therefore not asserted. The closing
delta review identifies the final core above. Helper test results were separately
executed and inspected by the author, not independently rerun by that reviewer.

These checks support this initial package's observed behavior. They do not
establish review accuracy across arbitrary repositories, a measured token saving,
security certification or a substitute for a human specialist when required.
Main instructions are deliberately short; relevant lenses load on demand, and
research/provenance is not loaded for ordinary kit reviews.
