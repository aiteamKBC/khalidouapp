import { legacyQueueBatch, bindVerifiedLegacyQueue } from "./localDb.js";
import { resolveSyncOwnership } from "./agentApi.js";
import { syncOwnerKey, type SyncContext } from "./syncIdentity.js";
import { trackingElapsedMs } from "./trackingClock.js";

let legacyCursor = 0;
let legacyCursorOwner: string | null = null;
let legacyRetryAt = 0;
let legacySweepMatched = false;
const LEGACY_RECHECK_DELAY_MS = 5 * 60_000;
const uuidReference =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/** Ask only for ownership proof; no old image or event payload leaves the PC. */
export async function reconcileLegacySyncOwnership(
  context: SyncContext,
  stillCurrent: () => boolean,
  options: { force?: boolean } = {},
) {
  const key = syncOwnerKey(context.owner);
  if (legacyCursorOwner !== key) {
    legacyCursor = 0;
    legacyCursorOwner = key;
    legacyRetryAt = 0;
    legacySweepMatched = false;
  }
  // Old unprovable records cannot monopolize every live delivery pass forever.
  // A changed sign-in or explicit Sync now always gets a fresh check.
  if (options.force) legacyRetryAt = 0;
  if (trackingElapsedMs() < legacyRetryAt) return;
  const batch = legacyQueueBatch(legacyCursor);
  const size = Math.max(
    batch.events.length,
    batch.screenshots.length,
    batch.sessions.length,
  );
  const sessionIds = new Set<string>();
  for (const row of batch.events) {
    const id = /^\/agent\/sessions\/([^/]+)\//.exec(row.endpoint)?.[1];
    if (id && uuidReference.test(id)) sessionIds.add(id);
  }
  for (const row of batch.sessions) {
    const id = row.serverSessionId || row.sessionId;
    if (uuidReference.test(id)) sessionIds.add(id);
  }
  for (const row of batch.screenshots) {
    try {
      const id = JSON.parse(row.metadataJson).sessionId;
      if (typeof id === "string" && uuidReference.test(id)) sessionIds.add(id);
    } catch {
      /* Retain malformed metadata for review. */
    }
  }
  const screenshotIds = batch.screenshots
    .map((row) => row.screenshotId)
    .filter((id) => uuidReference.test(id));
  if (sessionIds.size || screenshotIds.length) {
    try {
      const proof = await resolveSyncOwnership(
        [...sessionIds],
        screenshotIds,
        context,
      );
      if (!stillCurrent()) return;
      const bound = bindVerifiedLegacyQueue(batch, proof, context.owner);
      legacySweepMatched ||= bound > 0;
    } catch {
      // Offline/older-server failures leave every unowned record intact. New,
      // owner-bound work may still sync during the remainder of the pass.
      if (stillCurrent()) legacyRetryAt = trackingElapsedMs() + 30_000;
      return;
    }
  }
  if (!stillCurrent()) return;
  if (size >= 30) {
    legacyCursor += 30;
  } else {
    legacyCursor = 0;
    legacyRetryAt = legacySweepMatched ? 0 : trackingElapsedMs() + LEGACY_RECHECK_DELAY_MS;
    legacySweepMatched = false;
  }
}
