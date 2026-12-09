export const MIB = 1024 * 1024;
export const STORAGE_WARNING_BYTES = 1024 * MIB;
export const SCREENSHOT_OUTBOX_LIMIT_BYTES = 512 * MIB;
export const MIN_TRACKING_RESERVE_BYTES = 512 * MIB;

export type StorageSnapshot = {
  freeBytes: number | null;
  outboxBytes: number;
  databaseBytes: number;
  checked: boolean;
};
export type StorageHealth = {
  state: "ok" | "warning" | "paused" | "unavailable";
  label: string;
  detail: string;
  freeBytes: number | null;
  outboxBytes: number;
};

// Presentation/admission only: never deletes evidence or changes credited time.
export function screenshotStorageHealth(snapshot: StorageSnapshot, incomingBytes = 0): StorageHealth {
  const base = { freeBytes: snapshot.freeBytes, outboxBytes: snapshot.outboxBytes };
  if (!snapshot.checked || snapshot.freeBytes === null) return {
    ...base, state: "unavailable", label: "Screenshot storage could not be checked",
    detail: "New screenshots are paused; existing uploads keep retrying. Check disk access and the work-saving status.",
  };
  // Atomic SQLite replacement needs room for a complete additional snapshot.
  const reserve = Math.max(MIN_TRACKING_RESERVE_BYTES, snapshot.databaseBytes * 2 + 32 * MIB);
  if (snapshot.freeBytes - incomingBytes < reserve) return {
    ...base, state: "paused", label: "Screenshots paused: low disk space",
    detail: "Free disk space to resume screenshots automatically. Existing captures are retained; space is reserved for work records.",
  };
  if (snapshot.outboxBytes + incomingBytes > SCREENSHOT_OUTBOX_LIMIT_BYTES) return {
    ...base, state: "paused", label: "Screenshots paused: upload backlog",
    detail: "The local screenshot queue reached its storage limit. Existing captures will keep retrying; new captures resume when space is available.",
  };
  if (snapshot.freeBytes < STORAGE_WARNING_BYTES) return {
    ...base, state: "warning", label: "Disk space is running low",
    detail: "Free disk space soon. Screenshot capture pauses before the reserved work-record space is used.",
  };
  return { ...base, state: "ok", label: "Storage available", detail: "" };
}

export function updateDownloadFits(freeBytes: number, installerBytes: number): boolean {
  return Number.isFinite(freeBytes) && freeBytes >= Math.max(
    STORAGE_WARNING_BYTES, installerBytes * 3 + MIN_TRACKING_RESERVE_BYTES,
  );
}
