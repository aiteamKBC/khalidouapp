import fs from "node:fs/promises";
import path from "node:path";

export const SCREENSHOT_RETENTION_DAYS = 30;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const IMAGE = /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.(jpg|webp)(\.metadata\.json)?$/i;

export type ScreenshotRetentionRow = {
  rowId: number; screenshotId: string; metadataJson: string; filePath: string;
};
export type ScreenshotCleanupEvidence = {
  retention_days: 30; checked_at: string; removed_screenshots: number;
  removed_bytes: number; removed_queue_rows: number; failures: number;
  unknown_age: number; complete: boolean;
};
type RetentionOptions = {
  directories: string[];
  readRows: (after: number, limit: number) => ScreenshotRetentionRow[];
  retireRows: (ids: string[]) => number;
  isInFlight: (id: string) => boolean;
};

function captureTime(metadata: unknown): number | null {
  if (!metadata || typeof metadata !== "object") return null;
  const value = (metadata as { capturedAt?: unknown }).capturedAt;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}
function metadataTime(json: string): number | null {
  try { const parsed = JSON.parse(json); return captureTime(parsed.metadata ?? parsed); }
  catch { return null; }
}

/** Global privacy expiry applies to images from every sign-in, never to work rows. */
export function createScreenshotRetention(options: RetentionOptions) {
  let rowCursor = 0;
  const directoryCursors = new Map<string, number>();
  let active: Promise<ScreenshotCleanupEvidence | null> | null = null;
  const totals = { screenshots: 0, bytes: 0, rows: 0 };

  async function sweep(nowMs: number, trustedClock: boolean): Promise<ScreenshotCleanupEvidence | null> {
    if (!trustedClock || !Number.isFinite(nowMs)) return null;
    const cutoff = nowMs - MAX_AGE_MS;
    const report: ScreenshotCleanupEvidence = { retention_days: 30, checked_at: new Date(nowMs).toISOString(),
      removed_screenshots: 0, removed_bytes: 0, removed_queue_rows: 0, failures: 0, unknown_age: 0, complete: rowCursor === 0 };
    const roots: string[] = [];
    for (const directory of options.directories) {
      try {
        const info = await fs.lstat(directory);
        if (info.isSymbolicLink() || !info.isDirectory()) { report.failures++; continue; }
        roots.push(path.resolve(directory));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") roots.push(path.resolve(directory));
        else report.failures++;
      }
    }
    const processed = new Set<string>();
    const removedIds: string[] = [];

    async function expire(filePath: string, id: string, rowMetadata?: string): Promise<boolean> {
      if (options.isInFlight(id)) { report.complete = false; return false; }
      const resolved = path.resolve(filePath);
      const root = roots.find((candidate) => path.dirname(resolved) === candidate);
      const match = IMAGE.exec(path.basename(resolved));
      if (!root || !match || match[1].toLowerCase() !== id.toLowerCase() || match[3]) { report.failures++; return false; }
      const manifest = `${resolved}.metadata.json`;
      let imageInfo: Awaited<ReturnType<typeof fs.lstat>> | null = null;
      let manifestInfo: Awaited<ReturnType<typeof fs.lstat>> | null = null;
      let age = rowMetadata ? metadataTime(rowMetadata) : null;
      try {
        try { imageInfo = await fs.lstat(resolved); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        try { manifestInfo = await fs.lstat(manifest); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        if ((imageInfo && (!imageInfo.isFile() || imageInfo.isSymbolicLink())) ||
            (manifestInfo && (!manifestInfo.isFile() || manifestInfo.isSymbolicLink()))) { report.failures++; return false; }
        if (manifestInfo && manifestInfo.size <= 128 * 1024) {
          const savedTime = metadataTime(await fs.readFile(manifest, "utf8"));
          if (savedTime !== null) age = age === null ? savedTime : Math.max(age, savedTime);
        }
        if (age === null) {
          const times = [imageInfo?.mtimeMs, manifestInfo?.mtimeMs].filter((v): v is number => v !== undefined && Number.isFinite(v));
          age = times.length ? Math.max(...times) : null;
        }
        if (age === null) { report.unknown_age++; return false; }
        if (age >= cutoff) return false;
        if (options.isInFlight(id)) { report.complete = false; return false; }
        // Bytes first, then manifest, then the caller retires the exact queue row.
        // A locked file or failed DB save remains retryable on the next sweep.
        if (imageInfo) { await fs.unlink(resolved); report.removed_screenshots++; report.removed_bytes += imageInfo.size; }
        if (manifestInfo) { await fs.unlink(manifest); report.removed_bytes += manifestInfo.size; }
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        report.failures++;
        return false;
      }
    }

    const rows = options.readRows(rowCursor, 500);
    for (const row of rows) {
      processed.add(path.resolve(row.filePath));
      if (await expire(row.filePath, row.screenshotId, row.metadataJson)) removedIds.push(row.screenshotId);
    }
    rowCursor = rows.length === 500 ? rows[rows.length - 1].rowId : 0;
    if (rowCursor) report.complete = false;
    if (removedIds.length) {
      try { report.removed_queue_rows = options.retireRows(removedIds); }
      catch { report.failures++; }
    }

    // Also inspect orphaned captures and the known legacy app's image folder.
    // Rotate bounded slices so fresh files cannot starve older entries forever.
    for (const root of roots) {
      const offset = directoryCursors.get(root) ?? 0;
      if (offset) report.complete = false;
      let index = 0, inspected = 0, exhausted = true;
      let directory: Awaited<ReturnType<typeof fs.opendir>>;
      try { directory = await fs.opendir(root); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") report.failures++; continue; }
      for await (const entry of directory) {
        index++;
        if (index <= offset) continue;
        inspected++;
        const match = IMAGE.exec(entry.name);
        if (match) {
          const name = match[3] ? entry.name.slice(0, -".metadata.json".length) : entry.name;
          const file = path.join(root, name);
          if (!processed.has(file)) { processed.add(file); await expire(file, match[1]); }
        }
        if (inspected >= 500) { exhausted = false; report.complete = false; break; }
      }
      directoryCursors.set(root, exhausted ? 0 : index);
    }
    totals.screenshots += report.removed_screenshots;
    totals.bytes += report.removed_bytes;
    totals.rows += report.removed_queue_rows;
    report.removed_screenshots = totals.screenshots;
    report.removed_bytes = totals.bytes;
    report.removed_queue_rows = totals.rows;
    report.complete &&= report.failures === 0 && report.unknown_age === 0;
    return report;
  }
  return {
    run(nowMs: number, trustedClock: boolean) {
      if (!active) active = sweep(nowMs, trustedClock).finally(() => { active = null; });
      return active;
    },
  };
}
