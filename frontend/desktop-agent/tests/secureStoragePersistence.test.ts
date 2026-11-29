import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureSecureStoragePersisted } from "../electron/services/secureStoragePersistence.ts";
import { context, moduleSource } from "./support/mainHarness.ts";

test("secure enrollment waits for the Windows key file to reach disk", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "khaliduo-key-test-"));
  try {
    let elapsed = 0;
    await ensureSecureStoragePersisted(directory, {platform: "win32", now: () => elapsed,
      pause: async () => {
        elapsed += 100;
        // Simulate Chromium's delayed initial key commit, not the cipher itself.
        if (elapsed === 300) fs.writeFileSync(path.join(directory, "Local State"),
          JSON.stringify({os_crypt: {encrypted_key: "synthetic-encrypted-key-only"}}));
      }});
    assert.equal(elapsed, 300);
  } finally { fs.rmSync(directory, {recursive: true}); }
});

test("secure enrollment fails when the encryption key has never been persisted", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "khaliduo-key-test-"));
  try {
    fs.writeFileSync(path.join(directory, "Local State"), "{}");
    let elapsed = 0;
    await assert.rejects(ensureSecureStoragePersisted(directory, {platform: "win32", now: () => elapsed,
      timeoutMs: 200, pause: async () => { elapsed += 100; }}), /still saving secure sign-in data/);
    assert.equal(fs.existsSync(path.join(directory, "identity.json")), false);
  } finally { fs.rmSync(directory, {recursive: true}); }
});

test("logout during secure-storage persistence cannot resurrect an enrollment", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "khaliduo-key-test-"));
  try {
    let release!: () => void;
    let authorized = true;
    const c: any = context({electronMain: {app: {getPath: () => directory, isPackaged: false},
      safeStorage: {isEncryptionAvailable: () => true, encryptString: () => Buffer.from("test-ciphertext")}},
      ensureSecureStoragePersisted: () => new Promise<void>(resolve => { release = resolve; })});
    moduleSource(c, "electron/services/identityStore.ts");
    const pending = c.saveEnrollmentIdentity({deviceToken: "test-only-token"}, () => authorized);
    authorized = false;
    release();
    await assert.rejects(pending, /superseded/);
    assert.equal(fs.existsSync(path.join(directory, "identity.json")), false);
  } finally { fs.rmSync(directory, {recursive: true}); }
});
