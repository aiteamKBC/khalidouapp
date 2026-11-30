# Khaliduo Admin Dashboard

Lovable dashboard merged into the local Khaliduo project and wired to the FastAPI backend.

The employee portal at `/employee` uses the **Khaliduo Employee Dashboard** Readdy
design (project `daf9820f-f19f-4eeb-98d5-07878050b82c`, preview version `15222173`).
Its components live in `src/components/employee-workspace` and use the existing
employee APIs for authentication, tasks, time and leave requests, profile updates,
notifications, and protected screenshots. Desktop handoff and screenshot deletion
with tracked-time deduction remain available. The Electron application is separate.
Run `npm run test:employee-workspace` to check time counting and workflow mappings.

## Architecture and request ownership

Keep TanStack Start's file routes as entry points. New feature logic belongs in
`src/features/<feature>/model`, `queries`, and `components`; shared UI primitives
stay in `src/components`. Existing presentation components are migrated as they
change, keeping public routes and existing workflows stable.

The employee workspace uses `features/employee-workspace/queries` to own account
scoped query keys and visibility rules. A tab or drawer enables only the reads
it consumes. Heavy views and drawers load with React `lazy` and local `Suspense`
boundaries, preserving the surrounding navigation while a section loads.
Propagate cancellation signals, keep data scoped to the signed-in identity, and
clear private caches on logout. Do not introduce a second global data cache.

The optional personal full-day ribbon uses existing server timeline data. Its
production rollout defaults off (`EMPLOYEE_DAY_RIBBON_ENABLED=false`) and does
not collect camera/video or additional activity. Local-midnight boundaries and
the observation timestamp come from the server; blank time is never classified
as idle, and the moving clock marker never adds worked seconds.

Measure API counts before/after with `e2e/tools/audit_routes.ts` on the isolated
stack. Its development timings are diagnostic, not production benchmarks.
Administrative employee-detail reads live in `features/employee-detail/queries`.
Only the visible tab fetches data; the small task preview filters participation
and authorized teams before its five-item limit. Do not replace it with the
first company task page. Changed employees/dates must not retain another
person's previous profile, images or attendance while loading.
`e2e/chaos/web-demand.spec.ts` verifies deferred reads and the personal ribbon;
`src/lib/day-ribbon.test.ts` checks midnight/DST and evidence projection.

References: [React lazy](https://react.dev/reference/react/lazy),
[TanStack dependent queries](https://tanstack.com/query/latest/docs/framework/react/guides/dependent-queries),
[TanStack automatic route splitting](https://tanstack.com/router/latest/docs/guide/automatic-code-splitting).

## Development

```powershell
Set-Location frontend/admin-dashboard
npm install
npm run dev -- --host localhost --port 5174
```

Default API URL:

The backend must run separately. For missing `SALARY_ENCRYPTION_KEY` or salary-related
API errors, follow [the local environment fix](../../docs/web-local-environment-fix.md).
From `backend/`, `npm run check:env` checks configuration without accessing the database.

```text
http://127.0.0.1:8000/api/v1
```

Override it with:

```text
VITE_API_BASE_URL=https://your-api-domain.com/api/v1
```

## Hostinger deployment

Deploy this directory as a server-side Node application with these settings:

```text
Root directory: frontend/admin-dashboard
Node.js version: 22
Build command: npm run build
Output directory: .output
Start command: npm start
Port: 3000
```

Set both public URLs before building because Vite embeds them in the client bundle:

```text
VITE_API_BASE_URL=https://api.khaliduoapp.kentbusinesscollege.net/api/v1
VITE_DESKTOP_DOWNLOAD_URL=https://api.khaliduoapp.kentbusinesscollege.net/api/v1/downloads/windows
```

The production build targets Nitro's persistent Node server. Hostinger must run
`.output/server/index.mjs`; a Cloudflare-targeted bundle exits without opening the
HTTP port and leaves LiteSpeed returning `503 Service Unavailable`.
