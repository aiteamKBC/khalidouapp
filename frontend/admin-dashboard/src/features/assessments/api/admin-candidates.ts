// Spec 014 admin candidate endpoints (contracts.md section 3). Thin transport only.
//
// createCandidate and issueCandidatePassword return a password once (spec 015:
// the candidate code is gone). Callers hold it in component state only: never in the query
// cache, storage, the URL or a log.

import type { Paged } from "../model/contracts";
import type {
  CandidateCreate,
  CandidateCreated,
  CandidateDetail,
  CandidateExamOption,
  CandidateListStatus,
  CandidateOutcome,
  CandidateRow,
  CandidateSecret,
} from "../model/candidates";
import type { CandidatePatch } from "../model/candidate-view";
import { pageMeta } from "./admin-exams";
import { apiFetch, apiFetchWithMeta, jsonBody, withQuery } from "./http";

const base = "/assessments/candidates";
const one = (id: string) => `${base}/${encodeURIComponent(id)}`;

export type CandidateListParams = {
  status: CandidateListStatus;
  search?: string;
  /** Spec 019: applied team, created date range and sort. */
  team_id?: string;
  date_from?: string;
  date_to?: string;
  sort?: string;
  direction?: "asc" | "desc";
  page: number;
  page_size: number;
};

export async function listCandidates(
  params: CandidateListParams,
  signal?: AbortSignal,
): Promise<Paged<CandidateRow>> {
  const { data, meta } = await apiFetchWithMeta<CandidateRow[]>(withQuery(base, params), {
    signal,
  });
  const rows = Array.isArray(data) ? data : [];
  return { data: rows, meta: pageMeta(meta, params.page_size, rows.length) };
}

export const listCandidateExamOptions = (search: string, signal?: AbortSignal) =>
  apiFetch<CandidateExamOption[]>(withQuery(`${base}/exam-options`, { search }), { signal });

export const getCandidate = (id: string, signal?: AbortSignal) =>
  apiFetch<CandidateDetail>(one(id), { signal });

/** Returns the temporary password once. */
export const createCandidate = (body: CandidateCreate) =>
  apiFetch<CandidateCreated>(base, jsonBody("POST", body));

export const updateCandidate = (id: string, body: CandidatePatch) =>
  apiFetch<CandidateDetail>(one(id), jsonBody("PATCH", body));

export const addCandidateExams = (
  id: string,
  body: { instrument_ids: string[]; expected_revision: number; request_key: string },
) => apiFetch<CandidateDetail>(`${one(id)}/exams`, jsonBody("POST", body));

export const removeCandidateExam = (id: string, requestId: string, expected_revision: number) =>
  apiFetch<CandidateDetail>(
    withQuery(`${one(id)}/exams/${encodeURIComponent(requestId)}`, { expected_revision }),
    { method: "DELETE" },
  );

/**
 * "Reset password": returns a new temporary password once. The old one stops
 * working at once and the candidate's open exam sessions end (spec 015).
 */
export const issueCandidatePassword = (id: string, expected_revision: number) =>
  apiFetch<CandidateSecret>(`${one(id)}/password`, jsonBody("POST", { expected_revision }));

export const extendCandidate = (id: string, days: number, expected_revision: number) =>
  apiFetch<CandidateDetail>(`${one(id)}/extend`, jsonBody("POST", { days, expected_revision }));

export type HiredResult = { employee_id: string; invitation_sent: boolean };

export const recordCandidateOutcome = (
  id: string,
  outcome: CandidateOutcome,
  expected_revision: number,
) =>
  apiFetch<HiredResult | CandidateDetail>(
    `${one(id)}/outcome`,
    jsonBody("POST", { outcome, expected_revision }),
  );

/**
 * contracts.md names `confirm` without saying body or query, so both carry the
 * candidate's stored name (the server ignores whichever it does not read).
 */
export const deleteCandidate = (id: string, confirm: string) =>
  apiFetch<null>(withQuery(one(id), { confirm }), jsonBody("DELETE", { confirm }));
