// Spec 022 Profile adapters. Portal calls pass the portal token explicitly;
// admin calls use the signed-in admin session.
import { apiFetch } from "@/api/client";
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
