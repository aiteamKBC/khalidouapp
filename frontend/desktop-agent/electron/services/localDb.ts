import { trackingNowMs, trackingNowDate } from "./trackingClock.js";
import electronMain from 'electron/main';
import initSqlJs, { type Database } from 'sql.js';
import log from 'electron-log/main';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { orderedDuePendingEvents } from './pendingEventOrdering.js';
import type { TrackingSyncSnapshot } from './trackingHealth.js';
import { writeDurableFile } from './durableFile.js';
import { activeSyncOwner, syncOwnerKey, type SyncOwner } from './syncIdentity.js';

const { app } = electronMain;

type SqlValue = string | number | null;

export type PendingEvent = {
  id: string;
  method: string;
  endpoint: string;
  payloadJson: string;
  attempts: number;
};

export type PendingScreenshot = {
  screenshotId: string;
  metadataJson: string;
  filePath: string;
  attempts: number;
};

export type LocalTrackingSession = {
  sessionId: string;
  deviceId: string;
  startedAt: string;
  endedAt: string | null;
  status: string;
  activeSeconds: number;
  idleSeconds: number;
  lastCheckpointAt: string;
};

export type LocalTrackingEvent = {
  id: string;
  localSessionId: string;
  eventType: string;
  eventTimestamp: string;
  payloadJson: string;
};

let database: Database | null = null;
let persistenceHealthy = false;
let pendingSyncListener: (() => void) | null = null;

export function setPendingSyncListener(listener: (() => void) | null) {
  pendingSyncListener = listener;
}

function dbPath() {
  return path.join(app.getPath('userData'), 'offline.sqlite');
}

function locateSqlWasm(file: string) {
  const candidates = [
    path.join(app.getAppPath(), 'node_modules', 'sql.js', 'dist', file),
    path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
}

function persist() {
  if (!database) {
    return;
  }
  // A row in the in-memory database is not proof of a successful disk save.
  // Only the final atomic rename restores this read-only health signal.
  persistenceHealthy = false;
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  // Write to a temp file, flush it to disk, then atomically rename over the
  // real database. fs.writeFileSync truncates the target first, so an
  // interrupted write (power loss, forced kill) would leave offline.sqlite
  // half-written and unreadable on next launch. Rename on the same volume is
  // atomic, so the on-disk database is always a complete, previously-valid
  // snapshot — never a partial one.
  const target = dbPath();
  const data = Buffer.from(database.export());
  writeDurableFile(target, data);
  persistenceHealthy = true;
}

function rows<T>(sql: string, params: SqlValue[] = []): T[] {
  if (!database) {
    throw new Error('Local database is not initialized.');
  }
  // sql.js 1.14.1 exec() leaks WASM stack space on every call (upstream #630).
  // Frequent queue/status reads exhaust it after days of uptime even with a
  // small, healthy disk file. A short-lived prepared statement avoids that path.
  const statement = database.prepare(sql);
  try {
    statement.bind(params);
    const result: T[] = [];
    while (statement.step()) result.push(statement.getAsObject() as T);
    return result;
  } finally {
    statement.free();
  }
}

function nextAttemptAt(attempts: number, retryDelayMs?: number) {
  const backoffMs = retryDelayMs !== undefined && Number.isFinite(retryDelayMs) && retryDelayMs >= 1_000
    ? retryDelayMs
    : Math.min(5 * 60 * 1000, 10_000 * 2 ** attempts);
  return new Date(trackingNowMs() + backoffMs).toISOString();
}

function ensureColumn(table: string, column: string, definition: string) {
  if (
    rows<{ name: string }>(`pragma table_info(${table})`).some(
      (item) => item.name === column,
    )
  ) {
    return;
  }
  database?.run(`alter table ${table} add column ${column} ${definition}`);
}

export async function initializeLocalDatabase() {
  if (database) {
    return;
  }

  const SQL = await initSqlJs({ locateFile: locateSqlWasm });
  const filePath = dbPath();
  // An older build may have left an uncommitted snapshot. Keep the evidence
  // separate from the last accepted DB instead of silently deleting it.
  const temporaryPath = `${filePath}.tmp`;
  if (fs.existsSync(temporaryPath)) {
    try {
      fs.renameSync(temporaryPath, `${filePath}.uncommitted-${randomUUID()}`);
    } catch (error) {
      log.warn('Uncommitted offline snapshot retained at its original path', error);
    }
  }
  if (fs.existsSync(filePath)) {
    try {
      database = new SQL.Database(fs.readFileSync(filePath));
      // sql.js does not validate the image on construction — a corrupt file
      // (e.g. a half-written one from a pre-atomic build interrupted by power
      // loss) only fails on first access. Force a read of the schema page now
      // so corruption is detected and recovered here, instead of throwing a
      // few lines below during table setup and bricking startup.
      rows('select count(*) from sqlite_master');
    } catch (error) {
      // Discard the unreadable handle, quarantine the file for diagnostics,
      // and start fresh so the agent still boots and can resume tracking.
      try {
        database?.close();
      } catch {
        // Nothing actionable if the corrupt handle cannot be closed.
      }
      database = null;
      const quarantinePath = `${filePath}.corrupt-${trackingNowMs()}`;
      try {
        fs.renameSync(filePath, quarantinePath);
        log.error(
          `Offline database was corrupt; quarantined to ${quarantinePath} and reinitialized.`,
          error,
        );
      } catch (renameError) {
        log.error(
          'Offline database was corrupt and could not be quarantined; reinitializing.',
          renameError,
        );
      }
      database = new SQL.Database();
    }
  } else {
    database = new SQL.Database();
  }

  database.run(`
    create table if not exists device_identity (
      key text primary key,
      value text not null
    );
    create table if not exists local_sessions (
      session_id text primary key,
      started_at text not null,
      ended_at text,
      status text not null,
      active_seconds integer not null default 0,
      idle_seconds integer not null default 0
    );
    create table if not exists local_session_events (
      id text primary key,
      local_session_id text not null,
      event_type text not null,
      event_timestamp text not null,
      payload_json text not null,
      created_at text not null
    );
    create table if not exists pending_events (
      id text primary key,
      method text not null,
      endpoint text not null,
      payload_json text not null,
      idempotency_key text not null,
      status text not null,
      attempts integer not null default 0,
      next_attempt_at text not null,
      created_at text not null,
      updated_at text not null
    );
    create table if not exists pending_screenshots (
      screenshot_id text primary key,
      metadata_json text not null,
      file_path text not null,
      status text not null,
      attempts integer not null default 0,
      next_attempt_at text not null,
      created_at text not null,
      updated_at text not null
    );
    create table if not exists application_settings (
      key text primary key,
      value text not null,
      updated_at text not null
    );
    create table if not exists sync_state (
      key text primary key,
      value text not null,
      updated_at text not null
    );
  `);
  ensureColumn("local_sessions", "device_id", "text");
  // Legacy rows have no provable owner. Retain them until server evidence can
  // establish ownership; never adopt them simply because somebody is signed in.
  ensureColumn("local_sessions", "owner_key", "text");
  ensureColumn("pending_events", "owner_key", "text");
  ensureColumn("pending_screenshots", "owner_key", "text");
  database.run("create index if not exists ix_pending_events_owner on pending_events(owner_key, status, created_at)");
  database.run("create index if not exists ix_pending_screenshots_owner on pending_screenshots(owner_key, status, created_at)");
  ensureColumn("local_sessions", "last_checkpoint_at", "text");
  ensureColumn("local_sessions", "synced_at", "text");
  // Durable recovery baseline: the server session's counters captured the FIRST
  // time this local session was promoted. Reusing it on every retry (instead of
  // re-reading the live server counters, which already include a previous
  // attempt) makes offline recovery idempotent — the backend heartbeat is
  // monotonic/absolute, so submitting baseline+local repeatedly converges.
  ensureColumn("local_sessions", "recovery_baseline_active", "integer");
  ensureColumn("local_sessions", "recovery_baseline_idle", "integer");
  ensureColumn("local_sessions", "server_session_id", "text");
  database.run(
    `create index if not exists ix_local_session_events_session_time
     on local_session_events(local_session_id, event_timestamp, created_at)`,
  );
  const legacyEventRecoveryKey = "pending_event_transient_recovery_v1";
  const legacyEventRecovery = rows<{ value: string }>(
    `select value from sync_state where key = ? limit 1`,
    [legacyEventRecoveryKey],
  )[0];
  if (!legacyEventRecovery) {
    const recoveredAt = trackingNowDate().toISOString();
    // Older agents retired every event after ten failures, even when the API
    // was simply offline. Revive those rows once; definitive 4xx rejections
    // will be quarantined again by the current sync policy.
    database.run(
      `update pending_events
       set status = 'failed', attempts = 0, next_attempt_at = ?, updated_at = ?
       where status = 'dead'`,
      [recoveredAt, recoveredAt],
    );
    database.run(
      `insert into sync_state (key, value, updated_at) values (?, ?, ?)`,
      [legacyEventRecoveryKey, recoveredAt, recoveredAt],
    );
  }
  // Permanently rejected screenshots stay quarantined. Reviving them on every
  // launch created an infinite retry loop and could make an otherwise-online
  // device appear offline because of one historical payload.
  persist();
}

export function createLocalTrackingSession(options: {
  sessionId: string;
  deviceId: string;
  startedAt: string;
  status: string;
}) {
  if (!database) return;
  database.run(
    `insert into local_sessions
      (session_id, device_id, started_at, ended_at, status, active_seconds,
       idle_seconds, last_checkpoint_at, synced_at, owner_key)
     values (?, ?, ?, null, ?, 0, 0, ?, null, ?)`,
    [
      options.sessionId,
      options.deviceId,
      options.startedAt,
      options.status,
      options.startedAt,
      syncOwnerKey(activeSyncOwner()),
    ],
  );
  persist();
}

export function checkpointLocalTrackingSession(options: {
  sessionId: string;
  status: string;
  activeSeconds: number;
  idleSeconds: number;
  checkpointAt?: string;
}) {
  if (!database) return;
  database.run(
    `update local_sessions
     set status = ?, active_seconds = ?, idle_seconds = ?,
         last_checkpoint_at = ?
     where session_id = ? and synced_at is null`,
    [
      options.status,
      Math.max(0, Math.floor(options.activeSeconds)),
      Math.max(0, Math.floor(options.idleSeconds)),
      options.checkpointAt ?? trackingNowDate().toISOString(),
      options.sessionId,
    ],
  );
  persist();
}

export function closeLocalTrackingSession(options: {
  sessionId: string;
  endedAt: string;
  status: string;
  activeSeconds: number;
  idleSeconds: number;
}) {
  if (!database) return;
  database.run(
    `update local_sessions
     set ended_at = ?, status = ?, active_seconds = ?, idle_seconds = ?,
         last_checkpoint_at = ?
     where session_id = ? and synced_at is null`,
    [
      options.endedAt,
      options.status,
      Math.max(0, Math.floor(options.activeSeconds)),
      Math.max(0, Math.floor(options.idleSeconds)),
      options.endedAt,
      options.sessionId,
    ],
  );
  persist();
}

export function getOpenLocalTrackingSession(
  deviceId: string,
): LocalTrackingSession | null {
  return (
    rows<LocalTrackingSession>(
      `select session_id as sessionId, device_id as deviceId,
              started_at as startedAt, ended_at as endedAt, status,
              active_seconds as activeSeconds, idle_seconds as idleSeconds,
              coalesce(last_checkpoint_at, started_at) as lastCheckpointAt
       from local_sessions
       where device_id = ? and owner_key = ? and ended_at is null and synced_at is null
       order by started_at desc, rowid desc
       limit 1`,
      [deviceId, syncOwnerKey(activeSyncOwner())],
    )[0] ?? null
  );
}

export function getPendingLocalTrackingSessions(
  deviceId: string,
): LocalTrackingSession[] {
  return rows<LocalTrackingSession>(
    `select session_id as sessionId, device_id as deviceId,
            started_at as startedAt, ended_at as endedAt, status,
            active_seconds as activeSeconds, idle_seconds as idleSeconds,
            coalesce(last_checkpoint_at, started_at) as lastCheckpointAt
     from local_sessions
     where device_id = ? and owner_key = ? and synced_at is null
     order by started_at asc, rowid asc`,
    [deviceId, syncOwnerKey(activeSyncOwner())],
  );
}

export function getPendingLocalTrackingSession(
  sessionId: string,
): LocalTrackingSession | null {
  return (
    rows<LocalTrackingSession>(
      `select session_id as sessionId, device_id as deviceId,
              started_at as startedAt, ended_at as endedAt, status,
              active_seconds as activeSeconds, idle_seconds as idleSeconds,
              coalesce(last_checkpoint_at, started_at) as lastCheckpointAt
       from local_sessions
       where session_id = ? and owner_key = ? and synced_at is null
       limit 1`,
      [sessionId, syncOwnerKey(activeSyncOwner())],
    )[0] ?? null
  );
}

export function getRecoveryBaseline(
  sessionId: string,
): { activeSeconds: number; idleSeconds: number } | null {
  const row = rows<{
    recovery_baseline_active: number | null;
    recovery_baseline_idle: number | null;
  }>(
    `select recovery_baseline_active, recovery_baseline_idle
     from local_sessions where session_id = ? limit 1`,
    [sessionId],
  )[0];
  if (
    !row ||
    row.recovery_baseline_active === null ||
    row.recovery_baseline_active === undefined
  ) {
    return null;
  }
  return {
    activeSeconds: Math.max(0, Math.floor(row.recovery_baseline_active)),
    idleSeconds: Math.max(0, Math.floor(row.recovery_baseline_idle ?? 0)),
  };
}

export function setRecoveryBaseline(
  sessionId: string,
  baseline: { activeSeconds: number; idleSeconds: number },
) {
  if (!database) return;
  // Set once, and only for a not-yet-synced row. `where recovery_baseline_active
  // is null` makes this a no-op on a concurrent/second call, so the first
  // captured baseline is authoritative for all retries.
  database.run(
    `update local_sessions
     set recovery_baseline_active = ?, recovery_baseline_idle = ?
     where session_id = ? and recovery_baseline_active is null`,
    [
      Math.max(0, Math.floor(baseline.activeSeconds)),
      Math.max(0, Math.floor(baseline.idleSeconds)),
      sessionId,
    ],
  );
  persist();
}

export function getServerSessionIdForLocalSession(
  localSessionId: string,
): string | null {
  return (
    rows<{ server_session_id: string | null }>(
      `select server_session_id from local_sessions
       where session_id = ? limit 1`,
      [localSessionId],
    )[0]?.server_session_id ?? null
  );
}

export function markLocalTrackingSessionSynced(
  sessionId: string,
  syncedAt = trackingNowDate().toISOString(),
  serverSessionId: string | null = null,
) {
  if (!database) return;
  database.run(
    `update local_sessions set synced_at = ?, server_session_id = ?
     where session_id = ?`,
    [syncedAt, serverSessionId, sessionId],
  );
  // Keep the row (with its server_session_id mapping) so a delayed offline
  // screenshot can still resolve its recovered server session; only the replayed
  // events are no longer needed.
  database.run(
    `delete from local_session_events where local_session_id = ?`,
    [sessionId],
  );
  persist();
}

export function appendLocalTrackingEvent(options: {
  id: string;
  localSessionId: string;
  eventType: string;
  eventTimestamp: string;
  payload: Record<string, unknown>;
}) {
  if (!database) return;
  database.run(
    `insert or ignore into local_session_events
      (id, local_session_id, event_type, event_timestamp, payload_json, created_at)
     values (?, ?, ?, ?, ?, ?)`,
    [
      options.id,
      options.localSessionId,
      options.eventType,
      options.eventTimestamp,
      JSON.stringify(options.payload),
      trackingNowDate().toISOString(),
    ],
  );
  persist();
}

export function getLocalTrackingEvents(
  localSessionId: string,
): LocalTrackingEvent[] {
  return rows<LocalTrackingEvent>(
    `select id, local_session_id as localSessionId, event_type as eventType,
            event_timestamp as eventTimestamp, payload_json as payloadJson
     from local_session_events
     where local_session_id = ?
     order by event_timestamp asc, created_at asc, rowid asc`,
    [localSessionId],
  );
}

export function enqueuePendingEvent(options: {
  owner?: SyncOwner | null;
  id: string;
  method: string;
  endpoint: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  // Optional ordering override. Events deliver in `created_at asc, rowid asc`
  // order within a session group (see getDuePendingEvents / orderedDuePendingEvents).
  // A durable finalization End is enqueued BEFORE its in-flight predecessors are
  // awaited (so it survives a kill during the wait), but it must still deliver
  // AFTER them. Passing a sentinel far-future createdAt makes it sort last within
  // its session group regardless of when a predecessor's failure row is inserted,
  // so a kill-then-restart replays predecessor evidence first and End last (O1).
  createdAt?: string;
}) {
  if (!database) {
    return;
  }
  const now = trackingNowDate().toISOString();
  const createdAt = options.createdAt ?? now;
  database.run(
    `insert or ignore into pending_events
      (id, method, endpoint, payload_json, idempotency_key, status, attempts, next_attempt_at, created_at, updated_at, owner_key)
     values (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)`,
    [
      options.id,
      options.method,
      options.endpoint,
      JSON.stringify(options.payload),
      options.idempotencyKey,
      now,
      createdAt,
      now,
      syncOwnerKey(
        options.owner === undefined ? activeSyncOwner() : options.owner,
      ),
    ],
  );
  const inserted = database.getRowsModified() > 0;
  persist();
  if (inserted) pendingSyncListener?.();
}

export function getDuePendingEvents(
  limit = 25,
  options: { force?: boolean; blockedEventIds?: ReadonlySet<string> } = {},
): PendingEvent[] {
  // Fetch the whole ordered chain (no backoff filter in SQL) and let the
  // ordering policy decide what is deliverable, so a backed-off predecessor
  // blocks its session's later events instead of being skipped past. Ordering
  // by created_at then rowid gives a stable causal order per session.
  const ordered = rows<
    PendingEvent & { endpoint: string; nextAttemptAt: string }
  >(
    `select id, method, endpoint, payload_json as payloadJson, attempts,
            next_attempt_at as nextAttemptAt
     from pending_events
     where status in ('pending', 'failed') and owner_key = ?
     order by created_at asc, rowid asc`,
    [syncOwnerKey(activeSyncOwner())],
  );
  return orderedDuePendingEvents(ordered, {
    now: trackingNowMs(),
    force: options.force === true,
    limit,
    isBlocked: options.blockedEventIds
      ? (event) => options.blockedEventIds!.has(event.id)
      : undefined,
  }).map(({ id, method, endpoint, payloadJson, attempts }) => ({
    id,
    method,
    endpoint,
    payloadJson,
    attempts,
  }));
}

export function hasPendingEventsForSession(
  serverSessionId: string,
  exceptId?: string,
): boolean {
  // Any still-undelivered (pending or backed-off 'failed') event whose endpoint
  // targets this session. Used so a direct End does not overtake a queued
  // predecessor (e.g. a backed-off Pause) for the same session and close it
  // before the predecessor is delivered. Session ids are UUIDs, so they contain
  // no SQL LIKE wildcards.
  //
  // `exceptId` excludes one row from the count. The durable finalization End is
  // enqueued up front (so it survives a kill during predecessor waits, O1); when
  // later deciding whether End can be sent DIRECTLY, its own queued row must not
  // count as a blocking predecessor.
  const query = exceptId
    ? `select count(*) as n from pending_events
       where status in ('pending', 'failed')
         and endpoint like ? and id <> ?`
    : `select count(*) as n from pending_events
       where status in ('pending', 'failed')
         and endpoint like ?`;
  const params = exceptId
    ? [`/agent/sessions/${serverSessionId}/%`, exceptId]
    : [`/agent/sessions/${serverSessionId}/%`];
  return (rows<{ n: number }>(query, params)[0]?.n ?? 0) > 0;
}

export function markPendingEventUploaded(id: string) {
  // A synced event is never re-read, so delete it rather than leaving an
  // 'uploaded' row behind. persist() rewrites the whole database file on every
  // mutation, so retained terminal rows would make each write progressively
  // more expensive without bound.
  database?.run(`delete from pending_events where id = ?`, [id]);
  persist();
}

export function markPendingEventIgnored(id: string) {
  // The server accepted but IGNORED this event (e.g. it reached an already-closed
  // session). Its payload may hold work that was never applied, so it must not be
  // silently deleted. Move it to a terminal 'ignored' state instead: it is not
  // re-read by getDuePendingEvents (so it is never retried in a futile loop) and
  // NOT removed by purgeTerminalPendingEvents (which only clears 'uploaded'/'dead'),
  // so the full payload is durably retained for later reconciliation.
  database?.run(
    `update pending_events
     set status = 'ignored', updated_at = ?
     where id = ?`,
    [trackingNowDate().toISOString(), id],
  );
  persist();
}

export function listIgnoredPendingEvents(): Array<{
  id: string;
  endpoint: string;
  payloadJson: string;
}> {
  // Ignored events retained for reconciliation (see markPendingEventIgnored).
  return rows<{ id: string; endpoint: string; payloadJson: string }>(
    `select id, endpoint, payload_json as payloadJson
     from pending_events
     where status = 'ignored'
     order by created_at asc, rowid asc`,
  );
}

export function getOwnedIgnoredHeartbeats(sessionId: string, limit = 25): PendingEvent[] {
  return rows<PendingEvent>(
    `select id, method, endpoint, payload_json as payloadJson, attempts
     from pending_events where status = 'ignored' and owner_key = ? and endpoint = ?
     order by created_at asc, rowid asc limit ?`,
    [syncOwnerKey(activeSyncOwner()), `/agent/sessions/${sessionId}/heartbeat`, limit],
  );
}

export function getOwnedHeartbeatSnapshots(sessionId: string): Array<Record<string, unknown>> {
  if (!persistenceHealthy) return [];
  return rows<{ payloadJson: string }>(
    `select payload_json as payloadJson from pending_events where owner_key = ?
     and endpoint = ? and status in ('pending','failed','ignored')
     order by created_at desc, rowid desc limit 500`,
    [syncOwnerKey(activeSyncOwner()), `/agent/sessions/${sessionId}/heartbeat`],
  ).flatMap(row => {
    try { return [JSON.parse(row.payloadJson) as Record<string, unknown>]; }
    catch { return []; }
  });
}

export function listPendingMeetingEvents(): Array<{
  id: string;
  endpoint: string;
  payloadJson: string;
}> {
  // Legacy Meeting Mode delivered start/end through this generic outbox. Meetings
  // now use a dedicated durable store + sync, so on upgrade we import any
  // still-undelivered meeting rows into that store and neutralize them here
  // (see markPendingEventIgnored) instead of re-POSTing blindly. Terminal rows
  // ('uploaded' are already deleted; 'dead'/'ignored' are excluded) are skipped.
  return rows<{ id: string; endpoint: string; payloadJson: string }>(
    `select id, endpoint, payload_json as payloadJson
     from pending_events
     where status in ('pending', 'failed')
       and endpoint in ('/agent/meetings', '/agent/meetings/end')
     order by created_at asc, rowid asc`,
  );
}

export function markPendingEventFailed(id: string, attempts: number, retryDelayMs?: number) {
  const nextAttempts = attempts + 1;
  database?.run(
    `update pending_events
     set status = 'failed', attempts = ?, next_attempt_at = ?, updated_at = ?
     where id = ?`,
    [nextAttempts, nextAttemptAt(nextAttempts, retryDelayMs), trackingNowDate().toISOString(), id],
  );
  persist();
}

export function markPendingEventPermanentlyRejected(id: string, attempts: number) {
  database?.run(
    `update pending_events
     set status = 'dead', attempts = ?, updated_at = ?
     where id = ?`,
    [attempts + 1, trackingNowDate().toISOString(), id],
  );
  persist();
}

export function enqueuePendingScreenshot(options: {
  owner?: SyncOwner | null;
  screenshotId: string;
  metadata: Record<string, unknown>;
  filePath: string;
}) {
  if (!database) {
    return;
  }
  const now = trackingNowDate().toISOString();
  database.run(
    `insert or ignore into pending_screenshots
      (screenshot_id, metadata_json, file_path, status, attempts, next_attempt_at, created_at, updated_at, owner_key)
      values (?, ?, ?, 'pending', 0, ?, ?, ?, ?)`,
    [
      options.screenshotId,
      JSON.stringify(options.metadata),
      options.filePath,
      now,
      now,
      now,
      syncOwnerKey(
        options.owner === undefined ? activeSyncOwner() : options.owner,
      ),
    ],
  );
  const inserted = database.getRowsModified() > 0;
  if (inserted || !persistenceHealthy) persist();
  if (inserted) pendingSyncListener?.();
}

export type LegacyQueueBatch = {
  events: { id: string; endpoint: string }[];
  screenshots: { screenshotId: string; metadataJson: string }[];
  sessions: { sessionId: string; serverSessionId: string | null; deviceId: string | null }[];
};

export function legacyQueueBatch(offset: number, limit = 30): LegacyQueueBatch {
  return {
    events: rows(
      `select id, endpoint from pending_events where owner_key is null and status in ('pending','failed') order by rowid limit ? offset ?`,
      [limit, offset],
    ),
    screenshots: rows(
      `select screenshot_id as screenshotId, metadata_json as metadataJson from pending_screenshots where owner_key is null and status in ('pending','failed') order by rowid limit ? offset ?`,
      [limit, offset],
    ),
    sessions: rows(
      `select session_id as sessionId, server_session_id as serverSessionId, device_id as deviceId from local_sessions where owner_key is null and synced_at is null order by rowid limit ? offset ?`,
      [limit, offset],
    ),
  };
}

export function bindVerifiedLegacyQueue(
  batch: LegacyQueueBatch,
  proof: { session_ids: string[]; screenshot_ids: string[] },
  owner: SyncOwner,
) {
  if (!database) return 0;
  const key = syncOwnerKey(owner);
  if (!key) return 0;
  const sessions = new Set(proof.session_ids),
    screenshots = new Set(proof.screenshot_ids);
  let bound = 0;
  const bind = (table: string, idField: string, id: string) => {
    database!.run(
      `update ${table} set owner_key = ? where ${idField} = ? and owner_key is null`,
      [key, id],
    );
    bound += database!.getRowsModified();
  };
  for (const row of batch.sessions) {
    if (
      row.deviceId === owner.deviceId &&
      sessions.has(row.serverSessionId || row.sessionId)
    )
      bind("local_sessions", "session_id", row.sessionId);
  }
  for (const row of batch.events) {
    const id = /^\/agent\/sessions\/([^/]+)\//.exec(row.endpoint)?.[1];
    if (id && sessions.has(id)) bind("pending_events", "id", row.id);
  }
  for (const row of batch.screenshots) {
    try {
      const metadata = JSON.parse(row.metadataJson);
      const local = metadata.localSessionId
        ? rows<{ owner: string | null }>(
            `select owner_key as owner from local_sessions where session_id = ?`,
            [metadata.localSessionId],
          )[0]
        : null;
      if (
        screenshots.has(row.screenshotId) ||
        sessions.has(metadata.sessionId) ||
        local?.owner === key
      )
        bind("pending_screenshots", "screenshot_id", row.screenshotId);
    } catch {
      /* Keep unreadable evidence without assigning it to a current user. */
    }
  }
  if (bound > 0 || !persistenceHealthy) persist();
  return bound;
}

export function getDuePendingScreenshots(
  limit = 10,
  options: { force?: boolean } = {},
) {
  const ignoreNextAttempt = options.force === true;
  return rows<PendingScreenshot>(
    `select screenshot_id as screenshotId, metadata_json as metadataJson, file_path as filePath, attempts
     from pending_screenshots
      where status in ('pending', 'failed') and owner_key = ?${ignoreNextAttempt ? "" : " and next_attempt_at <= ?"}
     order by created_at asc
     limit ?`,
    ignoreNextAttempt
      ? [syncOwnerKey(activeSyncOwner()), limit]
      : [
          syncOwnerKey(activeSyncOwner()),
          trackingNowDate().toISOString(),
          limit,
        ],
  );
}

/** Image-only privacy maintenance; intentionally independent of the active owner. */
export function screenshotRetentionRows(afterRowId: number, limit: number) {
  return rows<{ rowId: number; screenshotId: string; metadataJson: string; filePath: string }>(
    `select rowid as rowId, screenshot_id as screenshotId, metadata_json as metadataJson, file_path as filePath
     from pending_screenshots where rowid > ? order by rowid limit ?`, [afterRowId, Math.min(500, limit)],
  );
}

export function retireExpiredScreenshotRows(ids: string[]): number {
  if (!database || !ids.length) return 0;
  database.run(`delete from pending_screenshots where screenshot_id in (${ids.map(() => "?").join(",")})`, ids);
  const count = database.getRowsModified();
  if (count || !persistenceHealthy) persist();
  return count;
}

export function markPendingScreenshotUploaded(screenshotId: string) {
  // Move the row to a terminal 'uploaded' state instead of deleting it here, so
  // the owned JPEG is removed BEFORE its queue row disappears. Deleting the row
  // first and then removing the file is unsafe: if the delete fails (EPERM / file
  // in use) the file is orphaned with no record to drive a retry. The trailing
  // cleanup pass removes the file and only then purges the terminal row, and it
  // retains rows whose file could not be removed. 'uploaded' rows are excluded
  // from getDuePendingScreenshots, so the image is never re-uploaded.
  database?.run(
    `update pending_screenshots
     set status = 'uploaded', updated_at = ?
     where screenshot_id = ?`,
    [trackingNowDate().toISOString(), screenshotId],
  );
  persist();
}

export function listTerminalPendingScreenshots(): Array<{
  screenshotId: string;
  filePath: string;
}> {
  // Screenshots in a terminal state ('dead' = permanently rejected, 'uploaded'
  // = legacy synced rows). Their files must be removed before the rows are
  // purged, otherwise a JPEG is orphaned on disk with no queue record. Returned
  // so the caller — which owns the pending-screenshot directory — can delete
  // only application-owned files. Restart-safe: any dead row whose file removal
  // was interrupted is returned again on the next pass.
  return rows<{ screenshotId: string; filePath: string }>(
    `select screenshot_id as screenshotId, file_path as filePath
     from pending_screenshots
     where status in ('uploaded', 'dead') and owner_key = ?`,
    [syncOwnerKey(activeSyncOwner())],
  );
}

export function countUnsyncedWork(): {
  pendingEvents: number;
  pendingScreenshots: number;
  openSessions: number;
} {
  // Read-only snapshot of work still waiting to reach the server, for the
  // diagnostics panel. 'pending'/'failed' are the undelivered states; terminal
  // rows ('uploaded'/'dead') are excluded.
  if (!database) {
    return { pendingEvents: 0, pendingScreenshots: 0, openSessions: 0 };
  }
  const n = (sql: string) => rows<{ n: number }>(sql)[0]?.n ?? 0;
  return {
    pendingEvents: n(
      `select count(*) as n from pending_events where status in ('pending', 'failed')`,
    ),
    pendingScreenshots: n(
      `select count(*) as n from pending_screenshots where status in ('pending', 'failed')`,
    ),
    openSessions: n(`select count(*) as n from local_sessions where ended_at is null`),
  };
}

/** Queue and checkpoint evidence for the employee-facing recording status. */
export function trackingSyncSnapshot(
  deviceId: string | null,
  localSessionId: string | null,
): TrackingSyncSnapshot {
  const empty: TrackingSyncSnapshot = {
    databaseReady: false,
    pendingEvents: 0,
    pendingScreenshots: 0,
    pendingSessions: 0,
    oldestPendingAt: null,
    localCheckpointAt: null,
  };
  if (!database) return empty;
  try {
    const owner = syncOwnerKey(activeSyncOwner());
    const events = rows<{ count: number; oldest: string | null }>(
      `select count(*) as count, min(created_at) as oldest from pending_events
       where status in ('pending', 'failed') and owner_key = ?`, [owner],
    )[0];
    const screenshots = rows<{ count: number; oldest: string | null }>(
      `select count(*) as count, min(created_at) as oldest from pending_screenshots
       where status in ('pending', 'failed') and owner_key = ?`, [owner],
    )[0];
    // Include CLOSED sessions awaiting recovery, not just the running session.
    const sessions = rows<{ count: number; oldest: string | null }>(
      `select count(*) as count, min(started_at) as oldest from local_sessions
       where device_id = ? and owner_key = ? and synced_at is null`,
      [deviceId, owner],
    )[0];
    const checkpoint = localSessionId
      ? rows<{ savedAt: string | null }>(
          `select last_checkpoint_at as savedAt from local_sessions
           where session_id = ? and device_id = ? and synced_at is null limit 1`,
          [localSessionId, deviceId],
        )[0]?.savedAt ?? null
      : null;
    const oldest = [events?.oldest, screenshots?.oldest, sessions?.oldest]
      .filter((value): value is string => Boolean(value) && Number.isFinite(Date.parse(value!)))
      .sort((left, right) => Date.parse(left) - Date.parse(right));
    return {
      databaseReady: persistenceHealthy,
      retainedRecords: rows<{ count: number }>(`select
        (select count(*) from pending_events where status in ('pending','failed') and (owner_key is null or owner_key <> ?)) +
        (select count(*) from pending_screenshots where status in ('pending','failed') and (owner_key is null or owner_key <> ?)) +
        (select count(*) from local_sessions where synced_at is null and (owner_key is null or owner_key <> ?)) as count`, [owner, owner, owner])[0]?.count ?? 0,
      pendingEvents: events?.count ?? 0,
      pendingScreenshots: screenshots?.count ?? 0,
      pendingSessions: sessions?.count ?? 0,
      oldestPendingAt: oldest[0] ?? null,
      localCheckpointAt: persistenceHealthy ? checkpoint : null,
    };
  } catch {
    // Health reporting must not interrupt tracking if the database is unreadable.
    return empty;
  }
}

export function purgeTerminalPendingEvents() {
  // Remove pending_events left in a terminal state ('uploaded' rows written by
  // older builds, 'dead' rows for permanently-rejected items). These are never
  // re-read; deleting them keeps the database bounded by in-flight work.
  if (!database) {
    return;
  }
  database.run(
    `delete from pending_events where status in ('uploaded', 'dead') and owner_key = ?`,
    [syncOwnerKey(activeSyncOwner())],
  );
  if (database.getRowsModified() > 0) {
    persist();
  }
}

export function purgeTerminalScreenshotRows(screenshotIds: string[]) {
  // Delete ONLY the specific terminal screenshot rows whose owned file the caller
  // has confirmed removed (or was never present). A terminal row whose file could
  // not be deleted is deliberately NOT passed here, so it survives for a later
  // retry instead of leaving an orphaned JPEG with no queue record.
  if (!database || screenshotIds.length === 0) {
    return;
  }
  const placeholders = screenshotIds.map(() => "?").join(", ");
  database.run(
    `delete from pending_screenshots
     where status in ('uploaded', 'dead')
       and screenshot_id in (${placeholders})`,
    screenshotIds,
  );
  if (database.getRowsModified() > 0) {
    persist();
  }
}

export function markPendingScreenshotFailed(
  screenshotId: string,
  attempts: number,
  permanentlyRejected = false,
  retryDelayMs?: number,
) {
  const nextAttempts = attempts + 1;
  const status = permanentlyRejected ? 'dead' : 'failed';
  database?.run(
    `update pending_screenshots
     set status = ?, attempts = ?, next_attempt_at = ?, updated_at = ?
     where screenshot_id = ?`,
    [status, nextAttempts, nextAttemptAt(nextAttempts, retryDelayMs), trackingNowDate().toISOString(), screenshotId],
  );
  persist();
}
