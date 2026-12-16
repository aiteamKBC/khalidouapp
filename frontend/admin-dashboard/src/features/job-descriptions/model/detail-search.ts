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
