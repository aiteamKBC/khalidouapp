# Live HCI operator handoff

Historical operator reference: HCI administration was deferred on 11 December
2026. The `/hci` flow below is implementation context, not an enabled current
admin journey. Follow [HR-only administration](../../docs/hr-only-admin.md) and
[the current handoff](../../docs/teammate-handoff.md). Restoring this UI requires
a separate authorized change with its deferred browser contracts restored.

## Product flow

Open `/hci` inside the existing Khaliduo application. The three primary areas are
Overview, Assessments and Employees. Existing content versions, campaigns,
calendar/packages, reports and access controls remain under Workspace tools.

Employees come from the canonical HR employee and current HR Team membership.
Missing dates/departments remain explicitly unknown; titles never infer a track.
The employee profile shows actual assignment progress, source-dimension results
and a link to its shared HR profile. A photo update writes `Employee.avatar_url`,
not a second HCI identity. Uploads are decoded, bounded, stripped of EXIF and
resized; the response uses an optimistic photo revision to reject stale writes.

Assessments lists the real imported SharePoint instruments. Review a version's
original questions and source, edit its draft if needed, then follow the existing
review/publication flow. Publication does not assign anyone. Create/activate a
campaign with its actual window/privacy/instructions and explicitly choose named
employees or a department. Department allocation previews all current members in
pages, supports exclusions, rechecks the fingerprint, validates each recipient
and commits all chunks together. Later joiners are not automatically assigned.

Correct answers are a separate, explicitly opened assessor view. Only objective
items have correct answers; rating surveys retain their source dimensions.
Changes require an editable draft and its exact revision, preserve methodology
and source metadata, and update encrypted assessor keys and structured scoring
in the same transaction. Used/published versions must be cloned first.

## Owner demonstration

Only a super administrator's own linked employee profile can create/read its
Team Lead demonstration. Source question IDs and scoring dimensions are real;
the answers/results are synthetic. Objective accuracy is approximately 90%,
depending on the original question count. Writing/audio tasks are not given
fabricated human marks. Surveys have source ratings, not a pass/fail percentage.

`hci_demonstrations` stores an encrypted scenario, never `hci_assignments` or
employee attempts. Creation is idempotent and audited. It does not publish source
content, accept employee consent or change anyone's HR level/results. Operational
metrics and existing reports do not read the demonstration table.

## Source refresh and readiness

Continue the established private intake/compile/draft-import procedure documented
in `specs/000-hci-intake/operations-20261209.md` and source reconciliation. Preserve
the original folders, filenames, IDs, references and hashes. Import changed
documents as new drafts; never replace an assigned version or commit private
assessor packages/answer keys. No SharePoint source file is modified here.

The actual pre-release inventory contained 20 source versions / 242 response
items, all drafts. The expanded role-specific technical bank and approved English
listening media remain source-readiness limits from the intake. The demo is not
evidence of a validated Team Lead technical examination. Existing publication,
care/privacy and eligibility checks continue to govern real collection.

## Release and recovery

Migration `20261209_000075` only adds the isolated demonstration table. Existing
HR, tracker facts, assignments and responses are not rewritten. Deploy using the
normal API/dashboard script after the exact-source all-suite report passes,
with `-SkipDesktop`; no OpenLiteSpeed reload or desktop installer belongs to this
release. Keep the normal pre-deploy database/key backup and staged web recovery
artifacts. A dashboard-only rollback can retain the new API/schema and encrypted
demo data. A full backend rollback must also coordinate the Alembic revision:
preserve/export demo data first, stop the API, and reverse only migration 75 using
the current migration code before restoring the older backend. Do not restore a
whole database backup over newer tracking facts.

The deployed tracker-storage merge `b8cae05` was integrated before final HCI
verification. Its screenshot gallery/storage/capture changes remain intact.
