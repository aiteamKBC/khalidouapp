// Spec 020 part 3: HR corrects a released result or re-marks it from the
// current keys (contracts.md section 3). Pure types and helpers; the server
// decides who may correct and recalculates every score.

export type CorrectionItem = {
  item_id: string;
  number: number;
  kind: "single_choice" | "numeric_entry" | "free_text" | "scale";
  min_mark: number;
  max_mark: number;
  mark: number | null;
  feedback: string;
  /** Scored from an answer key: corrected to 1 (right) or 0 (wrong) only. */
  keyed: boolean;
  /** A person-marked question moves in this step from min_mark (1 for keyed ones). */
  mark_step?: number;
};

export type CorrectionView = {
  attempt_id: string;
  revision: number;
  released_at: string | null;
  corrected_at: string | null;
  score_total: number | null;
  passed: boolean | null;
  items: CorrectionItem[];
  feedback: string;
};

export type CorrectionInput = {
  expected_revision: number;
  reason: string;
  marks: { item_id: string; mark: number; feedback?: string }[];
  feedback?: string;
};

export type CorrectionHistoryRow = {
  batch_id: string;
  kind: "correction" | "remark";
  item_id: string | null;
  number: number | null;
  old_mark: number | null;
  new_mark: number | null;
  old_total: number | null;
  new_total: number | null;
  by: { id: string; name: string };
  at: string | null;
  reason: string;
};

export type RemarkStatus =
  "changed" | "same" | "needs_person" | "written_unchanged" | "not_in_latest";

export type RemarkPreview = {
  attempt_id: string;
  revision: number;
  from_version: string | null;
  to_version: string;
  to_version_label?: string;
  rows: {
    item_id: string;
    number: number;
    before: number | null;
    after: number;
    max: number;
    status: RemarkStatus;
  }[];
  before_total: number | null;
  after_total: number | null;
  preview_hash: string;
};

export const REMARK_STATUS_TEXT: Record<RemarkStatus, string> = {
  changed: "Changed",
  same: "No change",
  needs_person: "Needs a person",
  written_unchanged: "Written, not re-marked",
  not_in_latest: "Not in the current version",
};

export const REASON_MIN = 3;
export const REASON_MAX = 1000;

/** dd/mm/yyyy in the viewer's time zone, or "" without a date. */
export function correctedDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(value.getDate())}/${pad(value.getMonth() + 1)}/${value.getFullYear()}`;
}

export function reasonProblem(reason: string): string | null {
  const text = reason.trim();
  if (text.length < REASON_MIN) return "Write why the result is changed (at least 3 characters).";
  if (text.length > REASON_MAX) return "Keep the reason under 1000 characters.";
  return null;
}

export type CorrectionDraft = Record<string, { mark: string; feedback: string }>;

/** The form's starting values: the saved marks and feedback. */
export function draftOf(view: CorrectionView): CorrectionDraft {
  return Object.fromEntries(
    view.items.map((item) => [
      item.item_id,
      { mark: item.mark === null ? "" : String(item.mark), feedback: item.feedback },
    ]),
  );
}

/** Only the questions whose mark or feedback changed (check markProblems first). */
export function changedMarks(
  view: CorrectionView,
  draft: CorrectionDraft,
): CorrectionInput["marks"] {
  const output: CorrectionInput["marks"] = [];
  for (const item of view.items) {
    const entry = draft[item.item_id];
    if (!entry) continue;
    const mark = Number(entry.mark);
    const feedback = entry.feedback.trim();
    const markChanged = entry.mark.trim() !== "" && mark !== item.mark;
    const feedbackChanged = feedback !== item.feedback.trim();
    if (!markChanged && !feedbackChanged) continue;
    output.push(
      feedbackChanged
        ? { item_id: item.item_id, mark: markChanged ? mark : (item.mark ?? 0), feedback }
        : { item_id: item.item_id, mark },
    );
  }
  return output;
}

/**
 * Problems per question id: inside the range, two decimals at most; a changed
 * keyed mark is 1 (right) or 0 (wrong); a changed person mark sits on the
 * question's marking step from its lowest mark (the server checks the same).
 */
export function markProblems(
  view: CorrectionView,
  draft: CorrectionDraft,
): Record<string, string | null> {
  return Object.fromEntries(
    view.items.map((item) => {
      const value = draft[item.item_id]?.mark ?? "";
      if (value.trim() === "") return [item.item_id, "Enter a mark."];
      const mark = Number(value);
      if (!Number.isFinite(mark)) return [item.item_id, "Use a number."];
      if (mark < item.min_mark || mark > item.max_mark)
        return [item.item_id, `Use a mark from ${item.min_mark} to ${item.max_mark}.`];
      if (Math.abs(mark * 100 - Math.round(mark * 100)) > 1e-9)
        return [item.item_id, "Use at most two decimal places."];
      if (mark === item.mark) return [item.item_id, null];
      if (item.keyed)
        return [item.item_id, mark === 0 || mark === 1 ? null : "Use 1 (right) or 0 (wrong)."];
      const step = item.mark_step && item.mark_step > 0 ? item.mark_step : 1;
      const units = (mark - item.min_mark) / step;
      if (Math.abs(units - Math.round(units)) > 1e-9)
        return [item.item_id, `Use steps of ${step} from ${item.min_mark}.`];
      return [item.item_id, null];
    }),
  );
}

/** Words for the 409s a correction or re-mark can meet; each offers a refresh. */
export function conflictText(code: string | undefined): string | null {
  switch (code) {
    case "HCI_REVISION_CONFLICT":
      return "Someone changed this result while you were working. Refresh to see the saved marks, then make your change again.";
    case "ASSESSMENT_REMARK_CHANGED":
      return "The result or the test's answer keys changed since this preview. Refresh the preview before applying.";
    case "ASSESSMENT_NOT_RELEASED":
      return "This result is not released, or the attempt was reset, so it cannot be corrected.";
    case "ASSESSMENT_NO_PUBLISHED_VERSION":
      return "This test has no published version now, so there are no current keys to re-mark from.";
    default:
      return null;
  }
}

/** The history grouped by save, newest first, as the server sends it. */
export function historyBatches(rows: CorrectionHistoryRow[]): CorrectionHistoryRow[][] {
  const groups = new Map<string, CorrectionHistoryRow[]>();
  for (const row of rows) {
    const group = groups.get(row.batch_id);
    if (group) group.push(row);
    else groups.set(row.batch_id, [row]);
  }
  return [...groups.values()];
}

/** Where an error is shown, so its input can point at it (aria-describedby). */
export const errorIdOf = (fieldId: string) => `${fieldId}-error`;

/**
 * The invalid fields of a failed submit in screen order (marks, then the
 * reason), each with its input id and message, for the summary and focus.
 */
export function invalidFields(
  view: CorrectionView,
  problems: Record<string, string | null>,
  reasonError: string | null,
): { id: string; label: string; message: string }[] {
  const out: { id: string; label: string; message: string }[] = [];
  for (const item of view.items) {
    const message = problems[item.item_id];
    if (message)
      out.push({
        id: `correct-mark-${item.item_id}`,
        label: `Question ${item.number} mark`,
        message,
      });
  }
  if (reasonError) out.push({ id: "correct-reason", label: "Reason", message: reasonError });
  return out;
}

export const formatMark = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : String(Number(value.toFixed(2)));
