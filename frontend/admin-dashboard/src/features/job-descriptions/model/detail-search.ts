// Spec 022: URL state of one job description: the version shown and whether
// a draft shows its editor or the employee's preview. Pure.

import { compact, uuidOrNothing } from "../../assessments/model/list-search.ts";

export type DetailMode = "edit" | "preview";
export type DetailSearch = { v?: string; mode?: DetailMode };

export function parseDetailSearch(raw: Record<string, unknown>): DetailSearch {
  return compact<DetailSearch>({
    v: uuidOrNothing(raw.v),
    mode: raw.mode === "preview" ? "preview" : undefined,
  });
}

/** URL state of "Create job description": the employee it is for. */
export type CreateSearch = { employee?: string };

export function parseCreateSearch(raw: Record<string, unknown>): CreateSearch {
  return compact<CreateSearch>({ employee: uuidOrNothing(raw.employee) });
}

/**
 * True when an in-app navigation keeps the same draft open (only Edit/Preview
 * changes), so unsaved edits are not at risk. Anything else (another version
 * with ?v=, Back, the sidebar) asks before leaving a dirty draft.
 */
export function staysOnDraft(
  current: { pathname: string },
  next: { pathname: string; search: Record<string, unknown> },
  draftId: string,
): boolean {
  if (next.pathname !== current.pathname) return false;
  const v = typeof next.search.v === "string" ? next.search.v : undefined;
  return v === undefined || v === draftId;
}
