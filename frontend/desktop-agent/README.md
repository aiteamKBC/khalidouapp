# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

## Recording and sync status

### Time reliability in 2.0.10

- Restart a probe that stays alive but stops reporting, including first-report
  failures or a missing executable. Retries stay bounded and never erase trusted inactivity.
- Pair workday projections with accepted session counters so a reviewed absence
  updates the live display without rewriting raw uploads or losing new work.
- Discard a delayed summary after a session switch or local midnight.
- Pair projected live tails and state-transition counter checkpoints too, so
  pre-pause work is not added again while the employee is paused.
- Attendance correction add/clear/delete operations reconcile overtime review
  records; rejected decisions survive recalculation without approving new pay.

### Time reliability in 2.0.9

Saved-break and meeting returns use the trusted inactivity clock before resuming
without a dialog. A Windows idle value stuck at zero cannot confirm presence.
The native input helper also registers a message-only Raw Input window alongside
the low-level hooks, so loss of a hook does not stop device input observation.
The two sources are combined without summing duplicate events. Only aggregate
counts are retained; key values and typed text are not stored.

`frontend/scripts/build-input-probe.ps1` compiles the helper and runs its x86/x64
packet bounds/accounting self-test. `KhaliduoInputProbe.exe --raw-only-seconds=8`
is a bounded Windows diagnostic with the hooks disabled. The ordinary app starts
the helper without diagnostic arguments.

The primary timer is bounded by elapsed time since today's earliest known
session/interval, with separate allowance for approved manual time. This protects
the display from an impossible cached total; it does not rewrite the ledger.
Regression coverage includes saved-break expiry, explicit return, meeting mode,
stuck Windows idle, a ten-hour stale display, earlier sessions and manual credit.
The matching API release supports reviewed interior attendance exclusions, so
an absence can be corrected while preserving a later evening work session.

Windows API references: [low-level hook timeouts](https://learn.microsoft.com/windows/win32/winmsg/lowlevelmouseproc),
[Raw Input registration](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-registerrawinputdevices).

The desktop shell shows recording and upload status separately. A reachable
server is not labelled up to date while activity, screenshots, or local work
sessions remain in the durable queue. Local-save confirmation uses the actual
checkpoint and a successful disk write.

Unexpected recording interruptions have a 30-second startup grace period;
uploads waiting for five minutes raise a sync warning. Background Windows
notifications appear once per issue until recovery. Manual pause, idle, lock,
sleep, another active device, and update installation retain their existing
tracking rules. A stale desktop response also removes green status indicators.
The Sync now button retries uploads without starting or stopping the timer.

## Credential-based first-run enrollment

The desktop app uses the employee's email and password for first-run enrollment.
It authenticates through the employee portal endpoint:

```http
POST /api/v1/employee-auth/login
Content-Type: application/json

{
  "email": "employee@example.com",
  "password": "employee-password"
}
```

After login, the desktop main process immediately exchanges that short-lived
employee access token through the following required backend endpoint:

```http
POST /api/v1/agent/enroll-authenticated
Authorization: Bearer <employee-access-token>
Content-Type: application/json

{
  "device": {
    "installation_id": "stable-installation-uuid",
    "device_name": "WINDOWS-HOSTNAME",
    "operating_system": "Windows 10.0.x",
    "agent_version": "1.1.5",
    "windows_username": "employee"
  }
}
```

That endpoint must authenticate an active employee from the bearer token,
create or update the device for the stable `installation_id`, reject revoked
devices, issue a device token, and return the standard API success envelope:

```json
{
  "success": true,
  "data": {
    "company_id": "uuid",
    "employee": {
      "id": "uuid",
      "name": "Employee name",
      "email": "employee@example.com",
      "timezone": "Europe/London"
    },
    "device": {
      "id": "uuid",
      "name": "WINDOWS-HOSTNAME",
      "installation_id": "stable-installation-uuid",
      "status": "active"
    },
    "device_token": "signed-device-token",
    "token_type": "bearer",
    "settings": {}
  },
  "meta": {}
}
```

For an installation already linked to another employee, the endpoint should
return `409 DEVICE_ALREADY_LINKED`; revoked devices should return `403
DEVICE_REVOKED`. Re-linking the same installation to the same employee should
be idempotent and should revoke older active device tokens before issuing the
replacement. The endpoint should be rate-limited and available only over
HTTPS.

The renderer never receives either access token. The password stays
only in the first-run form and the IPC request and is never written to disk;
the short-lived employee token exists only in the Electron main process during
the exchange. Only the resulting device token is persisted, encrypted with
Electron `safeStorage` (Windows DPAPI).
