import type { TrackingSyncSnapshot } from "./trackingHealth.js";
import type { ScreenshotCleanupEvidence } from "./screenshotRetention.js";

export type SyncStorageEvidence = {
  database_ready: boolean;
  pending_events: number;
  pending_screenshots: number;
  pending_sessions: number;
  retained_records: number;
  screenshot_cleanup?: ScreenshotCleanupEvidence;
};

/** Operational counts only; these never participate in work-time accounting. */
export function syncStorageEvidence(
  snapshot: TrackingSyncSnapshot,
  cleanup?: ScreenshotCleanupEvidence | null,
): SyncStorageEvidence {
  return {
    database_ready: snapshot.databaseReady,
    pending_events: snapshot.pendingEvents,
    pending_screenshots: snapshot.pendingScreenshots,
    pending_sessions: snapshot.pendingSessions,
    retained_records: snapshot.retainedRecords ?? 0,
    ...(cleanup ? { screenshot_cleanup: cleanup } : {}),
  };
}
