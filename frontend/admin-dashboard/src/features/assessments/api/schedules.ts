// Spec 024 phase 1 endpoints (specs/024-questionnaires/contracts.md section 1).
import type {
  Schedule,
  ScheduleAddTestsBody,
  ScheduleCalendar,
  ScheduleCreateBody,
  SchedulePreview,
  SchedulePreviewBody,
  ScheduleSaveResult,
  SchedulesList,
  ScheduleStatus,
  ScheduleUpdateBody,
} from "../model/schedules";
import { apiFetch, jsonBody, withQuery } from "./http";

const base = "/assessments/schedules";
const one = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const listSchedules = (signal?: AbortSignal) => apiFetch<SchedulesList>(base, { signal });

export const previewSchedule = (body: SchedulePreviewBody, signal?: AbortSignal) =>
  apiFetch<SchedulePreview>(`${base}/preview`, { ...jsonBody("POST", body), signal });

/** The same request_key never makes a second schedule. */
export const createSchedule = (body: ScheduleCreateBody) =>
  apiFetch<ScheduleSaveResult>(base, jsonBody("POST", body));

export const updateSchedule = (id: string, body: ScheduleUpdateBody) =>
  apiFetch<Schedule>(one(id), jsonBody("PUT", body));

export const addScheduleTests = (id: string, body: ScheduleAddTestsBody) =>
  apiFetch<ScheduleSaveResult>(`${one(id)}/tests`, jsonBody("POST", body));

/** Ends the test's rule; answers stay. */
export const removeScheduleTest = (id: string, instrumentId: string, expected_revision: number) =>
  apiFetch<Schedule>(
    `${one(id)}/tests/${encodeURIComponent(instrumentId)}/remove`,
    jsonBody("POST", { expected_revision }),
  );

export const changeScheduleStatus = (
  id: string,
  status: ScheduleStatus,
  expected_revision: number,
) => apiFetch<Schedule>(`${one(id)}/status`, jsonBody("POST", { status, expected_revision }));

export const getScheduleCalendar = (month: string, signal?: AbortSignal) =>
  apiFetch<ScheduleCalendar>(withQuery(`${base}/calendar`, { month }), { signal });
