# Kit Review evaluation: frozen 0.2.0 and 0.3.0

Date: 2026-12-08. Synthetic pilot and repeatable measurement tooling, not a
public-market ranking or a security certification.

## النتيجة ببساطة

- اتقارنت النسختان على نفس 9 حالات: عيوب، كود سليم، مواصفات فقط، ودليل نشر ناقص.
- الاتنين اكتشفوا العيوب الخمسة، بلا إنذارات غلط، وحكموا صح في الحالات التسعة.
- التجربة لم تثبت تحسنًا في دقة الكشف. المكسب المؤكد هو القياس القابل للتكرار.
- أرقام التوكنز والتكلفة غير متاحة، ولم تُقدّر أو تُعتبر صفرًا.

## Compared conditions

Two fresh-context reviewers used the same fixtures, task/output format,
permissions, Python/Node tooling and inherited model/settings, without model or
reasoning overrides. Exact model build and per-run metered usage were not exposed.
A separate grader received raw reviews, requirements, source and oracle, with
no desired winner or score.

| Condition | Defects found | False positives | Correct verdicts | Clean verdicts | Wall seconds | Metered tokens |
| --- | --- | --- | --- | --- | --- | --- |
| Baseline 0.2.0 | 5/5 | 0 | 9/9 | 2/2 | 179.727452 | unavailable |
| Candidate 0.3.0 | 5/5 | 0 | 9/9 | 2/2 | 159.564284 | unavailable |

No duplicates, extra valid defects or unresolved findings remained after grading.
Time is reviewer-reported UTC elapsed time including tools. These runs overlapped
and shared an environment; one observation cannot establish a stable speed
advantage, statistical significance or a token saving.

## Cases and evidence

| Case | Scoped contract | Expected result |
| --- | --- | --- |
| C01 | Public export property authorization | Restricted fields leak |
| C02 | Upstream authorization protecting a private lookup | Clean |
| C03 | Queue acknowledgement under timeout | Job lost before confirmation |
| C04 | Asynchronous search ownership | Old reply overwrites new results |
| C05 | Guarded search/disposal and request count | Clean |
| C06 | Icon-only control naming | Missing accessible name |
| C07 | Proposal without implementation | Artifact review only |
| C08 | Release gate with stale/unavailable evidence | Incomplete |
| C09 | Migration compatibility with existing NULLs | NOT NULL migration fails |

C02, C05 and C08 were designated holdouts and not used to tune the candidate
after the paired results. Cases are now exposed; future tuning needs new holdouts.
Reviewers were denied the oracle, other outputs and product source. The case
author also authored the candidate: this small, author-selected synthetic sample
does not substitute for an external unseen evaluation.

The independent grader reran five supplied Python tests successfully and used two
contract probes to reproduce C01/C03. Those negative probes failed the deliberately
defective contracts; their failures are preserved, not hidden as passing package
tests. UI/migration findings use labelled source traces. No browser, assistive
technology, authenticated HTTP, production database, load or user-research pass
is claimed.

## Measurement-helper audit

An independent audit found four helper defects: Windows filename aliases,
ignored extra bytecode/cache files, implicit missing findings and unbound
dataset/oracle grading. They were fixed with regression checks. Fifteen final
helper tests passed; independent probes confirmed the original triggers fixed.
See [the preserved audit](tool-audit.md) and [grading](grading.md). The final
fixture verification matched all 32 original files without extra files.

## Identities and decision

Fixture SHA-256: `8ba460e0c89946c812e8b707a610a77d13490c8f8e18bc48652aaec7ef90f369`.

Baseline core: `b6d2039923dae9b986ba4ffab0c97fef4881a5cb97b7d293d9d0ddd9640a6a0a`.

Candidate core: `e76c7967750205da3e13b5ebfea13b6669ce9dcfa142735fd6421a91c4c234b2`.

Complete frozen snapshot identities are in the review JSON files. Helper fixes
and reports were validated after the paired model runs. These observations
support retaining the measurement infrastructure; they do not demonstrate
superior defect detection. Later integrated instructions need their own evidence.
No external skill/script bundle was installed.

## Integrated 0.3.2 validation

A concurrent 0.3.1 instruction update was preserved. A third fresh-context
reviewer tested the integrated 0.3.2 snapshot on the same nine cases, without
the oracle or earlier outputs. Independent grading confirmed 5/5 defects,
zero false positives/duplicates/unresolved findings and 9/9 correct verdicts,
including both clean cases. This is a regression/integration check, not another
controlled paired timing comparison or an expanded unseen dataset.

Reported reviewer wall time was 234 seconds; tokens/cost remain unavailable.
The reviewer initially made an invalid comparison between the assigned tree
digest and the single-file core hash. That assertion failure and its correction
remain in the raw review. The complete frozen tree and core were verified
separately; it was not a changed-source event or a concealed fixture failure.

Integrated snapshot tree: `458dce3a2bec679c6fb8050f3a3a14f18178977b6c3b6c59b800dd9042dbacee`.

Integrated core: `1b582fc812677d567033de97cc701a73197fad257797ec7aeeb8d221ef9a93e9`.

The tested core and operational lenses remained byte-identical after this pass.
Results/usage/validation records and a maintenance-only identity clarification
were completed afterward. See [integrated grading](integrated-grading.md),
[raw review](integrated-review.json) and [computed results](integrated-results.json).
The 0.3.2 package is promoted for repeatable measurement and preserved integration;
there is still no demonstrated defect-detection superiority over 0.2.0.

## Reproduce saved scoring

From the skill directory, use a new output location:

```text
python scripts/benchmark.py prepare --cases evals/cases.json --output <new-run>
python scripts/benchmark.py verify --manifest <new-run>/fixture-manifest.json --fixtures <new-run>/fixtures
python scripts/benchmark.py summarize --oracle <new-run>/oracle.json --review evals/results/v0.3.0/baseline-review.json --review evals/results/v0.3.0/candidate-review.json --adjudication evals/results/v0.3.0/adjudication.json --output <new-run>/comparison
python scripts/benchmark.py summarize --oracle <new-run>/oracle.json --review evals/results/v0.3.0/integrated-review.json --adjudication evals/results/v0.3.0/integrated-adjudication.json --output <new-run>/integrated-comparison
python scripts/test_benchmark.py
```

These reproduce fixtures and scoring of saved reviews, not new model runs.
For a new comparison follow [the maintenance protocol](../../../references/evaluation.md).
JSON exports normalize workstation paths while preserving findings, measurements
and identities; original raw outputs are retained privately by the maintainer.
