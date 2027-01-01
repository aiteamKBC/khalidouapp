# Work requests, assigned tests and approval

## Five minute walkthrough

1. The owner opens Auction houses → Requests → Access, selects a house and
   searches for people by name or employee code. Role labels are editable.
   Start with a template or copy the permissions of another person in this
   house. Check the boxes before saving. The role name alone gives no powers.
2. Select at least one existing house manager to handle requests and one
   to approve points. The same person can hold both permissions. Enable the
   selected-manager policy. Self assignment and self approval have separate
   checkboxes. Both are off initially. Neither enables self bidding.
3. For a task-only dashboard, open Task admin roles and create a reusable
   role with requests, assigned tests or both. Notifications are optional.
   Select the role for an active employee in a house and save Access.
   They select Admin on the login page and use their employee email and
   password. Their dashboard shows only assigned work and their own requests.
   No separate admin account is created. Employee sign-in continues to work.
   Existing dashboard admins keep their own permissions and cannot be assigned
   a limited login. Remove the assignment to revoke access. Role edits and
   password changes invalidate task sessions on their next request.
   Enable mandatory testing on houses that need a test for every new delivery.
   Authorize more than one tester for absence cover. Use a restricted account
   to verify an existing manager has no unintended authority elsewhere.
4. Employees open Work requests, choose a team, add the title and brief and
   send. Team members can propose by default. The proposal grant lets an
   employee request work in an additional house. This is separate from the
   existing request to take a task oneself.
5. The manager opens New work, checks the source, then declines with feedback,
   assigns a person or a crew, or runs an auction. A company-wide auction goes
   in an everyone house. Limit the audience when appropriate. Review the public
   title and brief, especially on support tasks. Select 1–100 points, list
   each person's deliverable and divide a team award by share. Each participant
   must accept. Other house limits and the existing review chain still apply.
6. On delivery the manager opens Testing and chooses one to eight reviewers
   who did not take part in the work. Each gets the brief and the current
   submission files. The first decision closes that test. A return includes
   notes and a resubmission requires a new test. Removing access or replacing
   testers invalidates pending links.
7. A pass shows reviewer and notes in Final review. Only the final acceptance
   posts points and queues support closure. Inspect My points, work history
   and the support confirmation. The trusted approver may also choose to
   return work through the existing feedback path.

## Authority and data

Use real managers linked to active employee profiles for managed grants.
Company administrators retain pre-existing administrative functions. These
settings do not create, revoke or replace administrative accounts. Enabling
restricted approval removes implicit final approval from other managers
even for pending work. Existing intermediate review steps stay in place.
Granting Test never adds access to screenshots, salaries, monitoring or
other teams. Do not separately grant a tester the manager or admin role.
An owner must review access after staff changes. Reassign pending tests
if their reviewer is removed. A required delivery remains gated until it
passes, even when the policy is relaxed for subsequent deliveries.

The owner can turn screenshot collection on or off under Settings →
Tracking → Employee screenshots. Pick an employee and use the switch.
The server blocks new screenshot writes when off. Tracking time continues.
Existing history is retained. The next policy refresh updates the recorder.
The next successful configuration request confirms its revision. Treat a
pending or disconnected device as unconfirmed. Older versions can still
capture locally and cannot acknowledge the new policy. The new recorder
requires a fresh policy and stops capturing after 180 seconds without it.
A fresh revision prevents old queued captures from uploading after a toggle.
The company-wide switch still takes precedence.

## Release checklist

* Review the separate workday report and obtain release sign-off. Test against
  the current upstream revision. Take a restorable database backup. Apply
  Alembic through 20270111_000109 in order, then the API, then the web build.
  No workday transfer or restricted approval is activated by a migration.
* Run installed-device and release validation before distributing 2.0.32.
  Verify a pilot's configuration acknowledgement, offline behaviour, stale
  uploads, clock continuity and automatic updates. Earlier tracker builds
  cannot acknowledge capture revisions. Do not claim rollout from a download.
* Configure an owner and managers in each company. Assign grants independently
  in each house. Verify member, tester, manager and approver views using
  separate sign-ins. Check new, withdrawn, returned, and approved versions.
* For support, KHALIDUO_WORK_SUPPORT_TARGETS is a JSON object mapping a house
  UUID to one unique service secret of at least 32 characters. Use the secret
  manager. Default is empty. The target must be active and restricted.
  Apply the companion support migration and follow the support command guide.
  Intake copies only the reference and category hints. It never copies the
  customer transcript. The manager supplies a public brief. A linked task
  must receive final approval before closure. A network failure leaves the
  request pending. A human review or reopened case requires follow-up.
  A rejected proposal leaves its ticket open. Check both systems before
  handling reassignment or a changed ticket reference.
* For rollback stop the support scheduler and revoke the bridge credential.
  Preserve work history and use a compatible API. Do not roll a protected
  employee back to a client without the capture controls. Do not remove
  schema columns with live settings, approvals or pending reviews.
  Schedule any change to future work dates as documented in
  after-midnight-review.md. Do not rewrite a closed payroll cycle.
