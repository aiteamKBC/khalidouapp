# 012 — One employee profile, reused by HCIS

The owner clarified during production QA that employee/profile information must
come from the existing HR employee record; HCIS adds assessment administration,
responses, scoring and development evidence rather than asking for that data
again. This supersedes the earlier independently maintained HCI department and
editable HCI-only development profile design.

## Required behaviour

- Identity, title, status and organisational membership use Employee, Team and
  TeamMember. A single active membership resolves the department without any
  saved HCI metadata. Multiple memberships require an explicit primary team in
  the original employee profile; never choose one alphabetically or from a title.
- Professional specialisation, level and stack have one editable HR employee
  source. Existing HCI-only values are migrated without changing titles, roles,
  payroll, tracking facts, employee IDs or account credentials. Missing source
  values stay missing. No title-to-skill/seniority heuristic is introduced.
- HCI displays those shared fields and links authorised users to the HR employee
  profile for changes. Department names and active membership reflect HR edits.
  HCI department management becomes a read-only view of HR teams; assessment
  eligibility remains a separate reviewed policy for those actual teams.
- Existing HCI department records remain for frozen assignment/report history.
  New assessment-only reference records can link to actual HR teams during an
  explicit policy/allocation write. They are not another authoritative team list;
  ordinary reads never create them or an employee profile.
- Shared profile writes require HR People management authority and a matching
  revision. Primary-team changes additionally require company scope and existing
  active same-company membership. HCI grants cannot expand HR authority.
- All read adapters keep company/team visibility, explicit field projection,
  bounded page/batch reads and cancellation/identity-scoped cache boundaries.
  Unseen teams, payroll and credentials are not exposed by HCI profile responses.

## Delivery and evidence

1. Canonical employee fields/read-write API and additive migration; independent
   primary-team, company scope, revision, persistence and legacy-copy tests.
2. HR team source in HCI profiles, policies, content eligibility, allocation and
   descriptive reporting; frozen histories remain unchanged.
3. HR employee profile editor and read-only HCI summary; live HR changes appear
   after refresh without duplicated data entry. No heavy hidden requests added.
4. Separate scoped code review, actual architecture/type/static/API/PG/browser
   checks and the exact-source release gate; use existing deployment tools for
   the requested ongoing server QA. Preserve unrelated dirty worktrees.

Production source inspection was read-only. It confirmed an existing single HR
team membership for the owner's employee, other employees with multiple teams,
and no independent HCI departments. No employee data is included in this file.

## Acceptance

- Existing HR team appears in HCI without manual department setup or a read write.
- HR name/title/team edits appear in HCI; shared classification saved once is
  visible from both features, and stale updates cannot overwrite newer values.
- Zero/multiple/archived/foreign memberships never cause guessed assignments.
- New HCI-only grants cannot edit HR facts; scoped viewers cannot see other teams.
- Existing source versions, original question IDs, score rules, frozen attempts,
  released reports and employee work/attendance evidence remain intact.
