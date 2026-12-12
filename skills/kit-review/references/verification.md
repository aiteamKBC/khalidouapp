# Verification, evidence and efficient re-review

## Choose tests by the contract

Inspect existing commands, fixtures and target URLs before running them. Use the
configured environment and repository's authorized test harness. Do not replace
connections, reset data, create demo users or start a backend with cleanup jobs
just because review began. Existing disposable test fixtures are distinct from
changing the developer's chosen environment.

- Documentation/local styling: verify the affected content, links or rendering;
  use appropriate existing static checks. Do not add cosmetic assertion tests.
- Pure nontrivial rules: independent examples for normal, zero/null/missing and
  relevant boundary/invalid cases; properties where they exercise real invariants.
- API/persistence: representative authenticated calls and observed postconditions,
  tenant/owner denial, transaction/retry/concurrency cases when affected.
- User workflow: assembled route and important transition, with realistic service
  boundaries; distinguish browser execution, component mocks and API-only evidence.
- Durability/time/release: apply the repository's special checks and approved
  isolated environment. Do not simulate hardware/power on a working machine.

Test expected results should come from requirements, a source rule, or independently
worked examples. A test that duplicates the implementation, bypasses the actual
auth path or mocks away the changed boundary cannot establish that contract.
Do not remove assertions, silently skip a failure, edit snapshots to fit a bug,
or reduce test scope until green without explaining the changed requirement.
For a regression, demonstrate that its check distinguishes the defective behavior
from the fix when practical; never revert a user's working tree to do so.

## Evidence identity

Record the command, meaningful output/exit code, failure/skip counts, source
identity, target environment and test scope. Preserve repository exact-source
reports when they exist. An optional context collector hashes selected changed
non-secret files and index identities; it is a bounded review context, not a
whole-environment attestation or a replacement for a release fingerprint.

Identify the actual artifact behind each claim: design prototype, integrated
development build, staged production build or deployed service. Prototype tests
cannot prove host auth/navigation, and an HTTP 200 or server-start smoke does not
prove an authenticated browser journey. Inspect transferred assets and configuration
when moving between environments; retain each observation's real target/limits.

Check source before and after verification. A changed source/config/environment
invalidates affected results; a required exact-source release report must match
the final source. Existing evidence may be reused if the boundaries it tested,
source and environment still match and project policy permits it. State what was
reused and why. Do not rerun already-sufficient checks without a change or concern.

## Failure triage and stopping

Distinguish introduced failure, pre-existing baseline failure, tooling failure
and unrun coverage. Do not call a failing baseline a new bug without evidence,
and do not call the suite passed because the new code did not cause the failure.
Investigate the cheapest discriminating check; broaden only if uncertainty remains.
Keep failed/skipped/incomplete checks visible. A coverage percentage or test count
is not proof that an acceptance criterion was exercised.

Stop when scoped acceptance is supported and required checks are satisfied, or
when a concrete external/input blocker prevents remaining critical verification.
Do not loop on broad scans, add ceremonial tests, or spend an arbitrary token
budget. Report any necessary next action precisely; do not ask again for an
already-authorized routine step.
