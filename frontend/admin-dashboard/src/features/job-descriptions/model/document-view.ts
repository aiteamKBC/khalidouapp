// Spec 022: what the job description document shows, as one view model for
// the HR preview, the employee page and the comparison. Every text is a list
// of pieces: without a previous version they are all "same"; with one, the
// pieces mark what was added and removed. The renderer
// (components/JobDescriptionDocument.tsx) draws only this, so the HR preview
// and the employee's page cannot differ. Pure; tested in diff.test.ts.

import { displayLocale } from "../../../lib/display-dates.ts";
import { isListSection } from "./content.ts";
import {
  changed,
  diffLines,
  diffSequence,
  diffWords,
  headingKey,
  plain,
  similar,
  type Seg,
} from "./diff.ts";
import { DETAIL_KEYS } from "./types.ts";
import type { DetailKey, DocLanguage, JdDocument, JdSection } from "./types";

export type BlockKind = "same" | "add" | "del" | "change";

export type DocItem = {
  kind: BlockKind;
  segs: Seg[];
  /**
   * The item's number in the version shown (1, 2, 3... per section, as the
   * handbook numbers its duties). A removed item is not in that version, so it
   * has none and does not use one up.
   */
  number: number | null;
};

/** Numbers a section's items in the version shown; removed items get none. */
export function numberItems(items: Omit<DocItem, "number">[]): DocItem[] {
  let next = 0;
  return items.map((item) => ({
    ...item,
    number: item.kind === "del" ? null : (next += 1),
  }));
}

export type DocSection = {
  kind: BlockKind;
  heading: Seg[];
  listLabel: Seg[];
  /** A list section's items (null for a text section). */
  items: DocItem[] | null;
  /** A text section's text, one entry per paragraph (null for a list section). */
  text: Seg[] | null;
};

export type TextField =
  | "note"
  | "role_purpose"
  | "outputs_and_performance_indicators"
  | "skills"
  | "effective_date_text"
  | "acknowledgement_text";

export type DocView = {
  language: DocLanguage;
  dir: "ltr" | "rtl";
  title: Seg[];
  department: Seg[];
  effectiveDate: Seg[];
  details: { key: DetailKey; value: Seg[] }[];
  fields: Record<TextField, Seg[]>;
  sections: DocSection[];
  /** True when a comparison found any difference. */
  changed: boolean;
};

const TEXT_FIELDS: TextField[] = [
  "note",
  "role_purpose",
  "outputs_and_performance_indicators",
  "skills",
  "effective_date_text",
  "acknowledgement_text",
];

const text = (value: string | null | undefined) => value ?? "";

const pieces = (
  before: string | null | undefined,
  after: string | null | undefined,
  compare: boolean,
) => (compare ? diffWords(text(before), text(after)) : plain(after));

const fieldOf = (doc: JdDocument, key: TextField) => doc.content[key] ?? "";

function plainSection(section: JdSection, kind: BlockKind = "same"): DocSection {
  const mark = (value: string): Seg[] =>
    kind === "add" || kind === "del" ? (value ? [{ kind, text: value }] : []) : plain(value);
  if (isListSection(section))
    return {
      kind,
      heading: mark(section.heading),
      listLabel: mark(section.list_label ?? ""),
      items: numberItems(
        section.items
          .filter((item) => item.trim())
          .map((item) => ({ kind: kind === "change" ? "same" : kind, segs: mark(item) })),
      ),
      text: null,
    };
  return {
    kind,
    heading: mark(section.heading),
    listLabel: [],
    items: null,
    text: mark(section.text),
  };
}

function compareSections(before: JdSection, after: JdSection): DocSection {
  const heading = diffWords(before.heading, after.heading);
  if (isListSection(after)) {
    const oldItems = isListSection(before)
      ? before.items.filter((item) => item.trim())
      : before.text.split(/\r?\n/).filter((line) => line.trim());
    const items: DocItem[] = numberItems(
      diffLines(
        oldItems,
        after.items.filter((item) => item.trim()),
      ).map((line) =>
        line.kind === "change"
          ? { kind: "change" as const, segs: diffWords(line.before, line.after) }
          : { kind: line.kind, segs: [{ kind: line.kind, text: line.text }] },
      ),
    );
    const listLabel = diffWords(
      isListSection(before) ? text(before.list_label) : "",
      text(after.list_label),
    );
    const any =
      changed(heading) || changed(listLabel) || items.some((item) => item.kind !== "same");
    return { kind: any ? "change" : "same", heading, listLabel, items, text: null };
  }
  const oldText = isListSection(before) ? before.items.join("\n") : before.text;
  const body = diffWords(oldText, after.text);
  return {
    kind: changed(heading) || changed(body) ? "change" : "same",
    heading,
    listLabel: [],
    items: null,
    text: body,
  };
}

/** Sections in the new order; removed ones stay where they were, marked removed. */
function sectionDiff(before: JdSection[], after: JdSection[]): DocSection[] {
  const ops = diffSequence(
    before,
    after,
    (a, b) => headingKey(a.heading) === headingKey(b.heading),
  );
  const out: DocSection[] = [];
  let index = 0;
  let oldAt = 0;
  let newAt = 0;
  while (index < ops.length) {
    if (ops[index].kind === "same") {
      out.push(compareSections(before[oldAt], after[newAt]));
      oldAt += 1;
      newAt += 1;
      index += 1;
      continue;
    }
    const dels: JdSection[] = [];
    const adds: JdSection[] = [];
    while (index < ops.length && ops[index].kind === "del") {
      dels.push(before[oldAt++]);
      index += 1;
    }
    while (index < ops.length && ops[index].kind === "add") {
      adds.push(after[newAt++]);
      index += 1;
    }
    // A renamed section in the same place (headings sharing words) is one changed section.
    for (let k = 0; k < Math.max(dels.length, adds.length); k += 1) {
      const old = dels[k];
      const fresh = adds[k];
      if (old && fresh && similar(old.heading, fresh.heading))
        out.push(compareSections(old, fresh));
      else {
        if (old) out.push(plainSection(old, "del"));
        if (fresh) out.push(plainSection(fresh, "add"));
      }
    }
  }
  return out;
}

/** "2026-09-01" as "1 September 2026" in the document's language (Western digits). */
export function formatEffectiveDate(value: string | null, language: JdDocument["language"]) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const day = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(day.getTime())) return value;
  return new Intl.DateTimeFormat(displayLocale(language), {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(day);
}

/**
 * The view of `doc`; with `previous`, the differences from it are marked.
 */
export function documentView(doc: JdDocument, previous?: JdDocument | null): DocView {
  const compare = Boolean(previous);
  const before = previous ?? doc;
  const details = DETAIL_KEYS.map((key) => ({
    key,
    value: pieces(before.content.details[key], doc.content.details[key], compare),
  })).filter((detail) => detail.value.length > 0);
  const fields = Object.fromEntries(
    TEXT_FIELDS.map((key) => [key, pieces(fieldOf(before, key), fieldOf(doc, key), compare)]),
  ) as Record<TextField, Seg[]>;

  const sections = compare
    ? sectionDiff(before.content.sections, doc.content.sections)
    : doc.content.sections.map((section) => plainSection(section));

  const title = pieces(before.job_title, doc.job_title, compare);
  const department = pieces(before.department, doc.department, compare);
  const effectiveDate = pieces(
    formatEffectiveDate(before.effective_date, doc.language),
    formatEffectiveDate(doc.effective_date, doc.language),
    compare,
  );
  const anyChange =
    compare &&
    (changed(title) ||
      changed(department) ||
      changed(effectiveDate) ||
      details.some((detail) => changed(detail.value)) ||
      Object.values(fields).some(changed) ||
      sections.some((section) => section.kind !== "same"));
  return {
    language: doc.language,
    dir: doc.language === "ar" ? "rtl" : "ltr",
    title,
    department,
    effectiveDate,
    details,
    fields,
    sections,
    changed: anyChange,
  };
}

/** Section headings, for the "which section" picker on a request. */
export const sectionHeadings = (doc: JdDocument) =>
  doc.content.sections.map((section) => section.heading.trim()).filter(Boolean);
