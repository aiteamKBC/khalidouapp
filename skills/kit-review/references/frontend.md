# Frontend, browser and request lens

Review the user journey and the network/data behavior together. Use existing
design systems, routing and cache conventions; do not turn review into a redesign.
For changed visual design or task flows, also use [UI/UX](ui-ux.md). Reuse this
lens's browser observations rather than repeating the same journey or checks.

## Visible behavior

Exercise the changed entry point and a meaningful success/empty/error/recovery
case. Check direct links, refresh/back, auth restoration and permission fallbacks
when routing/session behavior changes. A screenshot alone proves only that state.
Check supported small/large layouts, keyboard focus, accessible names/form errors
and relevant contrast; include Arabic/RTL only where the product supports it.
Visual reasoning stimuli may need fixed orientation even in an RTL interface.

Prefer the available browser skill/connector or existing Playwright suite. Discover
the rendered elements before interacting. Prefer user-facing locators and retrying
assertions; avoid arbitrary sleeps, brittle CSS/internal-state assertions and a
universal network-idle wait on apps with polling or streaming. If browser access
is missing, do not claim a browser pass from build/type checks or mock-render tests.

For server-rendered interfaces, establish interaction readiness with an actual
hydration signal or the project's known helper. Check a failed locator against
the intended rendered view before changing product code. Preserve the expected
user behavior; retries must not hide a real lost interaction or assertion failure.

## Requests and state

- Inspect actual requests for the changed journey where available: endpoint, method,
  parameters, count, trigger and cancellation. Verify the intended request budget
  rather than inventing a numeric performance target.
- Check duplicate fetches, waterfalls, eager employee/bank loads, hidden-tab polling,
  bounded pagination and unnecessary broad data at mount.
- Check cache keys and resets across account, company/team, date, filters and
  selected item. Previous-user data must not flash as current while a new request
  is pending or cancelled.
- Inspect retry/spinner behavior, double submission, stale responses and loss of
  unsaved work where relevant. Loading/unknown must not be rendered as a real zero.
- Verify the UI uses server-derived permissions and contracts; follow the API
  lens for actual server enforcement. Do not infer security from disabled buttons.
- Inspect bundles and response payloads for restricted fields/assessor material
  when assessments or sensitive content are affected.

## Useful evidence

Keep the route, tested role/scope, scenario, viewport where relevant, observations,
request counts and trace/screenshot locations. Redact credentials and private data.
API-request tests can verify setup/postconditions but do not replace an untested
user interaction. Do not install new browser tooling or launch an unknown service
automatically just to satisfy a generic checklist; use the authorized setup.
