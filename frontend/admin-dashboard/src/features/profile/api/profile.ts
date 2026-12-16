// Spec 022 Profile adapters. Portal calls pass the portal token explicitly;
// admin calls use the signed-in admin session.
import { apiDownload, apiFetch, apiFile } from "@/api/client";
import type {
  CorrectionCreate,
  Profile,
  ProfileCorrection,
  ProfileUpdate,
  QueueItem,
} from "../model/profile";

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export const portalProfile = (token: string, signal?: AbortSignal) =>
  apiFetch<Profile>("/employee-portal/profile", { signal }, token);

export const updatePortalProfile = (token: string, body: ProfileUpdate) =>
  apiFetch<Profile>("/employee-portal/profile", json("PATCH", body), token);

export const requestPortalCorrection = (token: string, body: CorrectionCreate) =>
  apiFetch<ProfileCorrection>("/employee-portal/profile/corrections", json("POST", body), token);

export const adminEmployeeProfile = (employeeId: string, signal?: AbortSignal) =>
  apiFetch<Profile>(`/employees/${encodeURIComponent(employeeId)}/profile`, { signal });

export const peopleQueue = (signal?: AbortSignal) =>
  apiFetch<QueueItem[]>("/people/queue", { signal });

export const markCorrectionDone = (id: string, hrNote: string | null) =>
  apiFetch<ProfileCorrection>(
    `/employees/profile-corrections/${encodeURIComponent(id)}`,
    json("PATCH", { status: "done", hr_note: hrNote }),
  );

/**
 * Downloads a document by its server `download_path` (an API path): with the
 * portal token for the employee, with the admin session otherwise. The file
 * name comes from the server when it sends one.
 */
export async function downloadDocument(path: string, fallbackName: string, token?: string) {
  let blob: Blob;
  let name = fallbackName;
  if (token) blob = await apiFile(path, undefined, token);
  else {
    const file = await apiDownload(path, { timeoutMs: 180_000 });
    blob = file.blob;
    const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(
      file.contentDisposition ?? "",
    );
    if (match) name = decodeURIComponent(match[1] ?? match[2] ?? "") || fallbackName;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
