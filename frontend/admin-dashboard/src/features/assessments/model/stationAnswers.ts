// Pure answer-sheet state: which questions are answered, unanswered and flagged.

export type AnswerValue = string | number | null | undefined;
export type Answers = Record<string, unknown>;
export type CellState = { id: string; answered: boolean; flagged: boolean };
export type SheetSummary = {
  total: number;
  answered: number;
  unanswered: number;
  flagged: number;
  unansweredIds: string[];
  flaggedIds: string[];
};

/** "na" (scale not applicable) counts as an answer; blanks never do. */
export function isAnswered(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") return Number.isFinite(value);
  return true;
}

export function cellStates(ids: readonly string[], answers: Answers, flags: readonly string[]) {
  const flagged = new Set(flags);
  return ids.map<CellState>((id) => ({
    id,
    answered: isAnswered(answers[id]),
    flagged: flagged.has(id),
  }));
}

export function sheetSummary(
  ids: readonly string[],
  answers: Answers,
  flags: readonly string[],
): SheetSummary {
  const cells = cellStates(ids, answers, flags);
  const unansweredIds = cells.filter((cell) => !cell.answered).map((cell) => cell.id);
  const flaggedIds = cells.filter((cell) => cell.flagged).map((cell) => cell.id);
  return {
    total: cells.length,
    answered: cells.length - unansweredIds.length,
    unanswered: unansweredIds.length,
    flagged: flaggedIds.length,
    unansweredIds,
    flaggedIds,
  };
}

/** Toggles a flag, keeping question order stable and never duplicating ids. */
export function toggleFlag(flags: readonly string[], id: string, order: readonly string[]) {
  const next = new Set(flags);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return order.filter((item) => next.has(item));
}

/** Words for a cell, used as its accessible name. */
export function cellLabel(position: number, cell: CellState) {
  const state = cell.answered ? "answered" : "not answered";
  return `Question ${position + 1}, ${state}${cell.flagged ? ", flagged for review" : ""}`;
}

/**
 * Keyboard movement in the question grid (roving tab index). Arrow keys move
 * by one or by a row; Home/End jump to the ends. Returns null for other keys.
 */
export function gridMove(index: number, key: string, count: number, columns: number) {
  if (count <= 0) return null;
  const cols = Math.max(1, columns);
  const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));
  switch (key) {
    case "ArrowRight":
      return clamp(index + 1);
    case "ArrowLeft":
      return clamp(index - 1);
    case "ArrowDown":
      return clamp(index + cols);
    case "ArrowUp":
      return clamp(index - cols);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** Normalises a typed numeric answer; returns the raw text so nothing is lost. */
export function numericDraft(text: string) {
  return text.replace(/[^\d\u0660-\u0669.,\-/\s]/g, "").slice(0, 40);
}
