# Existing employee HCI profiles

Open `/hci/employees`, find an employee by name/code or a paged department filter, and open the profile. Identity, employee code, job title and status come from the existing HR employee. Reading a profile never creates a new employee or metadata row.

Authorized editors manually choose department, specialization and seniority. These are separate HCI development fields. No job title is used to infer an assessment track or experience level. This kit does not alter salary, tracked time, HR job title or attendance.

The first metadata write uses revision zero. Further writes require the loaded revision. A conflict preserves the editor's selections and offers an explicit reload. Company/team exclusions apply to both directory and direct profile URLs, including writes; excluded profiles return a scoped not-found result.

Assignments and results are later increments. The page explicitly describes their availability rather than fabricating empty assessment histories or scores.
