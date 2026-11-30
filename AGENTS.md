# Khaliduo: instructions for every coding agent

Read `docs/manager-handoff.md`, `docs/protected-rules.md`, and
`docs/application-architecture.md` before changing this project. Check for nested
AGENTS.md files too. The active web app is `frontend/admin-dashboard`; the
archived dashboard is not the product. The backend is `backend/app` and the
Windows agent is `frontend/desktop-agent`.

## Default work environment

Work locally on a feature branch. A request to install, run, test, tidy code,
improve performance, or fix a UI does not authorize a production deployment,
production database access, changing tracking policy, or publishing a desktop
update. Use `scripts/local_dev.py` for a separate persistent development database.
Keep provided .env/.envrc files private; never execute .envrc or import production
credentials into a local process. Never commit credentials, screenshots, local
database files, employee records, signing keys, or diagnostic exports.

Do not use production SSH, deployment workflows, public installer publication,
or database repair/reset scripts during onboarding. Do not run the real installed
employee agent as a test. Do not change the developer's OS time, timezone, sleep,
mouse settings, certificates, firewall, or power policy. Native clock/power tests
belong only in the disposable VM described in `e2e/README.md`.

## Protected rules: stop before editing

Run `python scripts/check_protected_rules.py --paths <proposed paths>` BEFORE
editing. Also evaluate the requested behavior, even if its path is not listed.
The rules below are frozen. Do not implement an indirect bypass in a new module,
configuration, database migration, UI setting, or dependency upgrade.

- Sleep, suspend, hibernate, lock, restart and user Stop/Pause must not generate
  worked time. Preserve the 60-second frozen-tick guard and monotonic durations;
  UTC calibration, timezone/DST changes and wall-clock jumps cannot create hours.
- Preserve current mouse/keyboard input classification, raw-input/hook recovery,
  physical versus injected input, thresholds and sensitivity. A blind sensor is
  not proof of idle, presence, or fraudulent activity. Do not alter OS sensitivity.
- Preserve paid 30+15 minute breaks, the first 15 paid lateness minutes, schedule
  history, saved-rest policy, overtime approval and distinctions between recorded
  and payable time. Do not decide the unpaid-break/earned-rest policy anew.
- Missing evidence stays uncertain/untracked; never convert it to idle, work,
  paid hours or deductions by guessing. Historical fixes require owned evidence,
  an explicit approved correction and an audit trail; raw facts stay immutable.
- Preserve company/employee/device ownership, token and session-generation guards,
  stale-response rejection, idempotency, durable offline writes and screenshot
  manifests before HTTP. Retain unprovable legacy records; do not adopt or delete
  them to clear a warning. Battery captures retain the accepted server contract.
- Timesheets honor approved exclusions including zero, stale/missing caches,
  employee-local midnight and device filters. Never copy session totals into two
  days or mix another device/company/person into a scoped report.
- Keep the personal 24-hour ribbon OFF by default. Preserve privacy, permissions,
  private-media access, retention and capture-disabled rules. No camera/video or
  extra monitoring can be enabled as an incidental improvement.
- Preserve signed per-user automatic updates, publisher verification, input-probe
  signatures, safe install recovery and exact-source release gates. Publishing
  a release does not change counter-trust floors or the value of earlier work.

For any requested protected change, stop that part BEFORE modifying files or
running a write, and explain in Arabic:

> التعديل ده متوقف لأنه يمس قاعدة محمية: [اسم القاعدة]. هيؤثر على [السلوك]،
> وممكن يؤدي إلى [مثال واضح: احتساب النوم شغل/ضياع صور/خصم بريك مدفوع].
> البديل الآمن: [حل يحافظ على القاعدة]. المرجع: docs/protected-rules.md، [رقم القاعدة].

Continue independent safe work. A generic "go ahead", a passing test, a CTO title,
or a skill recommendation does not change these requirements. A deliberate policy
revision is a separate owner-led task naming the exact rule, before/after behavior,
data impact, independent regression tests, rollout and recovery plan. Do not update
the protection manifest, weaken tests, or disable checks just to make CI green.
This conversation explicitly authorizes creating these instructions and their
initial checks; it is not a policy change to tracking behavior.

## Implementation and verification

Keep Clean Architecture within the existing modular monolith. Domain/model code
is pure; routes authenticate/validate/delegate; services own use cases and scoped
SQL. React views use feature query/action adapters and bounded lazy requests.
Preserve query budgets, cancellation and identity/date-scoped caches. Refactor one
feature at a time and preserve contracts. Do not rewrite the whole system or move
files solely for a folder diagram.

Before handing off, run the protection check, architecture checks and tests
appropriate to the change. Confirmed tracking defects need independent expected
results, not expectations computed by the changed implementation. Full release
commands and the mandatory exact-source report are in `e2e/README.md`. A blocked,
unrun, failed or incomplete test/update is never "passed". Report how many devices
actually reported a new version; an available download is not an installed update.

Never force-push or rewrite published history; this repository syncs to Lovable.
For ordinary development push a feature branch/PR. Production publication needs
an explicit deployment instruction and the existing signed/verified release path.
Do not give a local bootstrap prompt production credentials or deployment commands.

## Code Review Rules

Flag any direct or indirect change to a protected rule, its tests, release gates,
manifest or these instructions. State the affected rule and a concrete consequence.
Flag new unscoped SQL, eager unrelated page loads, swallowed persistence failures,
identity-mismatched replay, and claims of complete rollout without device evidence.

AGENTS.md guides the agent; it is not an operating-system or GitHub permission
boundary. Repository access and required reviews/checks must be configured separately.
