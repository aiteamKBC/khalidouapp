// Spec 013 shared HTTP helpers. Admin calls use the signed-in admin session;
// employee-portal calls pass the portal token explicitly (tokenOverride).
// The exam station has its own client (api/station.ts) and never uses these.
export { apiDownload, apiFetch, apiFetchWithMeta, withQuery, ApiClientError } from "@/api/client";

export const jsonBody = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
