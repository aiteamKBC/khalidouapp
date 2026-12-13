// Assessment notifications on the desktop (spec 013 section 4).
//
// The server keeps the employee's assessment notices (the same rows the portal
// notification list shows). GET /agent/assessment-notifications?cursor=... returns
// { items, cursor, has_more, server_time } for this device's employee only: at
// most 20, oldest first, the last 24 hours on a first call.
//
// Rules this module enforces:
//   - Poll at most every 5 minutes, and only while a device identity exists.
//   - Failures are silent: no notification, no retry storm, the cursor is kept.
//   - A notice is never shown twice: the server cursor and the last shown ids
//     are stored locally (a small JSON file in userData) per identity, keyed by
//     a hash (no name or email in the file), for the last 5 identities.
//   - Another identity (sign-out, a different employee, re-enrolment) never
//     sees or moves another identity's state, and an answer that arrives after
//     the identity changed is dropped.
//   - At most 3 desktop notifications per poll; the rest are summarised.
//   - Tracking, idle, screenshots, attendance and updates are not touched here.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ASSESSMENT_NOTICE_POLL_MS = 5 * 60_000;
export const MAX_NOTICES_PER_POLL = 3;
const SEEN_LIMIT = 100;
const IDENTITY_LIMIT = 5;
const TEXT_LIMIT = 300;

export type AssessmentNoticeItem = {
  id: string;
  notification_type: string;
  title: string;
  message: string;
  created_at: string;
};

export type AssessmentNoticeFeed = {
  items: AssessmentNoticeItem[];
  cursor: string | null;
};

export type StoredNoticeState = {
  identity: string;
  cursor: string | null;
  seen: string[];
};

export type DesktopNotice = { title: string; body: string };

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Validate a server answer; malformed answers return null (show nothing). */
export function parseFeed(raw: unknown): AssessmentNoticeFeed | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as { items?: unknown; cursor?: unknown };
  if (!Array.isArray(value.items)) return null;
  if (value.cursor !== null && value.cursor !== undefined && typeof value.cursor !== "string") {
    return null;
  }
  const items: AssessmentNoticeItem[] = [];
  for (const entry of value.items) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const id = text(item.id);
    const type = text(item.notification_type);
    const title = text(item.title);
    if (!id || !type?.startsWith("assessment.") || !title) continue;
    items.push({
      id,
      notification_type: type,
      title,
      message: text(item.message) ?? "",
      created_at: text(item.created_at) ?? "",
    });
  }
  return { items, cursor: typeof value.cursor === "string" ? value.cursor : null };
}

/** The state's identity is held in memory only; the file stores its hash. */
export function freshState(identity: string): StoredNoticeState {
  return { identity, cursor: null, seen: [] };
}

export function identityKey(identity: string): string {
  return createHash("sha256").update(identity).digest("hex");
}

function storedStates(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const states = (raw as { states?: unknown }).states;
  return states && typeof states === "object" && !Array.isArray(states)
    ? (states as Record<string, unknown>)
    : {};
}

/** Stored state for this identity, or a fresh one (unknown identity / corrupt file). */
export function stateForIdentity(raw: unknown, identity: string): StoredNoticeState {
  const value = storedStates(raw)[identityKey(identity)];
  if (!value || typeof value !== "object") return freshState(identity);
  const entry = value as Record<string, unknown>;
  const cursor = typeof entry.cursor === "string" ? entry.cursor : null;
  const seen = Array.isArray(entry.seen)
    ? entry.seen.filter((id): id is string => typeof id === "string").slice(-SEEN_LIMIT)
    : [];
  return { identity, cursor, seen };
}

/** The file content after saving one identity's state; keeps the last 5 identities. */
export function withState(raw: unknown, state: StoredNoticeState): { states: Record<string, unknown> } {
  const key = identityKey(state.identity);
  const others = Object.entries(storedStates(raw)).filter(([other]) => other !== key);
  const kept = others.slice(-(IDENTITY_LIMIT - 1));
  return {
    states: {
      ...Object.fromEntries(kept),
      [key]: { cursor: state.cursor, seen: state.seen },
    },
  };
}

function clip(value: string): string {
  return value.length > TEXT_LIMIT ? `${value.slice(0, TEXT_LIMIT - 1)}…` : value;
}

/**
 * Apply one feed to the stored state: which notices to show and the next state.
 * Already-seen ids are never shown again; more than 3 new notices are summarised.
 */
export function planNotices(
  state: StoredNoticeState,
  feed: AssessmentNoticeFeed,
): { show: DesktopNotice[]; next: StoredNoticeState } {
  const seen = new Set(state.seen);
  const fresh = feed.items.filter((item) => !seen.has(item.id));
  const individual =
    fresh.length > MAX_NOTICES_PER_POLL ? fresh.slice(0, MAX_NOTICES_PER_POLL - 1) : fresh;
  const show: DesktopNotice[] = individual.map((item) => ({
    title: clip(item.title),
    body: clip(item.message),
  }));
  const rest = fresh.length - individual.length;
  if (rest > 0) {
    show.push({
      title: "New assessment updates",
      body: `You have ${rest} more assessment update${rest === 1 ? "" : "s"}. Open the employee portal to see them.`,
    });
  }
  const next: StoredNoticeState = {
    identity: state.identity,
    cursor: feed.cursor ?? state.cursor,
    seen: [...state.seen, ...fresh.map((item) => item.id)].slice(-SEEN_LIMIT),
  };
  return { show, next };
}

/** The server refused our cursor (HTTP 422): start again from a fresh window. */
export function isRejectedCursor(error: unknown): boolean {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
  return status === 422;
}

export type NoticeStore = {
  load: () => unknown;
  save: (content: unknown) => void;
};

/** JSON file store; read/write failures are swallowed (the feature is best effort). */
export function createJsonFileStore(filePath: () => string): NoticeStore {
  return {
    load() {
      try {
        return JSON.parse(fs.readFileSync(filePath(), "utf-8")) as unknown;
      } catch {
        return null;
      }
    },
    save(content) {
      try {
        const target = filePath();
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(content), "utf-8");
      } catch {
        // Best effort: the seen-id list still prevents repeats in this run.
      }
    },
  };
}

type Timer = ReturnType<typeof setTimeout>;

export type AssessmentNoticeMonitorOptions = {
  /** Current signed-in identity, or null when not enrolled (then nothing is fetched). */
  identity: () => string | null;
  fetchFeed: (cursor: string | null) => Promise<unknown>;
  store: NoticeStore;
  show: (notice: DesktopNotice) => void;
  setTimer?: (callback: () => void, delayMs: number) => Timer;
  clearTimer?: (timer: Timer) => void;
};

/** Small polling loop around the pure rules above. */
export function createAssessmentNoticeMonitor(options: AssessmentNoticeMonitorOptions) {
  const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  let state: StoredNoticeState | null = null;
  let timer: Timer | null = null;
  let running = false;
  let inFlight = false;

  function schedule() {
    if (!running) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void poll();
    }, ASSESSMENT_NOTICE_POLL_MS);
    (timer as { unref?: () => void }).unref?.();
  }

  function current(identity: string): StoredNoticeState {
    if (state?.identity !== identity) state = stateForIdentity(options.store.load(), identity);
    return state;
  }

  function persist(next: StoredNoticeState) {
    state = next;
    options.store.save(withState(options.store.load(), next));
  }

  async function poll() {
    if (inFlight) return;
    inFlight = true;
    try {
      const identity = options.identity();
      if (!identity) return;
      const before = current(identity);
      let raw: unknown;
      try {
        raw = await options.fetchFeed(before.cursor);
      } catch (error) {
        if (isRejectedCursor(error) && options.identity() === identity) {
          persist({ ...before, cursor: null });
        }
        return;
      }
      if (options.identity() !== identity || state !== before) return;
      const feed = parseFeed(raw);
      if (!feed) return;
      const { show, next } = planNotices(before, feed);
      persist(next);
      for (const notice of show) {
        try {
          options.show(notice);
        } catch {
          // A notification that cannot be shown is not retried.
        }
      }
    } finally {
      inFlight = false;
      schedule();
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      void poll();
    },
    stop() {
      running = false;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
    poll,
  };
}
