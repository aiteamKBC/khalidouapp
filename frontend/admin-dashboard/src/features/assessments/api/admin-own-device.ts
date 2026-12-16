// Spec 022 admin endpoints: company switch, request windows, editor note.
// Thin transport only (backend/app/api/v1/assessments_exam.py).
import type { ExamRequest } from "../model/contracts";
import type { AssessmentSettings, TrackerReadiness } from "../model/own-device";
import { apiFetch, jsonBody } from "./http";

const base = "/assessments";

export const getAssessmentSettings = (signal?: AbortSignal) =>
  apiFetch<AssessmentSettings>(`${base}/settings`, { signal });

export const putAssessmentSettings = (body: { own_device_exams: boolean }) =>
  apiFetch<AssessmentSettings>(`${base}/settings`, jsonBody("PUT", body));

export const setRequestAvailability = (
  requestId: string,
  body: { available_from: string | null; available_until: string | null },
) =>
  apiFetch<ExamRequest>(
    `${base}/exam-requests/${encodeURIComponent(requestId)}/availability`,
    jsonBody("PUT", body),
  );

export const getTrackerReadiness = (instrumentId: string, signal?: AbortSignal) =>
  apiFetch<TrackerReadiness>(
    `${base}/tests/${encodeURIComponent(instrumentId)}/tracker-readiness`,
    { signal },
  );
