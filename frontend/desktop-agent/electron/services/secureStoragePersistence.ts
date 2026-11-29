import fs from "node:fs";
import path from "node:path";

/** Chromium initially delays writing the Windows OSCrypt key to Local State.
 * Do not acknowledge enrollment while its ciphertext could outlive its key.
 * No key is exported, changed, or stored outside Electron's own profile. */
export async function ensureSecureStoragePersisted(directory: string, options: {
  platform?: string; now?: () => number; pause?: () => Promise<void>; timeoutMs?: number;
} = {}) {
  if ((options.platform ?? process.platform) !== "win32") return;
  const now = options.now ?? Date.now;
  const pause = options.pause ?? (() => new Promise<void>(resolve => setTimeout(resolve, 100)));
  const deadline = now() + (options.timeoutMs ?? 30_000);
  const file = path.join(directory, "Local State");
  while (now() < deadline) {
    try {
      const state = JSON.parse(fs.readFileSync(file, "utf8"));
      if (typeof state.os_crypt?.encrypted_key === "string" && state.os_crypt.encrypted_key.length > 0) {
        const descriptor = fs.openSync(file, "r+");
        try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
        return;
      }
    } catch { /* Chromium may be atomically replacing the preferences file. */ }
    await pause();
  }
  throw new Error("Windows is still saving secure sign-in data. Please try signing in again.");
}
