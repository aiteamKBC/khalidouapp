import { OperationTimeoutError, withOperationTimeout } from "./promiseTimeout.ts";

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
