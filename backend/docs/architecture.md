# Architecture

Khaliduo uses Clean Architecture boundaries within a modular monolith: one
backend and two frontends. The authoritative layer rules, implemented modules,
compatibility imports and automated dependency checks are documented in
[the application architecture](../../docs/application-architecture.md).

```mermaid
flowchart LR
    A[Employee Desktop App] -->|Device token API| B[FastAPI Backend]
    C[Admin Dashboard] -->|Admin JWT API| B
    B --> D[(PostgreSQL)]
    B --> E[Private Screenshot Storage]
```

## Active Applications

- `backend/`: shared FastAPI backend, pure domain rules, application ports, PostgreSQL models, migrations, storage, and authorization.
- `frontend/desktop-agent/`: employee-facing Electron app that records time, sends activity, uploads screenshots, and sends time adjustment requests.
- `frontend/admin-dashboard/`: admin-facing dashboard with feature models, query/action adapters and presentation components.

## Inactive References

- `archive/admin-dashboard-basic/`: older simple dashboard kept only as a rollback reference.
- `lovable-dashboard/`: optional ignored source clone from Lovable. It is not used at runtime.

The employee app does not expose screenshot viewing. Screenshot listing and file download are protected by admin authentication and team-scoped backend authorization.
