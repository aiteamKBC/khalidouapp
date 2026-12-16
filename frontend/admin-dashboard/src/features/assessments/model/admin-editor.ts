// Pure rules for the test editor: blank items, table editing and validation.
// Bounds mirror contracts.md section 5 (tables <= 12 columns, <= 50 rows,
// cells <= 500 characters; single choice 2-8 options A-H (spec 020); 1-10 scale
// with worded anchors).

import type { TableBlock } from "./contracts";
import type {
  AnswerKeyRow,
  ChoiceId,
  EditorChoice,
  EditorItem,
  ItemKind,
  Passage,
} from "./admin-types";
import { labelsEveryPoint, pointCount, pointLabelProblems } from "./scale-points.ts";

export const CHOICE_IDS: readonly ChoiceId[] = ["A", "B", "C", "D", "E", "F", "G", "H"];
export const MIN_CHOICES = 2;
export const MAX_CHOICES = CHOICE_IDS.length;
/** A new single-choice question starts with four options (A-D). */
export const NEW_ITEM_CHOICES = 4;
export const TABLE_MAX_COLUMNS = 12;
export const TABLE_MAX_ROWS = 50;
export const TABLE_MAX_CELL = 500;
export const SCALE_MIN = 1;
export const SCALE_MAX = 10;
export const MAX_ITEMS = 400;

export const KIND_LABEL: Record<ItemKind, string> = {
  single_choice: "Single choice (A-H)",
  numeric_entry: "Typed number",
  scale: "Scale 1-10",
  free_text: "Free text (marked by a person)",
};

let lastChoiceUid = 0;
/** A stable editor-only key for an option row (stripped by itemsForSave). */
export const choiceUid = () => `option-${(lastChoiceUid += 1)}`;

export const blankChoice = (id: ChoiceId): EditorChoice => ({
  id,
  text: "",
  text_ar: "",
  stimulus_asset_id: null,
  uid: choiceUid(),
});

export function blankItem(kind: ItemKind, existing: readonly EditorItem[]): EditorItem {
  return {
    original_id: nextItemId(existing),
    kind,
    prompt: "",
    prompt_ar: "",
    section: "",
    numeric_format: "exact",
    choices: kind === "single_choice" ? CHOICE_IDS.slice(0, NEW_ITEM_CHOICES).map(blankChoice) : [],
    scale_min: kind === "scale" ? SCALE_MIN : null,
    scale_max: kind === "scale" ? SCALE_MAX : null,
    scale_labels: kind === "scale" ? { min: "", max: "", min_ar: "", max_ar: "" } : null,
    allow_na: false,
    stimulus_asset_id: null,
    passage_id: null,
    table: null,
    table_ar: null,
  };
}

/**
 * Changing the kind keeps the shared fields and resets kind-specific ones.
 * Fields the editor doesn't show (dimension, topic, …) are kept as they were.
 */
export function withKind(item: EditorItem, kind: ItemKind): EditorItem {
  const fresh = blankItem(kind, []);
  return {
    ...item,
    ...fresh,
    original_id: item.original_id,
    prompt: item.prompt,
    prompt_ar: item.prompt_ar,
    section: item.section,
    stimulus_asset_id: item.stimulus_asset_id,
    passage_id: item.passage_id,
    table: item.table,
    table_ar: item.table_ar,
  };
}

// ---- options (spec 020) -----------------------------------------------------

/** Letters follow position; each option remembers the letter it was loaded with. */
function reletter(choices: readonly EditorChoice[]): EditorChoice[] {
  return choices.map((choice, position) => ({
    ...choice,
    id: CHOICE_IDS[position] ?? choice.id,
    origin: choice.origin ?? choice.id,
  }));
}

export function addChoice(choices: readonly EditorChoice[]): EditorChoice[] {
  if (choices.length >= MAX_CHOICES) return [...choices];
  const added = { ...blankChoice(CHOICE_IDS[choices.length]), origin: "" };
  return reletter([...reletter(choices), added]);
}

export function removeChoice(choices: readonly EditorChoice[], index: number): EditorChoice[] {
  if (choices.length <= MIN_CHOICES || index < 0 || index >= choices.length) return [...choices];
  return reletter(reletter(choices).filter((_, position) => position !== index));
}

/** Move one option up (-1) or down (+1); texts move, letters stay in order. */
export function moveChoice(
  choices: readonly EditorChoice[],
  index: number,
  delta: number,
): EditorChoice[] {
  const target = index + delta;
  if (index < 0 || index >= choices.length || target < 0 || target >= choices.length)
    return [...choices];
  const next = reletter(choices);
  [next[index], next[target]] = [next[target], next[index]];
  return reletter(next);
}

/**
 * Where a saved key letter now points: the same option's new letter, null when
 * that option was removed, undefined when the options were never rearranged.
 */
export function followKey(item: EditorItem, answer: string): string | null | undefined {
  if (item.kind !== "single_choice") return undefined;
  if (!item.choices.some((choice) => choice.origin !== undefined)) return undefined;
  return item.choices.find((choice) => choice.origin === answer)?.id ?? null;
}

/** Saved keys rewritten so each follows its option; removed options lose their key. */
export function followKeys(
  rows: readonly AnswerKeyRow[],
  items: readonly EditorItem[],
): { rows: AnswerKeyRow[]; changed: boolean } {
  const byId = new Map(items.map((item) => [item.original_id, item]));
  let changed = false;
  const out: AnswerKeyRow[] = [];
  for (const row of rows) {
    const item = byId.get(row.item_id);
    const next = item ? followKey(item, row.answer) : undefined;
    if (next === undefined || next === row.answer) out.push(row);
    else {
      changed = true;
      if (next !== null) out.push({ ...row, answer: next });
    }
  }
  return { rows: out, changed };
}

/** Editor problems from the saved keys: an option that was the key has been removed. */
export function keyFollowProblems(
  items: readonly EditorItem[],
  keys: Readonly<Record<string, string>>,
): EditorProblem[] {
  const out: EditorProblem[] = [];
  for (const item of items) {
    const answer = keys[item.original_id];
    if (answer && followKey(item, answer) === null)
      out.push({
        item_id: item.original_id,
        level: "warning",
        message: `Option ${answer} was the answer key and was removed, so the key is cleared. Save, then pick a new key in Answer keys before publishing.`,
      });
  }
  return out;
}

/**
 * Shown on the editor (not only as a toast) when a save moved options but the
 * answer keys could not follow them; it stays until the keys are saved again.
 */
export const KEYS_NOT_FOLLOWED =
  "The questions were saved, but the answer keys didn't follow the moved options, so some keys may point at the wrong option. Check Answer keys and save them before publishing.";

/**
 * Why Publish is refused right now, or null when it may be pressed. Unsaved
 * changes come first, then answer keys that may point at the wrong option,
 * then editor problems that block publishing.
 */
export function publishBlock(state: {
  dirty: boolean;
  keysNotFollowed: boolean;
  problems: readonly EditorProblem[];
}): string | null {
  if (state.dirty) return "Save the draft first.";
  if (state.keysNotFollowed) return "Check and save the answer keys first.";
  if (blocking(state.problems)) return "Fix the problems listed on the questions first.";
  return null;
}

/** The items as the server takes them (editor-only fields removed). */
export function itemsForSave(items: readonly EditorItem[]): EditorItem[] {
  return items.map((item) => ({
    ...item,
    choices: item.choices.map(({ origin: _origin, uid: _uid, ...choice }) => choice),
  }));
}

export function nextItemId(existing: readonly { original_id: string }[]): string {
  const taken = new Set(existing.map((item) => item.original_id));
  let index = existing.length + 1;
  while (taken.has(`Q${index}`)) index += 1;
  return `Q${index}`;
}

export function nextPassageId(existing: readonly Passage[]): string {
  const taken = new Set(existing.map((passage) => passage.id));
  let index = existing.length + 1;
  while (taken.has(`P${index}`)) index += 1;
  return `P${index}`;
}

// ---- tables -----------------------------------------------------------------

export const blankTable = (columns = 2, rows = 2): TableBlock => ({
  headers: Array.from({ length: columns }, () => ""),
  rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => "")),
});

export function addColumn(table: TableBlock): TableBlock {
  if (table.headers.length >= TABLE_MAX_COLUMNS) return table;
  return { headers: [...table.headers, ""], rows: table.rows.map((row) => [...row, ""]) };
}

export function removeColumn(table: TableBlock, index: number): TableBlock {
  if (table.headers.length <= 1) return table;
  return {
    headers: table.headers.filter((_, column) => column !== index),
    rows: table.rows.map((row) => row.filter((_, column) => column !== index)),
  };
}

export function addRow(table: TableBlock): TableBlock {
  if (table.rows.length >= TABLE_MAX_ROWS) return table;
  return { ...table, rows: [...table.rows, table.headers.map(() => "")] };
}

export const removeRow = (table: TableBlock, index: number): TableBlock => ({
  ...table,
  rows: table.rows.filter((_, row) => row !== index),
});

/** row -1 edits the header row. */
export function setCell(table: TableBlock, row: number, column: number, value: string): TableBlock {
  if (row < 0)
    return {
      ...table,
      headers: table.headers.map((cell, index) => (index === column ? value : cell)),
    };
  return {
    ...table,
    rows: table.rows.map((cells, index) =>
      index === row ? cells.map((cell, at) => (at === column ? value : cell)) : cells,
    ),
  };
}

export function tableProblems(table: TableBlock, label = "Table"): string[] {
  const problems: string[] = [];
  const columns = table.headers.length;
  if (columns < 1) problems.push(`${label} needs at least one column.`);
  if (columns > TABLE_MAX_COLUMNS)
    problems.push(`${label} has more than ${TABLE_MAX_COLUMNS} columns.`);
  if (table.rows.length > TABLE_MAX_ROWS)
    problems.push(`${label} has more than ${TABLE_MAX_ROWS} rows.`);
  if (table.rows.some((row) => row.length !== columns))
    problems.push(`${label} has a row with a different number of cells than the header.`);
  if ([...table.headers, ...table.rows.flat()].some((cell) => cell.length > TABLE_MAX_CELL))
    problems.push(`${label} has a cell longer than ${TABLE_MAX_CELL} characters.`);
  return problems;
}

// ---- validation ---------------------------------------------------------------

export type EditorProblem = {
  item_id: string | null;
  level: "error" | "warning";
  message: string;
};

/**
 * An option nobody could read: no text, no picture of its own and no question
 * picture that could show it. Mirrors bank_rules.option_uncovered.
 */
export const optionUncovered = (item: EditorItem, choice: EditorChoice): boolean =>
  !choice.text.trim() && !choice.stimulus_asset_id && !item.stimulus_asset_id;

export function itemProblems(
  item: EditorItem,
  languages: readonly string[],
  passages: readonly Passage[],
): EditorProblem[] {
  const out: EditorProblem[] = [];
  const error = (message: string) =>
    out.push({ item_id: item.original_id, level: "error", message });
  const warn = (message: string) =>
    out.push({ item_id: item.original_id, level: "warning", message });
  const arabic = languages.includes("ar");

  if (!item.original_id.trim()) error("Give the question an ID.");
  if (!item.prompt.trim()) error("Write the question in English.");
  if (arabic && !item.prompt_ar.trim()) warn("The Arabic question is empty.");

  if (item.kind === "single_choice") {
    // Mirrors bank_rules.choice_problems so the editor shows publish blockers early.
    const ids = item.choices.map((choice) => choice.id);
    if (item.choices.length < MIN_CHOICES || item.choices.length > MAX_CHOICES)
      error("A question has 2 to 8 options (A to H).");
    else if (ids.some((id, position) => id !== CHOICE_IDS[position]))
      error("Options must be lettered A, B, C … in order.");
    if (new Set(ids).size !== ids.length) error("Two options share the same letter.");
    if (item.choices.some((choice) => optionUncovered(item, choice)))
      error("Options without text need a picture that shows them.");
    item.choices.forEach((choice) => {
      // A letter-only option (no English text) needs no Arabic text either.
      if (arabic && choice.text.trim() && !choice.text_ar.trim())
        warn(`Option ${choice.id} has no Arabic text.`);
    });
  }

  if (item.kind === "scale") {
    const min = item.scale_min ?? NaN;
    const max = item.scale_max ?? NaN;
    if (
      !(Number.isInteger(min) && Number.isInteger(max)) ||
      min < SCALE_MIN ||
      max > SCALE_MAX ||
      min >= max
    )
      error(`The scale must run between ${SCALE_MIN} and ${SCALE_MAX}, low end first.`);
    const labels = item.scale_labels;
    if (labelsEveryPoint(labels)) {
      // Spec 021: mirrors the publish rule (every point labelled, or only the ends).
      pointLabelProblems(labels, pointCount(item.scale_min, item.scale_max), arabic).forEach(
        (problem) => (problem.level === "error" ? error : warn)(problem.message),
      );
    } else {
      if (!labels?.min.trim() || !labels?.max.trim())
        error('Name both scale ends in words (for example "Never" and "Always").');
      if (arabic && (!labels?.min_ar.trim() || !labels?.max_ar.trim()))
        warn("The Arabic scale end labels are empty.");
    }
  }

  if (item.passage_id && !passages.some((passage) => passage.id === item.passage_id))
    error("This question points to a passage that no longer exists.");

  if (item.table) tableProblems(item.table).forEach(error);
  if (item.table_ar) tableProblems(item.table_ar, "Arabic table").forEach(error);
  return out;
}

export function draftProblems(
  items: readonly EditorItem[],
  passages: readonly Passage[],
  languages: readonly string[],
): EditorProblem[] {
  const out: EditorProblem[] = [];
  if (items.length === 0)
    out.push({ item_id: null, level: "error", message: "Add at least one question." });
  if (items.length > MAX_ITEMS)
    out.push({
      item_id: null,
      level: "error",
      message: `A test holds at most ${MAX_ITEMS} questions.`,
    });
  const seen = new Set<string>();
  for (const item of items) {
    if (item.original_id && seen.has(item.original_id))
      out.push({
        item_id: item.original_id,
        level: "error",
        message: `ID ${item.original_id} is used twice.`,
      });
    seen.add(item.original_id);
    out.push(...itemProblems(item, languages, passages));
  }
  passages.forEach((passage) => {
    if (!passage.text.trim())
      out.push({
        item_id: null,
        level: "error",
        message: `Passage ${passage.id} has no English text.`,
      });
  });
  return out;
}

export const blocking = (problems: readonly EditorProblem[]) =>
  problems.some((problem) => problem.level === "error");

/** Fill missing optional fields the server may omit so the editor stays controlled. */
export function normalizeItem(
  raw: Partial<EditorItem> & { original_id: string; kind: ItemKind },
): EditorItem {
  const base = blankItem(raw.kind, []);
  return {
    ...base,
    ...raw,
    prompt: raw.prompt ?? "",
    prompt_ar: raw.prompt_ar ?? "",
    section: raw.section ?? "",
    choices: (raw.choices ?? base.choices).map((choice) => ({
      ...choice,
      text: choice.text ?? "",
      text_ar: choice.text_ar ?? "",
      stimulus_asset_id: choice.stimulus_asset_id ?? null,
      uid: choice.uid ?? choiceUid(),
    })),
    scale_labels:
      raw.kind === "scale"
        ? { min: "", max: "", min_ar: "", max_ar: "", ...(raw.scale_labels ?? {}) }
        : (raw.scale_labels ?? null),
    allow_na: raw.allow_na ?? false,
    passage_id: raw.passage_id ?? null,
    table: raw.table ?? null,
    table_ar: raw.table_ar ?? null,
    stimulus_asset_id: raw.stimulus_asset_id ?? null,
  };
}
