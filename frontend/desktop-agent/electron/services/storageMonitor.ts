import fs from "node:fs/promises";
import path from "node:path";
import type { StorageSnapshot } from "./storageBudget.js";

export async function freeDiskBytes(directory: string): Promise<number> {
  const disk = await fs.statfs(directory);
  return disk.bavail * disk.bsize;
}

export async function readStorageSnapshot(profile: string, outbox: string): Promise<StorageSnapshot> {
  try {
    const freeBytes = await freeDiskBytes(profile);
    const databaseBytes = await fs.stat(path.join(profile, "offline.sqlite"))
      .then((stat) => stat.size, (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return 0;
        throw error;
      });
    let outboxBytes = 0;
    // A flat, asynchronous scan outside tracking ticks; no images are read.
    // Include partial/unknown files in the budget, but never remove them.
    try {
      const root = await fs.lstat(outbox);
      if (root.isSymbolicLink() || !root.isDirectory()) throw new Error("Invalid outbox directory");
      const entries = await fs.opendir(outbox);
      for await (const entry of entries) {
        if (!entry.isFile()) continue;
        try { outboxBytes += (await fs.lstat(path.join(outbox, entry.name))).size; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    return { freeBytes, outboxBytes, databaseBytes, checked: true };
  } catch {
    return { freeBytes: null, outboxBytes: 0, databaseBytes: 0, checked: false };
  }
}
