import { describe, expect, it } from "vitest";

import { createPhotoRequests } from "@/lib/hc/photo-requests";

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0,
]);
const png = (name = "a.png") => new File([PNG], name, { type: "image/png" });

/** A harness where each decode stays pending until the test releases it. */
function harness() {
  const photos = new Map<string, string>();
  const revoked: string[] = [];
  const decodes: { url: string; release: (ok: boolean) => void }[] = [];
  let n = 0;
  const requests = createPhotoRequests({
    readHead: async () => PNG,
    createUrl: () => `blob:photo-${++n}`,
    revokeUrl: (url) => revoked.push(url),
    decode: (url) => new Promise((release) => decodes.push({ url, release })),
    commit: (id, url) => photos.set(id, url),
  });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const reconcile = () => requests.reconcile(new Set(photos.values()));
  return { requests, photos, revoked, decodes, tick, reconcile };
}

describe("photo request lifecycle", () => {
  it("a decode that finishes after Reset never restores the photo", async () => {
    const h = harness();
    const done = h.requests.select("e01", png());
    await h.tick();
    h.reconcile(); // route navigation / unrelated state change while decoding
    expect(h.revoked).toEqual([]); // pending URL is protected
    h.requests.reset();
    h.photos.clear();
    h.decodes[0]?.release(true);
    expect(await done).toEqual({ status: "stale" });
    expect(h.photos.size).toBe(0);
    expect(h.revoked).toEqual(["blob:photo-1"]);
    expect(h.requests.ownedCount()).toBe(0);
  });

  it("stale work never lands on an employee re-created with the same ID", async () => {
    const h = harness();
    const done = h.requests.select("n01", png());
    await h.tick();
    h.requests.reset();
    // a new employee gets n01 again and picks nothing
    h.decodes[0]?.release(true);
    await done;
    expect(h.photos.has("n01")).toBe(false);
    // the re-created employee can still set their own photo
    const again = h.requests.select("n01", png());
    await h.tick();
    h.decodes[1]?.release(true);
    expect(await again).toEqual({ status: "applied" });
    expect(h.photos.get("n01")).toBe("blob:photo-2");
    expect(h.revoked).toEqual(["blob:photo-1"]);
  });

  it("Remove photo during a decode wins", async () => {
    const h = harness();
    const first = h.requests.select("e01", png());
    await h.tick();
    h.decodes[0]?.release(true);
    await first;
    h.reconcile();
    const second = h.requests.select("e01", png());
    await h.tick();
    h.requests.invalidate("e01");
    h.photos.delete("e01");
    h.reconcile();
    h.decodes[1]?.release(true);
    expect(await second).toEqual({ status: "stale" });
    expect(h.photos.has("e01")).toBe(false);
    expect(h.revoked.sort()).toEqual(["blob:photo-1", "blob:photo-2"]);
  });

  it("the newest selection wins even when an older decode finishes last", async () => {
    const h = harness();
    const older = h.requests.select("e01", png());
    await h.tick();
    const newer = h.requests.select("e01", png());
    await h.tick();
    h.decodes[1]?.release(true);
    expect(await newer).toEqual({ status: "applied" });
    h.decodes[0]?.release(true);
    expect(await older).toEqual({ status: "stale" });
    expect(h.photos.get("e01")).toBe("blob:photo-2");
    expect(h.revoked).toEqual(["blob:photo-1"]);
    // another employee's pending work is untouched by e01's selections
    const other = h.requests.select("e02", png());
    await h.tick();
    h.requests.invalidate("e01");
    h.decodes[2]?.release(true);
    expect(await other).toEqual({ status: "applied" });
  });

  it("invalid input keeps the previous photo; replaced and failed URLs are revoked exactly once", async () => {
    const h = harness();
    const first = h.requests.select("e01", png());
    await h.tick();
    h.decodes[0]?.release(true);
    await first;
    h.reconcile();

    const svg = new File(["<svg/>"], "x.svg", { type: "image/svg+xml" });
    expect((await h.requests.select("e01", svg)).status).toBe("rejected");
    const broken = h.requests.select("e01", png());
    await h.tick();
    h.decodes[1]?.release(false);
    expect((await broken).status).toBe("rejected");
    h.reconcile();
    expect(h.photos.get("e01")).toBe("blob:photo-1");
    expect(h.revoked).toEqual(["blob:photo-2"]);

    const replace = h.requests.select("e01", png());
    await h.tick();
    h.decodes[2]?.release(true);
    await replace;
    h.reconcile();
    h.reconcile();
    h.requests.reset();
    h.requests.reset();
    expect(h.revoked).toEqual(["blob:photo-2", "blob:photo-1", "blob:photo-3"]);
  });
});
