// Spec 019 Overview statistics (contracts.md section 2). Thin transport only.
import type { OverviewFilters, OverviewStats } from "../model/overview";
import { apiFetch, withQuery } from "./http";

export const getOverviewStats = (filters: OverviewFilters, signal?: AbortSignal) =>
  apiFetch<OverviewStats>(withQuery("/assessments/overview/stats", filters), { signal });
