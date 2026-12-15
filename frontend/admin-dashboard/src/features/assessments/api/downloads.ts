// Spec 016: download a protected file (report PDF / HTML) and save it under the
// server's file name. The token and its refresh come from the shared client.
import { apiDownload, withQuery } from "@/api/client";
import { fileNameFromDisposition, safeFileName } from "../model/downloads";

/** Fetch `path` with the admin session and save it; returns the name it was saved as. */
export async function downloadFile(
  path: string,
  fallbackName: string,
  signal?: AbortSignal,
): Promise<string> {
  const { blob, contentDisposition } = await apiDownload(path, { signal });
  const name =
    fileNameFromDisposition(contentDisposition) ?? (safeFileName(fallbackName) || "download");
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke later: some browsers read the blob after click() returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

export type ReportFormat = "pdf" | "html";

/** GET /assessments/survey/windows/{id}/report/download: the survey insights file. */
export function downloadSurveyReport(
  input: { windowId: string; period: string; format: ReportFormat; teamId?: string | null },
  signal?: AbortSignal,
) {
  const path = withQuery(
    `/assessments/survey/windows/${encodeURIComponent(input.windowId)}/report/download`,
    { format: input.format, team_id: input.teamId ?? undefined },
  );
  return downloadFile(path, `Survey insights - ${input.period}.${input.format}`, signal);
}
