# HCIS source reconciliation — 9 December 2026

The original Dr Amjad master implementation prompt remains the requirements
baseline. The original HCIS Master Model v2.0 remains the scientific authority.
Explicit owner decisions are recorded as deviations, not silently incorporated
into a claim of literal scientific-model compliance.

## Verified source inventory

The authorised, read-only native SharePoint connection recursively inspected the
Quality Assurance Team / KBC Human Capital Intelligence System project folder.
It found 84 folders and 109 Word documents. All 109 were downloaded into private
storage, with their names and hierarchy preserved, then verified by byte length,
SHA-256 and DOCX ZIP integrity. Forty-two are classified as restricted assessor
material and remain separate from public application files. No SharePoint file
was modified or deleted.

All 32 documents from the original snapshot were found in the refreshed inventory;
all 32 hashes match the earlier snapshot. The existing private compilation of
20 instruments and 240 original question IDs therefore retains its original
source provenance. A fresh snapshot is separate from the original; it does not
overwrite assigned content or manufacture a new approval.

The detailed English-source reconciliation subsequently found two **unnumbered**
productive tasks in addition to its 15 numbered items. The refreshed private
compilation keeps all 240 original numbered IDs and adds two explicit internal
`source-task:` application aliases, with their verbatim source task text and
anchor recorded. Thus there are 242 digital response items, comprising 240
numbered questions and two existing unnumbered source tasks. This is unrelated
to the missing package of 242 additional technical draft questions.

English now retains the assessor source's five separate domains: language use,
reading, listening, writing and speaking. The first three use their own five
numbered items and objective accuracy; writing/speaking each use the original
five-criterion 0–2 rubric total of 0–10, entered by an authorised assessor. There
is no inferred CEFR level or new combined English/HCIS score. The reading passage
stays with its consented questions instead of pre-start instructions. The
listening script remains restricted; the original source has no attached digital
recording, so those items explicitly require approved source audio before digital
publication. The original twice-read/natural-pace administration and any digital
adaptation require actual reviewer confirmation, not a generated voice recording.

The additional 77 documents include role, career and inclusion resources. They
are not automatically assessment instruments or an approved replacement for the
original 20. Four AI candidate competency documents contain 40 questions each
and describe a 150-minute pilot format. Those documents do not supply a reviewed
mapping to the separate 60-question / 60-minute software examination blueprint.

The two ZIP filenames in the master prompt, including the claimed 242 additional
draft technical questions and complete Backend/Django/Senior form, were not found
in the authorised project folder or the inspected local attachment/source
locations. Their absence is an external content prerequisite. No generated
questions, inferred answer keys, difficulty labels or validation evidence fill
that gap. Actual publication/allocation enforces valid reviewed source coverage.

## Recorded conflicts and decisions

- The original M4/M5 documents require anonymity. The owner explicitly selected
  continued workplace screenshots and confidential, employee-linked responses.
  This build follows that decision, records a source privacy adaptation and
  requires separate participant acknowledgement. It does not implement or claim
  anonymous collection. Screenshots may disclose visible answers and have their
  own retention; withdrawing an assessment cannot retract a captured image.
- MWB remains optional and separately permissioned. Collection requires a care
  protocol reference, support contact and enabled confidential collection. These
  fields record institutional arrangements; they do not create those services or
  prove lawful basis, qualified care or clinical validation.
- English application navigation remains English. Source-approved Arabic
  questionnaires/instructions can be selected during participation. English
  proficiency stimuli remain English; figures are never mirrored.
- General instruments preserve complete source dimensions, wording and scoring.
  Eligibility/deactivation cannot silently shorten a scientific form. Expanded
  technical forms are separate, selected from reviewed versioned banks.
- Independent item metadata and active flags are versioned inside the immutable
  content version. The parent version's draft/review/approved/published/retired
  lifecycle governs eligibility; changing one item requires a new version.
- Empirical reliability, validity, pilot and equivalence results require actual
  reviewer evidence. Software tests do not provide such approval.

## Refresh procedure

1. Use the connected account's existing read-only SharePoint inventory/fetch
   tools against this project folder. Recursively enumerate folder children,
   preserving source IDs, permanent URLs, revisions and modified timestamps.
   Respect throttling and organisational access policy; never store temporary
   signed download URLs as permanent provenance.
2. Download into a new private snapshot directory, preserving names and relative
   paths. Keep assessor resources outside Git and public assets. Use Windows
   extended paths where needed; a long path is not an access denial.
3. Verify byte lengths, SHA-256 and DOCX integrity. Compare by source ID/path to
   the prior manifest and record added, changed, unchanged and missing entries.
   A partial inventory or failed file is not a successful refresh.
4. Compile the original approved instrument scope with
   `scripts/operations/compile_hci_sources.py`. Inspect the resulting private
   coverage/provenance report. Import through
   `scripts/operations/import_hci_drafts.py`, dry-run first. Draft import does not
   publish, approve, or overwrite an existing matching-source version.
   If a compiler mapping changes without a change to the Word bytes, an existing
   matching draft is still preserved. Create a new reviewed draft/clone explicitly
   and apply the corrected mapping there; never overwrite a manually reviewed
   version merely because a refreshed compiler exists.
5. Review changed questions, figures, audio, translations, IDs, references,
   scoring, rights and validation evidence. Publish only with the actual
   authorised review reference. Existing assignments retain their frozen form.

Private manifests and extracted documents are retained in the operator's local
HCIS private snapshots. This repository contains the method and aggregate
inventory facts, not source answer keys, credentials, or employee responses.
