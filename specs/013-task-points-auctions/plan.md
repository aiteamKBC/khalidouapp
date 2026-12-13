# Implementation plan

Use existing modular monolith, SQLAlchemy, pure domain arithmetic and feature query/action adapters. Use the existing configured environment; tests may use their existing disposable fixtures. Do not migrate real data, start cleanup jobs, deploy or publish an installer as part of implementation.

1. Kit 1: supplemental policy/bid/point tables and additive migration, schemas, permissions and independent distribution tests.
2. Kit 2: scoped services and thin API adapters; direct/selected/team assignment, bids, manager selection and request approval. Serialize writers on task rows.
3. Kit 3: Kanban and employee feature components, bounded identity-scoped queries, desktop notification/handoff and light default.
4. Kit 4: quality/creativity review, final approval/ledger, profile history and end-to-end contracts.

TASK_POINTS_ENABLED defaults off until the complete workflow is ready. Additive migration precedes backend release. Existing business records are never reset. Spec Kit uses installed templates/helpers, not unavailable slash commands. Each kit receives Kit Review; record executed checks and real evidence gaps.
