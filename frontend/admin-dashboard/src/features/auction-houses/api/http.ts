import { ApiClientError, apiFetch } from "@/api/client";
import { HouseError } from "../model/types";

export const PREFIX = "/auction-houses";

/** Keeps the HTTP status, which the shared retry rule reads. */
export class HouseRequestError extends HouseError {
  readonly status: number;
  constructor(error: ApiClientError) {
    super(error.code, error.message, error.details ?? {});
    this.name = "HouseRequestError";
    this.status = error.status;
  }
}
const translated = (error: unknown) => (error instanceof ApiClientError ? new HouseRequestError(error) : error);

export async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw translated(error);
  }
}
export const get = <T>(path: string, signal?: AbortSignal) => guarded(() => apiFetch<T>(`${PREFIX}${path}`, { signal }));
export const send = <T>(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown) =>
  guarded(() => apiFetch<T>(`${PREFIX}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
export const part = encodeURIComponent;
