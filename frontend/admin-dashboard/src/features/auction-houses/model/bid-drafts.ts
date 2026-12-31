/** Half-written bids, kept on this computer so that leaving the screen or restarting loses nothing. They
 *  never leave it. Every record belongs to one person and one task. If the browser cannot store them, the
 *  form works as before and only the safety net is gone. */
import type { Draft } from "./auctions.ts";
import type { AuctionDetail } from "./types.ts";

export type SavedBid = {
  key: string;
  me: string;
  task_id: string;
  saved_at: number;
  closes_at: string;
  draft: Draft;
};
export type BidStore = {
  get(key: string): Promise<SavedBid | undefined>;
  put(record: SavedBid): Promise<void>;
  remove(key: string): Promise<void>;
  /** Drops what `gone` says is of no more use. */
  sweep(gone: (record: SavedBid) => boolean): Promise<void>;
};
type Lot = Pick<AuctionDetail, "me" | "task_id" | "closes_at">;

export const SAVE_AFTER = 600;
const DAY = 86_400_000;
export const draftKey = (me: string, taskId: string) => `${me}:${taskId}`;
/** An auction may be given more time after it closed, so a draft outlives it by a while. */
export const isOld = (record: Pick<SavedBid, "saved_at" | "closes_at">, now: number) =>
  Math.max(Date.parse(record.closes_at) || 0, record.saved_at) < now - 14 * DAY;

/** Reads, saves and drops drafts in order. Nothing here ever rejects. */
export function bidKeeper(store: BidStore, now: () => number = Date.now) {
  const waiting = new Map<string, { record: SavedBid; timer: ReturnType<typeof setTimeout> }>();
  // One after the other, so a slow save can never land after the removal that followed it.
  let line: Promise<unknown> = Promise.resolve();
  const then = <T>(job: () => Promise<T>, otherwise: T): Promise<T> => {
    const next = line.then(job).catch(() => otherwise);
    line = next;
    return next;
  };
  const write = (key: string) => {
    const held = waiting.get(key);
    if (!held) return;
    clearTimeout(held.timer);
    waiting.delete(key);
    void then(() => store.put(held.record), undefined);
  };
  return {
    /** The draft of an earlier visit, or null. */
    async load(lot: Lot): Promise<Draft | null> {
      const record = await then(() => store.get(draftKey(lot.me.id, lot.task_id)), undefined);
      return record && record.me === lot.me.id && record.task_id === lot.task_id
        ? record.draft
        : null;
    },
    save(lot: Lot, draft: Draft) {
      const key = draftKey(lot.me.id, lot.task_id);
      clearTimeout(waiting.get(key)?.timer);
      const record = {
        key,
        me: lot.me.id,
        task_id: lot.task_id,
        saved_at: now(),
        closes_at: lot.closes_at,
        draft,
      };
      waiting.set(key, { record, timer: setTimeout(() => write(key), SAVE_AFTER) });
    },
    drop(me: string, taskId: string) {
      const key = draftKey(me, taskId);
      clearTimeout(waiting.get(key)?.timer);
      waiting.delete(key);
      return then(() => store.remove(key), undefined);
    },
    /** Writes what still waits: the window is closing or the screen is going away. */
    flush() {
      for (const key of [...waiting.keys()]) write(key);
      return line;
    },
    sweep: () => then(() => store.sweep((record) => isOld(record, now())), undefined),
  };
}
export type BidKeeper = ReturnType<typeof bidKeeper>;

/* ---------- IndexedDB, which also holds the chosen files ---------- */
const DATABASE = "khaliduo-bid-drafts",
  TABLE = "drafts";
const answer = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(TABLE, { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("blocked"));
  });
}
async function inTable<T>(
  mode: IDBTransactionMode,
  job: (table: IDBObjectStore) => Promise<T>,
): Promise<T> {
  // Opened for each use: a long-lived connection would be closed by the browser at some point anyway.
  const database = await openDatabase();
  try {
    const transaction = database.transaction(TABLE, mode);
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
    const [result] = await Promise.all([job(transaction.objectStore(TABLE)), done]);
    return result;
  } finally {
    database.close();
  }
}
export const indexedBidStore: BidStore = {
  get: (key) =>
    inTable("readonly", (table) => answer(table.get(key) as IDBRequest<SavedBid | undefined>)),
  put: async (record) => {
    try {
      await inTable("readwrite", (table) => answer(table.put(record)));
    } catch (error) {
      // Too large for the space left: the words matter most, and files can be chosen again.
      if (!record.draft.files.length) throw error;
      await inTable("readwrite", (table) =>
        answer(table.put({ ...record, draft: { ...record.draft, files: [] } })),
      );
    }
  },
  remove: (key) => inTable("readwrite", (table) => answer(table.delete(key))),
  sweep: (gone) =>
    inTable("readwrite", async (table) => {
      const all = await answer(table.getAll() as IDBRequest<SavedBid[]>);
      for (const record of all) if (gone(record)) table.delete(record.key);
    }),
};
