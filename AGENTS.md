# Khaliduo: instructions for coding agents

Read `docs/manager-handoff.md`, `docs/protected-rules.md`, and
`docs/application-architecture.md` for project context. Check for nested
AGENTS.md files too. The active web app is `frontend/admin-dashboard`; the
archived dashboard is not the product. The backend is `backend/app` and the
Windows agent is `frontend/desktop-agent`.

## Access and work environment

The owner authorizes the manager to develop all parts of this project, including
the backend, database/schema, server configuration and desktop tracking code.
Use the access and environment supplied for the requested task. A production
label or a sensitive file path is not by itself a reason to refuse authorized
work, database reads or server inspection.

Use the existing configured environment by default. Do not create a separate
database, seed demo accounts or switch connections just because development is
starting. `scripts/local_dev.py` is an optional isolated development environment;
use it when that environment is requested. Keep existing local data intact.

Keep .env/.envrc files, credentials, employee data, screenshots, signing keys and
diagnostic exports private and out of Git and chat. Inspect executable .envrc
content before running it. Access still depends on the actual database, server
and GitHub account permissions; this file does not grant those permissions.

## Sensitive areas: warn and continue

`docs/protected-rules.md` documents the current behavior and risks in areas
R01–R11. These are advisory review notes, not frozen files or an automatic veto.
The owner has explicitly replaced the earlier stop-before-editing policy with
warnings. There is no separate policy-exception approval required by this repo.

For a sensitive change, explain the affected behavior and a concrete risk in
Arabic, then continue the requested work. For example:

> تنبيه [R03]: التعديل يمس تصنيف حركة الماوس، وقد يجعل حركة حقيقية تُحسب idle.
> سأوضح السلوك قبل التغيير وبعده وأختبر الحالات المتأثرة.

`python scripts/check_protected_rules.py --paths <paths>` and the full check
print advisory warnings and return success when differences are found. They do
not block editing, tests, commits or pushes. Do not ask repeatedly for permission
solely because a file or behavior appears in R01–R11.

Keep changes within the actual task. Reading data does not imply resetting it;
starting development does not imply deploying production or publishing an
installer. Explain the impact of requested live writes and use suitable backups
and recovery steps. Native clock/power experiments use the disposable VM in
`e2e/README.md` so the developer's working machine is not disrupted.

## Implementation and verification

Keep Clean Architecture within the existing modular monolith. Domain/model code
is pure; routes authenticate/validate/delegate; services own use cases and scoped
SQL. React views use feature query/action adapters and bounded lazy requests.
Preserve query budgets, cancellation and identity/date-scoped caches. Refactor
one feature at a time and preserve unrelated behavior.

Run architecture checks and tests appropriate to the change. Sensitive tracking
changes need independent expected results and a clear before/after description.
Keep real test failures visible; an unrun, failed or incomplete check is never
passed. Release validation and exact-source reports are in `e2e/README.md`.
Report installed desktop versions from device evidence, not download availability.

Use a feature branch by default; a direct push to `main` is allowed when the user
requests it. Never force-push or rewrite published history: this repository syncs
to Lovable. Use the existing deployment/update tools for requested publications.

## Code review

Describe sensitive behavior changes and their consequences, including changes to
these instructions or checks. Review scoped SQL, bounded page loads, persistence
errors, identity ownership and rollout claims. The advisory checker supplements
tests and review; it does not replace them.
