import { ApiClientError, apiFetch } from "@/api/client";
import { HouseError } from "../model/types";
import { portalManagerToken } from "./portal-manager";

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
const token = () => portalManagerToken() ?? undefined;
const translated = (error: unknown) =>
  error instanceof ApiClientError ? new HouseRequestError(error) : error;

export async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw translated(error);
  }
}
export const get = <T>(path: string, signal?: AbortSignal) =>
  guarded(() => apiFetch<T>(`${PREFIX}${path}`, { signal }, token()));
export const send = <T>(
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
) =>
  guarded(() =>
    apiFetch<T>(
      `${PREFIX}${path}`,
      { method, body: body === undefined ? undefined : JSON.stringify(body) },
      token(),
    ),
  );
/** Files over a slow line need longer than the usual 30 seconds: at least five minutes, and more for more. */
export function upload<T>(path: string, body: FormData): Promise<T> {
  let bytes = 0;
  body.forEach((value) => {
    if (typeof value !== "string") bytes += value.size;
  });
  return guarded(() =>
    apiFetch<T>(`${PREFIX}${path}`, { method: "POST", body }, token(), {
      timeoutMs: Math.max(5 * 60_000, bytes / 150),
    }),
  );
}
export const part = encodeURIComponent;
