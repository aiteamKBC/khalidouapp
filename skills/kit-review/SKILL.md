---
name: kit-review
description: Review a completed feature kit, PR, or scoped change against its requirements and run risk-appropriate verification. Use for kit closeout, readiness checks, or reviewing finished work. Produces evidence-backed findings and explicit coverage limits. Does not implement features or publish releases by default.
license: MIT
metadata:
  version: "0.3.2"
---

# Kit Review

Establish what is ready, for which target, on which source, using checkable evidence.
Apply the user's scope and repository instructions. A review verdict does not
grant permissions or create a new approval policy.

## Fit the target project

Use the target's instructions, requirements, manifests and CI configuration to
identify its language, platform, architecture and existing checks. Spec Kit is
optional. Adapt the applicable review lenses to web, native, command-line,
library, data or infrastructure work; do not impose a framework, directory
layout or browser checks on a project that does not use them. Read project-specific
rules from that target's own instructions; never carry another project's rules
into the review.

General coverage does not supply missing business rules, specialist validation or
an unavailable runtime/device. Record those limits and use INCOMPLETE when they
prevent critical verification; do not claim every platform has been tested.

## Start small

1. Identify the target repository's own root, explicit kit/PR/diff, acceptance criteria, and target:
   review readiness by default; release readiness only when requested. Read
   applicable AGENTS.md and the relevant spec/plan/tasks, not unrelated features.
2. With Git, resolve the actual comparison base and include relevant staged,
   unstaged and untracked work. Without Git, identify the explicit files/versions
   and record the available source identity and comparison limits. Do not assume
   a clean working tree means the feature was reviewed.
   Optional metadata helper: `python <skill-dir>/scripts/review_context.py --help`;
   use `--summary` first, then inspect needed details. A truncated file list is not coverage.
3. If there is only a draft/spec and no implementation, review artifact consistency
   and return **ARTIFACT_REVIEW_ONLY**. Do not build the feature or claim runtime tests.
4. Map requirements to the changed behavior and its immediate consumers. Choose
   depth by consequences, not line count: **light** for genuinely local/docs-only
   changes; **standard** for functional changes; **focused deep** for trust boundaries,
   sensitive data, money/time, migrations, durability or concurrency. A one-line
   authorization change is focused deep; a large generated file is not automatically so.

## Load only affected lenses

| Change surface | Read when applicable |
| --- | --- |
| API, service, persistence, job | [backend](references/backend.md) |
| Visual design, user journeys, interaction or accessibility | [UI/UX](references/ui-ux.md) |
| Frontend implementation, browser execution, requests or cache | [frontend](references/frontend.md) |
| Identity, sensitive data, external input, security controls | [security](references/security.md) |
| Tests, nontrivial logic, difficult failure cases | [verification](references/verification.md) |
| Requested release or operational changes | [release](references/release.md) |

Read a reference once per review and reuse it unless its contents change. Do not
load the whole directory. Source provenance is in
[sources](references/sources.md), only needed for maintenance or methodology questions.
For invocation examples see [Arabic usage](references/usage-ar.md).

## Review and verify

- Trace reachable callers, authorization, writes and failure paths. Record a compact
  requirement -> behavior -> evidence map. Missing spec details are assumptions or
  questions, not permission to invent product requirements.
- Select the smallest checks that can demonstrate the affected contracts. Reuse
  repository tools and tests. Inspect commands/fixtures before running them; review
  alone does not authorize production writes, a new database or environment changes.
- Run applicable checks, inspect exit codes and actual failures/skips. Separate
  executed observations from code traces and hypotheses. A scanner warning is a
  lead to verify; a passing unit suite does not demonstrate browser/API isolation.
- Give every actionable finding a location, concrete trigger, expected/actual
  behavior, consequence and reproducible evidence or a complete labelled code trace.
  Look for upstream guards and permitted behavior before reporting a defect.
- Before escalating a suspicious helper, trace a reachable entry point and the
  guard or transaction that actually governs it. Verify whether the suspected
  failure is introduced, unchanged, or intentionally permitted by the contract.
- Preserve existing tests and assertion strength. Use independent expected values
  from contracts/source rules; do not copy the implementation into the test oracle.
  Do not add tests for cosmetic edits or assertions that merely mirror markup.
- Review by default. If fixes are already authorized, fix within scope and rerun
  affected checks; otherwise report findings without editing product code. Delegate
  only when authorized by the user/applicable instructions; sequential review works.

## Spend effort where it changes the decision

Prefer one focused pass, bounded searches, existing reports and concise findings.
Reuse verification only when its source, relevant environment/configuration and
scope still match, and repository freshness rules permit it. Rerun for relevant
edits, failures or unresolved concerns; do not repeat the full suite just to restate
a result. No routine web research, mass agent fan-out, arbitrary test-count target,
style-only rewrites or full threat model on every kit. Escalate unresolved critical
surfaces; never silently sample them or hide missing evidence to save tokens.
For a high-consequence change, an authorized independent pass can use just the
requirements, exact source and relevant raw evidence. Reconcile its findings
against the code; neither majority agreement nor another agent's verdict is proof.

## Close honestly

Use [the report template](assets/review-report.md), omitting irrelevant sections.
Bind results to the reviewed source and identify coverage gaps. Say **CHANGES_NEEDED**
for confirmed blocking defects, **INCOMPLETE** for missing critical evidence,
**READY_FOR_REVIEW** when the scoped review is satisfied, or
**READY_FOR_REQUESTED_RELEASE** only when requested and all required release checks
match the final source. Release readiness does not itself publish anything.

If a blocking defect and missing critical evidence coexist, CHANGES_NEEDED is the
primary verdict and the evidence gap remains explicit. Without a confirmed blocker,
missing critical evidence means INCOMPLETE, not a partial ready verdict.

Keep findings, optional improvements and unknowns separate. Never label unrun checks
as passed, mark tasks complete from document existence, expose secrets/answer keys,
or claim universal security, certification or performance capacity.

## Maintain this skill

After a review or correction, consider whether an observed gap exposes a reusable
review decision. When ongoing maintenance is authorized, use
[selective improvement](references/maintenance.md) to make a small general update;
otherwise keep the candidate lesson explicit. Do not turn one client's preferred
language, branding, layout or workflow into a rule for every project.

For changes to review decisions, use [evaluation](references/evaluation.md) to
compare a frozen baseline and candidate on blinded cases. This is maintenance,
not an extra test suite or agent team to run after every product kit.
