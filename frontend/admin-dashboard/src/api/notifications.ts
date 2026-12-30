import { mapNotice, type BackendNotice, type Notice } from "@/lib/notices";
import { apiFetch } from "./client";

export async function listNotifications(signal?: AbortSignal): Promise<Notice[]> {
  return (await apiFetch<BackendNotice[]>("/notifications", { signal })).map(mapNotice);
}

export async function readNotification(id: string): Promise<void> {
  await apiFetch(`/notifications/${id}/read`, { method: "PATCH" });
}

export async function readAllNotifications(): Promise<void> {
  await apiFetch("/notifications/read-all", { method: "POST" });
}
