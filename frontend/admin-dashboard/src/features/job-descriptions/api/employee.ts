// Spec 022 section 5: the employee's own job description in the portal. Every
// call passes the portal token explicitly; the admin session is never used.

import { apiFetch, apiFile } from "@/api/client";
import { safeFileName } from "../../assessments/model/downloads";
import { normaliseEmployeeJd } from "../model/normalise";

const base = "/employee-portal/job-description";
const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
const id = (value: string) => encodeURIComponent(value);

export const myJobDescription = async (token: string, signal?: AbortSignal) =>
  normaliseEmployeeJd(await apiFetch<unknown>(base, { signal }, token));

/** `contentHash` is the text he read; the server answers 409 JD_CHANGED if it changed since. */
export const approve = (token: string, versionId: string, contentHash: string | null) =>
  apiFetch<unknown>(
    `${base}/versions/${id(versionId)}/approve`,
    json("POST", contentHash ? { content_hash: contentHash } : {}),
    token,
  );

export const requestChanges = (
  token: string,
  versionId: string,
  body: { comment: string; section?: string },
) =>
  apiFetch<unknown>(`${base}/versions/${id(versionId)}/request-changes`, json("POST", body), token);

export const requestEdit = (token: string, body: { comment: string; section?: string }) =>
  apiFetch<unknown>(`${base}/request-edit`, json("POST", body), token);

export async function downloadPdf(token: string, versionId: string, name: string) {
  const blob = await apiFile(`${base}/versions/${id(versionId)}/pdf`, undefined, token);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFileName(name) || "Job description"}.pdf`;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
