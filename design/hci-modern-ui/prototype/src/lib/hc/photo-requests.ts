import { photoProblem } from "./people";

/** What a photo selection ended as. "stale" work was overtaken and changed nothing. */
export type PhotoResult =
  { status: "applied" } | { status: "rejected"; message: string } | { status: "stale" };

export interface PhotoRequestDeps {
  readHead: (file: File) => Promise<Uint8Array>;
  createUrl: (file: File) => string;
  revokeUrl: (url: string) => void;
  /** Resolves true only when the browser can really decode the image. */
  decode: (url: string) => Promise<boolean>;
  /** Writes the photo onto the shared employee record. */
  commit: (employeeId: string, url: string) => void;
}

type Stage = "pending" | "committing" | "applied";

/**
 * Owns every object URL made for a picked photo, from creation until it is revoked
 * exactly once. A selection commits only if, after each await, no reset/unmount and no
 * newer selection or removal for that employee has happened in the meantime.
 */
export function createPhotoRequests(deps: PhotoRequestDeps) {
  let generation = 0;
  let counter = 0;
  const latest = new Map<string, number>();
  const owned = new Map<string, { stage: Stage; employeeId: string }>();

  function revoke(url: string) {
    if (owned.delete(url)) deps.revokeUrl(url);
  }

  /** Committed URLs for this employee may now be cleaned up once nothing shows them. */
  function settleCommitted(employeeId: string) {
    for (const entry of owned.values()) {
      if (entry.employeeId === employeeId && entry.stage === "committing") entry.stage = "applied";
    }
  }

  return {
    async select(employeeId: string, file: File): Promise<PhotoResult> {
      const gen = generation;
      const token = ++counter;
      latest.set(employeeId, token);
      const current = () => gen === generation && latest.get(employeeId) === token;

      let head: Uint8Array;
      try {
        head = await deps.readHead(file);
      } catch {
        if (!current()) return { status: "stale" };
        return {
          status: "rejected",
          message: "This file could not be read. Choose another image.",
        };
      }
      if (!current()) return { status: "stale" };
      const problem = photoProblem(file, head);
      if (problem) return { status: "rejected", message: problem };

      const url = deps.createUrl(file);
      owned.set(url, { stage: "pending", employeeId });
      let ok = false;
      try {
        ok = await deps.decode(url);
      } catch {
        ok = false;
      }
      if (!current()) {
        revoke(url);
        return { status: "stale" };
      }
      if (!ok) {
        revoke(url);
        return {
          status: "rejected",
          message: "This image could not be opened. Choose another JPEG, PNG or WebP image.",
        };
      }
      settleCommitted(employeeId);
      owned.set(url, { stage: "committing", employeeId });
      deps.commit(employeeId, url);
      return { status: "applied" };
    },

    /** A removal (or any newer decision) for this employee: pending work for them is void. */
    invalidate(employeeId: string) {
      latest.set(employeeId, ++counter);
      settleCommitted(employeeId);
    },

    /** Reset or unmount: nothing started before this may commit, and every URL is revoked. */
    reset() {
      generation += 1;
      latest.clear();
      for (const url of [...owned.keys()]) revoke(url);
    },

    /**
     * Called with the URLs employees currently show. Revokes applied URLs nobody shows any
     * more (replaced or removed); pending and just-committed URLs are left alone.
     */
    reconcile(inUse: ReadonlySet<string | null | undefined>) {
      for (const [url, entry] of [...owned]) {
        if (entry.stage === "pending") continue;
        if (inUse.has(url)) entry.stage = "applied";
        else if (entry.stage === "applied") revoke(url);
      }
    },

    ownedCount: () => owned.size,
  };
}

export type PhotoRequests = ReturnType<typeof createPhotoRequests>;
