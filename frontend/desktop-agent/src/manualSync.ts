import { OperationTimeoutError, withOperationTimeout } from "./promiseTimeout.ts";

export type ManualSyncFailure = {
  deviceId: string | null;
  lastServerContactAt: string | null;
  message: string;
};

export function manualSyncFailureRecovered(failure: ManualSyncFailure, current: {
  enrolled: boolean;
  deviceId: string | null;
  responsive: boolean;
  syncState: string | undefined;
  lastServerContactAt: string | null;
}): boolean {
  if (!current.enrolled || current.deviceId !== failure.deviceId) return true;
  if (!current.responsive || current.syncState !== "synced") return false;
  const confirmedAt = Date.parse(current.lastServerContactAt ?? "");
  const previousAt = Date.parse(failure.lastServerContactAt ?? "");
  return Number.isFinite(confirmedAt) && (!Number.isFinite(previousAt) || confirmedAt > previousAt);
}

/** The renderer deadline releases the button; it does not cancel an IPC upload. */
export async function requestManualSync<T>(options: {
  sync: () => Promise<unknown>;
  status: () => Promise<T>;
  timeoutMs: number;
  statusTimeoutMs?: number;
}): Promise<{ continuing: boolean; status: T }> {
  let continuing = false;
  try {
    await withOperationTimeout(options.sync(), options.timeoutMs);
  } catch (error) {
    if (!(error instanceof OperationTimeoutError)) throw error;
    continuing = true;
  }
  // Confirm the runtime is still responsive before describing a long-running
  // upload as continuing. A hung status read remains a real error.
  const status = await withOperationTimeout(options.status(), options.statusTimeoutMs ?? 5_000);
  return { continuing, status };
}
