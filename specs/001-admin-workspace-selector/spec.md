# Kit 001: Admin workspace selector

Current reconciliation: 9 December 2026. Historical implementation/release:
8 December. Software is present in the current branch and its regression suite;
the original canonical spec and release records remain intact.

## Requirements and acceptance

1. Authenticated administrators enter through `/workspace` and choose **HR
   Manager** or **Human Capital Intelligence**, using the same identity and
   existing permissions. Selection grants no extra authority.
2. Keep explicit permitted HR deep links, login return destinations, browser
   back/refresh and deterministic permission fallbacks. Transient restoration
   failures retain recoverable authentication; expired sessions keep normal login.
3. Preserve employee login and `/app/` compatibility independently of the admin
   selector. The employee assessment portal is extended by later kits.
4. Use the original logo, English application chrome, approved design system,
   readable responsive cards, keyboard focus and reduced-motion behavior.
5. The selector loads no roster, question bank, assessor material or fabricated
   metric. Later HCI pages may request their own bounded authorized resources.
6. Workspace navigation itself creates no account, database, role, migration,
   tracking change or scientific collection.

## Evidence

Implementation: `features/admin-workspaces`, the existing auth shell and workspace
routes. Regression contracts: `e2e/web/workspaces.spec.ts`, HCI browser permission
journeys and the existing architecture/type/build checks. Historical publication
is documented separately from current-source QA execution.
