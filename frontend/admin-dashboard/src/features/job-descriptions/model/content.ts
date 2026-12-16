// Spec 022: the job description editor as pure operations (add, remove,
// move sections and items, switch a section between a list and text) and
// the limits the server enforces (contracts.md section 5). Every operation
// returns a new value. Tested in job-descriptions.test.ts.

import type { DraftInput, JdContent, JdListSection, JdSection, JdTextSection } from "./types";

export const LIMITS = {
  title: 200,
  department: 200,
  item: 1000,
  text: 5000,
  sections: 30,
  items: 60,
  comment: { min: 10, max: 2000 },
  whatChanged: 2000,
} as const;

export const isListSection = (section: JdSection): section is JdListSection =>
  Array.isArray((section as JdListSection).items);

/** Moves one entry by `delta` places (-1 up, +1 down); out of range leaves the list as it was. */
export function move<T>(list: readonly T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const [entry] = next.splice(index, 1);
  next.splice(target, 0, entry);
  return next;
}

export const removeAt = <T>(list: readonly T[], index: number): T[] =>
  list.filter((_, position) => position !== index);

export function insertAt<T>(list: readonly T[], index: number, entry: T): T[] {
  const next = [...list];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, entry);
  return next;
}

export const emptyListSection = (): JdListSection => ({
  heading: "",
  list_label: null,
  items: [""],
});
export const emptyTextSection = (): JdTextSection => ({ heading: "", text: "" });

export function emptyContent(acknowledgement = ""): JdContent {
  return {
    details: {},
    note: null,
    role_purpose: null,
    sections: [],
    outputs_and_performance_indicators: null,
    skills: null,
    effective_date_text: null,
    acknowledgement_text: acknowledgement,
  };
}

const withSections = (content: JdContent, sections: JdSection[]): JdContent => ({
  ...content,
  sections,
});

export const addSection = (content: JdContent, kind: "list" | "text", at?: number) =>
  content.sections.length >= LIMITS.sections
    ? content
    : withSections(
        content,
        insertAt(
          content.sections,
          at ?? content.sections.length,
          kind === "list" ? emptyListSection() : emptyTextSection(),
        ),
      );

export const removeSection = (content: JdContent, index: number) =>
  withSections(content, removeAt(content.sections, index));

export const moveSection = (content: JdContent, index: number, delta: number) =>
  withSections(content, move(content.sections, index, delta));

export function updateSection(content: JdContent, index: number, section: JdSection): JdContent {
  return withSections(
    content,
    content.sections.map((current, position) => (position === index ? section : current)),
  );
}

/** List to text joins the items one per line; text to list splits the lines. Nothing is lost. */
export function switchSectionKind(section: JdSection): JdSection {
  if (isListSection(section))
    return {
      heading: section.heading,
      text: section.items.filter((item) => item.trim()).join("\n"),
    };
  const items = section.text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);
  return { heading: section.heading, list_label: null, items: items.length ? items : [""] };
}

function mapItems(
  content: JdContent,
  sectionIndex: number,
  change: (items: string[]) => string[],
): JdContent {
  const section = content.sections[sectionIndex];
  if (!section || !isListSection(section)) return content;
  return updateSection(content, sectionIndex, { ...section, items: change(section.items) });
}

export const addItem = (content: JdContent, sectionIndex: number, at?: number) =>
  mapItems(content, sectionIndex, (items) =>
    items.length >= LIMITS.items ? items : insertAt(items, at ?? items.length, ""),
  );

export const removeItem = (content: JdContent, sectionIndex: number, itemIndex: number) =>
  mapItems(content, sectionIndex, (items) => removeAt(items, itemIndex));

export const moveItem = (
  content: JdContent,
  sectionIndex: number,
  itemIndex: number,
  delta: number,
) => mapItems(content, sectionIndex, (items) => move(items, itemIndex, delta));

export const setItem = (
  content: JdContent,
  sectionIndex: number,
  itemIndex: number,
  text: string,
) =>
  mapItems(content, sectionIndex, (items) =>
    items.map((item, position) => (position === itemIndex ? text : item)),
  );

// ---- validation ---------------------------------------------------------------------

export type CommentProblem = "short" | "long" | null;

/** Employee comments (request changes / request an edit): 10 to 2,000 characters, trimmed. */
export function commentProblem(text: string): CommentProblem {
  const length = text.trim().length;
  if (length < LIMITS.comment.min) return "short";
  if (length > LIMITS.comment.max) return "long";
  return null;
}

export type DraftProblem =
  | { field: "job_title"; problem: "required" | "long" }
  | { field: "department"; problem: "long" }
  | { field: "acknowledgement_text"; problem: "required" | "long" }
  | { field: "text"; key: string; problem: "long" }
  | { field: "sections"; problem: "too_many" }
  | { field: "heading"; section: number; problem: "required" | "long" }
  | { field: "items"; section: number; problem: "too_many" | "empty" }
  | { field: "item"; section: number; item: number; problem: "long" }
  | { field: "section_text"; section: number; problem: "required" | "long" }
  | { field: "what_changed"; problem: "required" | "long" };

const TEXT_FIELDS = [
  "note",
  "role_purpose",
  "outputs_and_performance_indicators",
  "skills",
  "effective_date_text",
] as const;

/**
 * Everything the server would refuse, as a list. `forSend` adds what only
 * sending needs ("What changed" after an earlier version or a request).
 */
export function draftProblems(
  draft: DraftInput,
  options: { forSend?: boolean; whatChangedRequired?: boolean } = {},
): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const title = draft.job_title.trim();
  if (!title) problems.push({ field: "job_title", problem: "required" });
  else if (title.length > LIMITS.title) problems.push({ field: "job_title", problem: "long" });
  if ((draft.department ?? "").trim().length > LIMITS.department)
    problems.push({ field: "department", problem: "long" });
  const content = draft.content;
  const ack = content.acknowledgement_text.trim();
  if (options.forSend && !ack)
    problems.push({ field: "acknowledgement_text", problem: "required" });
  if (ack.length > LIMITS.text) problems.push({ field: "acknowledgement_text", problem: "long" });
  for (const key of TEXT_FIELDS)
    if ((content[key] ?? "").length > LIMITS.text)
      problems.push({ field: "text", key, problem: "long" });
  for (const [key, value] of Object.entries(content.details))
    if ((value ?? "").length > LIMITS.title) problems.push({ field: "text", key, problem: "long" });
  if (content.sections.length > LIMITS.sections)
    problems.push({ field: "sections", problem: "too_many" });
  content.sections.forEach((section, index) => {
    const heading = section.heading.trim();
    if (!heading) problems.push({ field: "heading", section: index, problem: "required" });
    else if (heading.length > LIMITS.title)
      problems.push({ field: "heading", section: index, problem: "long" });
    if (isListSection(section)) {
      const filled = section.items.filter((item) => item.trim());
      if (section.items.length > LIMITS.items)
        problems.push({ field: "items", section: index, problem: "too_many" });
      if (options.forSend && filled.length === 0)
        problems.push({ field: "items", section: index, problem: "empty" });
      section.items.forEach((item, itemIndex) => {
        if (item.length > LIMITS.item)
          problems.push({ field: "item", section: index, item: itemIndex, problem: "long" });
      });
    } else {
      if (options.forSend && !section.text.trim())
        problems.push({ field: "section_text", section: index, problem: "required" });
      if (section.text.length > LIMITS.text)
        problems.push({ field: "section_text", section: index, problem: "long" });
    }
  });
  const whatChanged = (draft.what_changed ?? "").trim();
  if (options.forSend && options.whatChangedRequired && !whatChanged)
    problems.push({ field: "what_changed", problem: "required" });
  if (whatChanged.length > LIMITS.whatChanged)
    problems.push({ field: "what_changed", problem: "long" });
  return problems;
}

/** What is saved: trimmed text, empty list items dropped, empty optional fields as null. */
export function cleanDraft(draft: DraftInput): DraftInput {
  const blank = (value: string | null | undefined) => {
    const clean = (value ?? "").trim();
    return clean ? clean : null;
  };
  const details = Object.fromEntries(
    Object.entries(draft.content.details)
      .map(([key, value]) => [key, blank(value)])
      .filter(([, value]) => value !== null),
  );
  return {
    ...draft,
    job_title: draft.job_title.trim(),
    department: blank(draft.department),
    what_changed: blank(draft.what_changed),
    content: {
      details,
      note: blank(draft.content.note),
      role_purpose: blank(draft.content.role_purpose),
      sections: draft.content.sections.map((section) =>
        isListSection(section)
          ? {
              heading: section.heading.trim(),
              list_label: blank(section.list_label),
              items: section.items.map((item) => item.trim()).filter(Boolean),
            }
          : { heading: section.heading.trim(), text: section.text.trim() },
      ),
      outputs_and_performance_indicators: blank(draft.content.outputs_and_performance_indicators),
      skills: blank(draft.content.skills),
      effective_date_text: blank(draft.content.effective_date_text),
      acknowledgement_text: draft.content.acknowledgement_text.trim(),
    },
  };
}

export function draftFromVersion(version: {
  job_title: string;
  department: string | null;
  language: DraftInput["language"];
  effective_date: string | null;
  content: JdContent;
  update_job_title: boolean;
  what_changed: string | null;
}): DraftInput {
  return {
    job_title: version.job_title,
    department: version.department,
    language: version.language,
    effective_date: version.effective_date,
    content: version.content,
    update_job_title: version.update_job_title,
    what_changed: version.what_changed,
  };
}

/** Same saved value (after cleaning), so "unsaved changes" ignores stray spaces. */
export const sameDraft = (a: DraftInput, b: DraftInput) =>
  JSON.stringify(cleanDraft(a)) === JSON.stringify(cleanDraft(b));
