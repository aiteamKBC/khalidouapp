// Pressing Start never hangs, whatever the browser does with full screen.
import assert from "node:assert/strict";
import test from "node:test";
import { answeredWithin, askFullscreen, FULLSCREEN_WAIT_MS } from "./model/stationStart.ts";

const never = () => new Promise<void>(() => undefined);

test("full screen that never answers is given up on, so Start carries on", async () => {
  const from = performance.now();
  assert.equal(await askFullscreen(never, 40), false);
  assert.ok(performance.now() - from < 2_000);
  assert.ok(FULLSCREEN_WAIT_MS <= 2_000, "the person waits at most two seconds");
});

test("full screen granted, refused, thrown or missing never becomes an error", async () => {
  assert.equal(await askFullscreen(() => Promise.resolve(), 1_000), true);
  assert.equal(await askFullscreen(() => Promise.reject(new TypeError("denied")), 1_000), false);
  assert.equal(await askFullscreen(() => undefined, 1_000), false);
  assert.equal(
    await askFullscreen(() => {
      throw new Error("not allowed here");
    }, 1_000),
    false,
  );
});

test("full screen is asked for at once, inside the click", () => {
  let asked = false;
  void askFullscreen(() => {
    asked = true;
    return Promise.resolve();
  });
  assert.equal(asked, true);
});

test("a request without an answer fails after its limit; an answer or a refusal passes through", async () => {
  await assert.rejects(
    answeredWithin(never(), 40, () => new Error("too long")),
    /too long/,
  );
  assert.equal(await answeredWithin(Promise.resolve(7), 1_000, () => new Error("late")), 7);
  await assert.rejects(
    answeredWithin(Promise.reject(new Error("refused")), 1_000, () => new Error("late")),
    /refused/,
  );
});
