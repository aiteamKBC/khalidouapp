# Spec 020: choices A–H, section names, corrections, Employees list (contract)

Branch `feat/020-choices-and-remark` from `feat/019-assessments-dashboard` (b3b9a33).
One migration: `20261217_000090` (head, after 000089). Agents never add migrations.

## 0. Step 0 findings (where the four-option limit lives)

- Backend schemas do not limit choices to A–D: `Choice{id, text, text_ar, stimulus_asset_id}`,
  2–20 choices (`schemas/hci_content.py:103-177`). Keys: sealed `answer_keys:[{item_id, answer,
  rationale}]` in `hci_assessor_materials`, copied into sealed scoring rules at publish and
  frozen into the attempt's `encrypted_form`. A single-choice answer is the choice `id` string.
- A–D is assumed in: web editor (`model/admin-types.ts:41` ChoiceId, `model/admin-editor.ts`
  CHOICE_IDS/messages, `TestItemsEditor.tsx`, `AnswerKeysPanel.tsx` (key cut to 1 char),
  `TestPreview.tsx`), CSV/XLSX importer (`assessment_import.py` COLUMNS choice_a..d, GUIDE,
  `for letter in "abcd"`), Word importer (`_choices` requires exactly A–D, `for letter in "ABCD"`),
  prompt text (`model/import-prompts.ts`, `ImportPage.tsx`), the exam page letter badge
  (`QuestionBody.tsx` derives the letter from position, not `choice.id`), report badge size
  (`base.html.j2`). Answer sheet, marking, export use the item's own choice ids.

## 1. Choices: 2 to 8 options, ids A..H

- A single-choice item in the assessments bank has 2–8 choices whose ids are exactly the first
  N letters in order: A, B, … (A–H). Reordering in the editor moves texts and re-letters; the key
  follows its option. Existing A–D items are valid as they are; nothing stored is rewritten.
- Option text may be empty (letter-only, printed in the picture). An option is covered when it
  has English text, its own picture (`choice.stimulus_asset_id`) or the question has a picture
  (`item.stimulus_asset_id`). Publish is blocked when any option is not covered (no text, no
  own picture and no question picture), message: "Question {n}: options without text need a
  picture that shows them." Same rule in the web editor (`optionUncovered`) and for imported
  tests (they publish through the same `publish_problems`).
- Publish blocks: fewer than 2 or more than 8 options; ids not A.. in order; key not one of the
  ids (existing `key_problem`, message updated to "A to H").
- Exam page/player: the badge shows `choice.id`. When every option text is empty the options are
  large letter buttons in one row (wrapping on narrow screens), still a radio group.
- Letters stay A–H in Arabic too.
- Import CSV/XLSX: columns `choice_a..choice_h`, `choice_a_ar..choice_h_ar`; options run from A to
  the last non-empty column (empty columns before it are letter-only options); answers A–H; an
  answer letter with no option is a row problem, never guessed. Old files with a–d import as before.
  Word: options A. … up to H. (2–8, in order). Templates and the ChatGPT/Claude prompt say A–H.

## 2. Section names per test

- `HciInstrument.show_sections: bool` (migration backfill: true for exam/reasoning/conduct,
  false otherwise). New tests: true for exam/reasoning/conduct, false for questionnaire,
  staff_survey, checkin, wellbeing. Changing kind does not change it.
- Bank read (`GET /assessments/bank/{id}`, list rows) returns `show_sections`; HR/author sets it
  with `PATCH /assessments/bank/{id}` body `{expected_revision, show_sections}` (same PATCH as
  other test settings).
- The setting is frozen into the attempt's sealed form when the attempt starts (exam station:
  at attempt creation; open-track player: at start, `form_sha256` recomputed over the public
  part); a form without the field counts as true. Changing the setting never changes a started
  attempt.
- When false, every packet sent to the person answering (exam station, open-track player, survey,
  check-in, wellbeing) carries `section: ""`, `section_ar: ""`, `section_en: ""` for each item; the
  person sees "Question N". Scoring, section scores, reports and exports for HR are unchanged
  (they use the sealed/frozen items). Question order never changes. The admin preview hides
  section names too when off.

## 3. Corrections to a released result (HR and general admin only; others 403)

- `GET /assessments/attempts/{id}/correction` → `{attempt_id, revision, released_at,
  corrected_at, score_total, items:[{item_id, number, kind, max_mark, mark, feedback,
  keyed: bool}], feedback}`; 409 `ASSESSMENT_NOT_RELEASED` if not released.
- `POST /assessments/attempts/{id}/corrections` body `{expected_revision, reason (3–1000),
  marks:[{item_id, mark, feedback?}], feedback?}`. A changed mark must lie in the question's range;
  a keyed question takes only 0 (wrong) or 1 (right); a person-marked question moves in its
  marking step (`mark_step` of its human section, default 1) from its lowest mark; otherwise 422
  `ASSESSMENT_MARK_OFF_STEP`. The correction view's items carry `mark_step`. It → recalculates total and section scores with
  the same formula as release (`_rescore`), updates `score_total`/`passed`, the sealed result,
  `result_corrected_at`, bumps `revision`; one `assessment_mark_corrections` row per changed item
  (shared `batch_id`, kind `correction`); audit `assessments.result.corrected` (ids, counts).
- `GET /assessments/attempts/{id}/corrections` → history `[{batch_id, kind, item_id, number,
  old_mark, new_mark, old_total, new_total, by:{id,name}, at, reason}]` (HR only).
- `POST /assessments/attempts/{id}/remark/preview` → `{from_version, to_version,
  rows:[{item_id, number, before, after, max, status}], before_total, after_total, preview_hash}`
  status: `changed | same | needs_person | written_unchanged | not_in_latest`.
- `POST /assessments/attempts/{id}/remark` body `{expected_revision, reason, preview_hash}` →
  applies (409 if the hash no longer matches); rows kind `remark`, `keys_version_id`.
- Rules: keyed items re-marked from the latest published version's keys. A choice question
  both then and now: the saved letter refers to the FROZEN question's option order (the
  attempt's form). When the frozen and latest options are identical (same ids and texts in the
  same order) the letters are compared directly (so letter-only picture questions re-mark while
  unchanged). Otherwise the letter is mapped to the frozen option's text and that text is found
  in the latest options (trim + case fold); the result is compared with the latest key. It is
  `needs_person` (mark unchanged) when the frozen and latest option sets differ by text (an
  option added, removed or reworded), the letter is not a frozen option, the frozen option has
  no text, or the text matches no or several latest options. A blank answer stays wrong. An
  answer typed to a
  question that was written then and is single_choice now is a clean match to one option when,
  after trim + case fold, it is a single letter that exists among that question's options, or
  exactly one option's text; it is then scored against the key (full mark if that option is the
  key, the lowest mark otherwise; status `changed`/`same`). Numeric now: a clean number under the
  existing numeric rule is compared with the key the same way. Anything that does not cleanly
  identify one option or number (empty, several letters, prose, a letter with no option) is
  `needs_person`, unchanged. Written questions unchanged.
- Answer sheet (HR view) gains `corrected_at` and `can_correct`; the person's own result views
  never include history or correct answers.
- A correction changes the attempt's revision/score/marks, so the stored AI summary fingerprint
  (spec 016) no longer matches → flagged stale. Overview and exports read `score_total`.

## 4. Employees list (sixth group "Employees", between Results and Candidates)

- `GET /assessments/employees` params `search, team_id, status (waiting|all_done|never),
  instrument_id, date_from, date_to (≤366 days), sort (name|team|done|average|last_exam),
  direction, page, page_size (≤100)` → `{items:[{employee_id, name, team:{id,name}|null,
  job_title, exams_done, exams_total, passed, average_score, last_exam_at, waiting}], total,
  page, page_size}`. Scope: HR/general admin all active (non-archived) employees; a leader only
  members of teams he leads (same scope as his Results). Never candidates.
- Definitions (released results only, same filters as Overview/export):
  `exams_done` = released exam attempts in the period; `passed` = of those, passed;
  `average_score` = mean `score_total` of those (null when none); `last_exam_at` = latest
  `result_released_at`; `waiting` = assigned/approved not taken + awaiting marking + held;
  `exams_total` = `exams_done + waiting`. Status: `never` = no released attempt in the chosen period
  (with no dates: ever);
  `waiting` = waiting > 0; `all_done` = released ≥ 1 and waiting = 0.
- Export: 018 export gains source `employees` with filters `{search, team_id, instrument_id,
  status, date_from, date_to}` resolved server-side with the same query; ticked → people ids.
- Overview stats gain `employees_assessed: {assessed, total}` (period + team filter, HR and
  leader scope); the tile area shows "Employees assessed: N of M" linking to
  `/assessments/employees?status=never` with the same team/period.
