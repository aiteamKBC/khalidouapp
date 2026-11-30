import fs from "node:fs";
import path from "node:path";
import { writeDurableFile } from "./durableFile.js";
import { enqueuePendingScreenshot } from "./localDb.js";
import { syncOwnerKey, type SyncOwner } from "./syncIdentity.js";
import type { ScreenshotMetadata } from "./agentApi.js";

/** The manifest preserves ownership even if the process stops before the DB save. */
export function stageCapturedScreenshot(
  directory: string,
  metadata: ScreenshotMetadata,
  image: Buffer,
  owner: SyncOwner,
): string {
  const filePath = path.join(directory, `${metadata.screenshotId}.jpg`);
  writeDurableFile(
    `${filePath}.metadata.json`,
    Buffer.from(JSON.stringify({ version: 1, owner, metadata })),
  );
  writeDurableFile(filePath, image);
  enqueuePendingScreenshot({
    screenshotId: metadata.screenshotId,
    metadata,
    filePath,
    owner,
  });
  return filePath;
}

/** Rebuild missing queue rows from durable manifests; preserve the original owner. */
export function restoreScreenshotOutbox(directory: string) {
  if (!fs.existsSync(directory)) return;
  for (const filename of fs.readdirSync(directory)) {
    if (!/^[a-f0-9-]{36}\.jpg\.metadata\.json$/i.test(filename)) continue;
    const manifestPath = path.join(directory, filename);
    let entry: {
      screenshotId: string;
      metadata: ScreenshotMetadata;
      filePath: string;
      owner: SyncOwner;
    } | null = null;
    try {
      if (fs.lstatSync(manifestPath).isSymbolicLink()) continue;
      const saved = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const metadata = saved.metadata as ScreenshotMetadata;
      if (
        saved.version !== 1 ||
        !syncOwnerKey(saved.owner) ||
        filename !== `${metadata.screenshotId}.jpg.metadata.json`
      )
        continue;
      if (
        metadata.owner &&
        syncOwnerKey(metadata.owner) !== syncOwnerKey(saved.owner)
      )
        continue;
      const filePath = path.join(directory, `${metadata.screenshotId}.jpg`);
      if (
        !fs.existsSync(filePath) ||
        fs.lstatSync(filePath).isSymbolicLink() ||
        fs.statSync(filePath).size !== metadata.fileSize
      )
        continue;
      entry = {
        screenshotId: metadata.screenshotId,
        metadata,
        filePath,
        owner: saved.owner,
      };
    } catch {
      // Retain incomplete/corrupt evidence for diagnosis; never infer its owner.
    }
    // Storage failures must propagate, rather than being mistaken for malformed
    // metadata and allowing an unacknowledged DB write to look successful.
    if (entry) enqueuePendingScreenshot(entry);
  }
}
