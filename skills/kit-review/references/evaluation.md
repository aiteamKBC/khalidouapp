# Evaluate skill upgrades

Use only when maintaining this skill or explicitly evaluating review quality.
Routine product reviews do not need the benchmark, its answer key or extra agents.

## Freeze and separate

Preserve the released baseline before editing. Record the baseline/candidate file
hashes, dataset hash, harness/model/settings when available, permissions and tools.
In the review schema, `skill_digest` identifies the frozen snapshot tree: canonical
JSON SHA-256 of `{relative_path: file_bytes_sha256}`. Record the SKILL.md file hash
separately; a tree hash and a single-file hash are different identity types.
Prepare the synthetic cases with `python <skill-dir>/scripts/benchmark.py prepare
--cases <skill-dir>/evals/cases.json --output <new-evaluation-directory>`.
The output contains reviewer fixtures and a separate `oracle.json` for grading.
Use a new output directory; preparation never runs application code or changes Git.
Use `verify --manifest <run>/fixture-manifest.json --fixtures <run>/fixtures`
before and after review. It rejects changed or extra files, including bytecode.
Use Python's `-B` option for probes to avoid generating caches in the fixtures.

Reviewers receive the same task, fixtures, output format, environment and execution
limits, plus only their assigned skill snapshot. Keep expected findings, earlier
reports and other reviewers' outputs out of their input. Fresh-context independent
review is useful when authorized; sequential runs work if contexts remain separate.
Do not leak this evaluation's answers through feedback before the paired run ends.

Include defective and clean cases across affected surfaces, plus cases where the
correct result is artifact-only or incomplete. The shipped cases are a small,
synthetic starter set. Retire exposed holdouts from future tuning comparisons and
add genuinely new cases; do not optimize only for the known suite.

## Grade what happened

Retain the raw review and its concrete evidence. A grader independently checks
every finding against the source and requirements, not just keyword agreement.
Label each as `matched`, `false_positive`, `duplicate`, `additional_valid` or
`unresolved`, with rationale; matched findings name an expected issue ID.
An extra real defect requires verification and an oracle correction applied
consistently to both conditions. Do not punish it merely for being unexpected.

The summarizer accepts reviewer results and explicit adjudication JSON; it does
not invoke a model or automatically decide whether a review finding is true.
Bind the adjudication to the dataset and oracle: `schema_version: 1`,
`dataset_digest` from the oracle, `oracle_digest` from canonical JSON SHA-256
(`benchmark.digest(oracle)`), and `conditions` containing the labelled findings.
Use `python <skill-dir>/scripts/benchmark.py summarize --help` for the schema inputs.
Run regression tests with `python <skill-dir>/scripts/test_benchmark.py`.

Compare expected issues found/missed, confirmed false positives, duplicate findings,
clean-case verdicts and evidence limits. Distinguish defects from evidence gaps.
Report precision/recall denominators and unresolved grading; null is not zero.
Never silently drop missing cases, findings, contradictory labels or dataset/hash
mismatches. Resolve genuine errors before promoting a candidate.

Measure reviewer elapsed time consistently and record the measurement method.
Record tokens/cost only from actual runtime usage, with its source; when unavailable
leave them null and explain why. Do not estimate model tokens from character count
and present that as metered usage. Agent timings include orchestration/tool effects.

## Decide and publish evidence

Use comparable settings and repeat runs when a decision depends on small or
variable differences. A single paired run is a pilot, not a significance test.
Do not average a critical missed defect away with cosmetic successes. Inspect the
worst regressions and evidence quality before choosing which changes to retain.
Preserve failures even if a later revision improves them.

Write the source identities, per-case results, grading rationales, measurements,
limitations and promotion decision in a report. The report must distinguish
helper-unit tests, synthetic reviewer performance and real application/browser
checks. This suite cannot establish market leadership or universal security.

Keep research focused on demonstrated gaps. Read upstream licences and changed
content before reusing material; credit ideas and write maintained instructions.
Do not install external skill bundles, execute their scripts or send private source
to a service merely to update this skill. Record inspected GitHub blob hashes when
available and refresh references during maintenance, not on every kit review.
