// Spec 022: a small word and line diff for job descriptions. The employee
// sees what changed since the version he last saw: lists are compared item
// by item (an item that changed shows its changed words), text by words.
// Longest common subsequence, bounded so a huge text cannot stall the page.
// Pure; tested in diff.test.ts.

export type SegKind = "same" | "add" | "del";
export type Seg = { kind: SegKind; text: string };

/** Above this many cells the diff gives up on detail and shows old then new. */
const MAX_CELLS = 250_000;

type Op<T> = { kind: SegKind; value: T };

/** LCS edit script from `a` to `b` (deletions before additions in a changed run). */
export function diffSequence<T>(
  a: readonly T[],
  b: readonly T[],
  same: (x: T, y: T) => boolean = Object.is,
): Op<T>[] {
  // Common head and tail first: most edits are small.
  let start = 0;
  while (start < a.length && start < b.length && same(a[start], b[start])) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && same(a[endA - 1], b[endB - 1])) {
    endA -= 1;
    endB -= 1;
  }
  const head: Op<T>[] = a.slice(0, start).map((value) => ({ kind: "same", value }));
  const tail: Op<T>[] = a.slice(endA).map((value) => ({ kind: "same", value }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  let middle: Op<T>[];
  if (midA.length === 0) middle = midB.map((value) => ({ kind: "add", value }));
  else if (midB.length === 0) middle = midA.map((value) => ({ kind: "del", value }));
  else if (midA.length * midB.length > MAX_CELLS)
    middle = [
      ...midA.map((value): Op<T> => ({ kind: "del", value })),
      ...midB.map((value): Op<T> => ({ kind: "add", value })),
    ];
  else middle = lcs(midA, midB, same);
  return [...head, ...middle, ...tail];
}

function lcs<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): Op<T>[] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      table[i * cols + j] = same(a[i], b[j])
        ? table[(i + 1) * cols + j + 1] + 1
        : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
  const ops: Op<T>[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (same(a[i], b[j])) {
      ops.push({ kind: "same", value: a[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
      ops.push({ kind: "del", value: a[i] });
      i += 1;
    } else {
      ops.push({ kind: "add", value: b[j] });
      j += 1;
    }
  }
  while (i < a.length) ops.push({ kind: "del", value: a[i++] });
  while (j < b.length) ops.push({ kind: "add", value: b[j++] });
  return groupRuns(ops);
}

/** Inside each changed run, every deletion comes before the additions (reads as "old, then new"). */
function groupRuns<T>(ops: Op<T>[]): Op<T>[] {
  const out: Op<T>[] = [];
  let dels: Op<T>[] = [];
  let adds: Op<T>[] = [];
  const flush = () => {
    out.push(...dels, ...adds);
    dels = [];
    adds = [];
  };
  for (const op of ops) {
    if (op.kind === "same") {
      flush();
      out.push(op);
    } else (op.kind === "del" ? dels : adds).push(op);
  }
  flush();
  return out;
}

/** Words and the spaces between them, so joining the tokens gives the text back. */
export const tokens = (text: string) => text.split(/(\s+)/).filter((token) => token.length > 0);

/** Joins neighbouring tokens of the same kind; spaces between two changes join the change. */
function merge(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const seg of segs) {
    const last = out[out.length - 1];
    if (last && last.kind === seg.kind) last.text += seg.text;
    else out.push({ ...seg });
  }
  return out;
}

/** Word diff of two texts. Equal texts give one "same" piece; empty pieces are left out. */
export function diffWords(before: string, after: string): Seg[] {
  if (before === after) return after ? [{ kind: "same", text: after }] : [];
  const ops = diffSequence(tokens(before), tokens(after));
  // A lone space kept between two changes belongs to the change, so the old
  // words and the new words each read as one phrase.
  const spread: Op<string>[] = ops.flatMap((op, index) => {
    const prev = ops[index - 1];
    const next = ops[index + 1];
    if (
      op.kind === "same" &&
      /^\s+$/.test(op.value) &&
      prev &&
      next &&
      prev.kind !== "same" &&
      next.kind !== "same"
    )
      return [
        { kind: "del", value: op.value },
        { kind: "add", value: op.value },
      ];
    return [op];
  });
  return merge(groupRuns(spread).map((op) => ({ kind: op.kind, text: op.value })));
}

export const plain = (text: string | null | undefined): Seg[] =>
  text ? [{ kind: "same", text }] : [];

export const changed = (segs: readonly Seg[]) => segs.some((seg) => seg.kind !== "same");

export type LineChange =
  | { kind: "same"; text: string }
  | { kind: "add"; text: string }
  | { kind: "del"; text: string }
  | { kind: "change"; before: string; after: string };

/**
 * Line (item) diff. A deleted item directly followed by an added one is one
 * "change" (shown as a word diff) when they share enough words; otherwise
 * they stay a separate removal and addition.
 */
export function diffLines(before: readonly string[], after: readonly string[]): LineChange[] {
  const ops = diffSequence(before, after);
  const out: LineChange[] = [];
  let index = 0;
  while (index < ops.length) {
    const op = ops[index];
    if (op.kind === "same") {
      out.push({ kind: "same", text: op.value });
      index += 1;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    while (index < ops.length && ops[index].kind === "del") dels.push(ops[index++].value);
    while (index < ops.length && ops[index].kind === "add") adds.push(ops[index++].value);
    const pairs = Math.min(dels.length, adds.length);
    for (let k = 0; k < Math.max(dels.length, adds.length); k += 1) {
      if (k < pairs && similar(dels[k], adds[k]))
        out.push({ kind: "change", before: dels[k], after: adds[k] });
      else {
        if (k < dels.length) out.push({ kind: "del", text: dels[k] });
        if (k < adds.length) out.push({ kind: "add", text: adds[k] });
      }
    }
  }
  return out;
}

/** At least a third of the words in common: worth showing as an edited line. */
export function similar(a: string, b: string): boolean {
  const left = a.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const right = b.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (left.length === 0 || right.length === 0) return false;
  const common = diffSequence(left, right).filter((op) => op.kind === "same").length;
  return common * 3 >= Math.max(left.length, right.length);
}

/** Section headings match when they read the same, ignoring case and spaces. */
export const headingKey = (heading: string) =>
  heading.trim().replace(/\s+/g, " ").toLocaleLowerCase();
