// Spec 020 part 3: corrections to a released result (HR only). Thin transport only.

import type {
  CorrectionHistoryRow,
  CorrectionInput,
  CorrectionView,
  RemarkPreview,
} from "../model/corrections";
import { apiFetch, jsonBody } from "./http";

const attempt = (attemptId: string) => `/assessments/attempts/${encodeURIComponent(attemptId)}`;

export const getCorrection = (attemptId: string, signal?: AbortSignal) =>
  apiFetch<CorrectionView>(`${attempt(attemptId)}/correction`, { signal });

export const saveCorrection = (attemptId: string, body: CorrectionInput) =>
  apiFetch<CorrectionView>(`${attempt(attemptId)}/corrections`, jsonBody("POST", body));

export const listCorrections = (attemptId: string, signal?: AbortSignal) =>
  apiFetch<CorrectionHistoryRow[]>(`${attempt(attemptId)}/corrections`, { signal });

export const previewRemark = (attemptId: string) =>
  apiFetch<RemarkPreview>(`${attempt(attemptId)}/remark/preview`, jsonBody("POST", {}));

export const applyRemark = (
  attemptId: string,
  body: { expected_revision: number; reason: string; preview_hash: string },
) => apiFetch<CorrectionView>(`${attempt(attemptId)}/remark`, jsonBody("POST", body));
