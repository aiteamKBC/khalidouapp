// Spec 024 phases 3, 5 and 6: company insights, team analysis and the month
// report. HR and General Admin only (the server refuses everyone else).
import type {
  CompanyInsights,
  InsightAction,
  InsightActionInput,
  Lang,
  MonthReadingResult,
  Period,
  Reading,
  Variant,
} from "../model/questionnaire-insights";
import type { SurveyActionUpdateInput } from "../model/admin-types";
import type { TeamAnalysis, TeamReadingResult } from "../model/team-analysis";
import { downloadFile } from "./downloads";
import { apiFetch, jsonBody, withQuery } from "./http";

const base = "/assessments/company-insights";
const team = "/assessments/team-analysis";

export const getCompanyInsights = (
  params: { period?: Period; compare?: Period | "none"; variant: Variant },
  signal?: AbortSignal,
) => apiFetch<CompanyInsights>(withQuery(base, params), { signal });

export const listInsightActions = (period: Period, signal?: AbortSignal) =>
  apiFetch<InsightAction[]>(withQuery(`${base}/actions`, { period }), { signal });

export const createInsightAction = (body: InsightActionInput) =>
  apiFetch<InsightAction>(`${base}/actions`, jsonBody("POST", body));

export const updateInsightAction = (id: string, body: SurveyActionUpdateInput) =>
  apiFetch<InsightAction>(`${base}/actions/${encodeURIComponent(id)}`, jsonBody("PATCH", body));

export const getMonthReading = (
  params: { period: Period; team_id?: string; language: Lang },
  signal?: AbortSignal,
) => apiFetch<Reading<MonthReadingResult>>(withQuery(`${base}/reading`, params), { signal });

export const requestMonthReading = (body: {
  period: Period;
  compare: Period | null;
  team_id: string | null;
  language: Lang;
}) => apiFetch<Reading<MonthReadingResult>>(`${base}/reading`, jsonBody("POST", body));

export const downloadMonthReport = (period: Period, language: Lang, named = false) =>
  downloadFile(
    withQuery(`${base}/${named ? "report-with-names" : "report"}.pdf`, { period, language }),
    `khaliduo-questionnaires-${period}${named ? "-with-names" : ""}.pdf`,
  );

export const getTeamAnalysis = (
  params: { team_id?: string; other_team_id?: string; period?: Period },
  signal?: AbortSignal,
) => apiFetch<TeamAnalysis>(withQuery(team, params), { signal });

export const getTeamReading = (
  params: { team_id: string; period: Period; language: Lang },
  signal?: AbortSignal,
) => apiFetch<Reading<TeamReadingResult>>(withQuery(`${team}/reading`, params), { signal });

export const requestTeamReading = (body: { team_id: string; period: Period; language: Lang }) =>
  apiFetch<Reading<TeamReadingResult>>(`${team}/reading`, jsonBody("POST", body));
