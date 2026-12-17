// Spec 022: compare a sent job description with the version the employee saw
// before, for the highlighted comparison. Sections match by heading (case and
// spacing ignored); list items match by their exact text. Pure, no imports.
//
// List items are numbered (1, 2, 3...) per section, as in the handbook, so an
// employee can ask about "duty 4". Only the current version's items carry a
// number; removed items are shown struck through, without one.

type Section = { heading: string; list_label?: string | null; items?: string[]; text?: string };
type Content = {
  sections?: Section[] | null;
  role_purpose?: string | null;
  outputs_and_performance_indicators?: string | null;
  skills?: string | null;
  note?: string | null;
} | null | undefined;

/** `number`: the item's position in the current version's list, from 1. */
export type ComparedItem = { text: string; added: boolean; number: number };

export type ComparedSection = {
  heading: string;
  listLabel: string | null;
  isNew: boolean;
  /** List sections. */
  items: ComparedItem[];
  removedItems: string[];
  /** Text sections. */
  text: string | null;
  previousText: string | null;
  textChanged: boolean;
};

export type ComparedField = { value: string | null; previous: string | null; changed: boolean };

export type JdComparison = {
  sections: ComparedSection[];
  removedSections: string[];
  rolePurpose: ComparedField;
  outputs: ComparedField;
  skills: ComparedField;
  note: ComparedField;
  hasChanges: boolean;
};

const key = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const norm = (value: string | null | undefined) => (typeof value === "string" && value.trim() ? value.trim() : null);

function field(current: string | null | undefined, previous: string | null | undefined, comparing: boolean): ComparedField {
  const value = norm(current);
  const before = norm(previous);
  return { value, previous: comparing ? before : null, changed: comparing && value !== before };
}

/** `previous` null = nothing to compare with: nothing is marked as changed. */
export function compareJobDescriptions(current: Content, previous: Content): JdComparison {
  const comparing = Boolean(previous);
  const currentSections = Array.isArray(current?.sections) ? current.sections : [];
  const previousSections = Array.isArray(previous?.sections) ? previous.sections : [];
  const previousByHeading = new Map(previousSections.map((section) => [key(section.heading ?? ""), section]));
  const seen = new Set<string>();

  const sections: ComparedSection[] = currentSections.map((section) => {
    const heading = section.heading ?? "";
    const before = previousByHeading.get(key(heading));
    seen.add(key(heading));
    const isNew = comparing && !before;
    const items = Array.isArray(section.items) ? section.items : null;
    if (items) {
      const beforeItems = new Set((before?.items ?? []).map((item) => item.trim()));
      const currentItems = new Set(items.map((item) => item.trim()));
      return {
        heading,
        listLabel: section.list_label ?? null,
        isNew,
        items: items.map((text, index) => ({ text, added: comparing && !beforeItems.has(text.trim()), number: index + 1 })),
        removedItems: comparing ? (before?.items ?? []).filter((item) => !currentItems.has(item.trim())) : [],
        text: null,
        previousText: null,
        textChanged: false,
      };
    }
    const text = norm(section.text);
    const previousText = before ? norm(before.text ?? (before.items ? before.items.join("\n") : null)) : null;
    return {
      heading,
      listLabel: null,
      isNew,
      items: [],
      removedItems: [],
      text,
      previousText: comparing && !isNew ? previousText : null,
      textChanged: comparing && !isNew && text !== previousText,
    };
  });

  const removedSections = comparing
    ? previousSections.filter((section) => !seen.has(key(section.heading ?? ""))).map((section) => section.heading)
    : [];

  const rolePurpose = field(current?.role_purpose, previous?.role_purpose, comparing);
  const outputs = field(current?.outputs_and_performance_indicators, previous?.outputs_and_performance_indicators, comparing);
  const skills = field(current?.skills, previous?.skills, comparing);
  const note = field(current?.note, previous?.note, comparing);

  const hasChanges =
    removedSections.length > 0 ||
    [rolePurpose, outputs, skills, note].some((value) => value.changed) ||
    sections.some(
      (section) => section.isNew || section.textChanged || section.removedItems.length > 0 || section.items.some((item) => item.added),
    );

  return { sections, removedSections, rolePurpose, outputs, skills, note, hasChanges };
}
