import assert from "node:assert/strict";
import test from "node:test";
import { terminalBadge } from "../src/ui/shell/terminalBadge.ts";
import type { TerminalPunch } from "../electron/services/terminalPunch.ts";

const now = Date.parse("2026-12-30T08:10:00Z");
const sample: TerminalPunch = {
  confirmed: true, kind: "arrival", viewer_device_id: "mine",
  occurred_at: "2026-12-30T07:55:00Z", source_checked_at: "2026-12-30T08:09:00Z",
};
const read = (value: TerminalPunch | undefined, device = "mine", time = now, online = true) =>
  terminalBadge(value, device, "Africa/Cairo", time, online);

test("the authenticated timeline can show arrival time in local time without starting work", () => {
  assert.deepEqual(read(sample), { tone: "in", title: "Office arrival · 09:55" });
  assert.equal(read({ ...sample, kind: "return" })?.tone, "in");
  assert.equal(read({ ...sample, kind: "break" })?.tone, "break");
  assert.equal(read({ ...sample, kind: "departure" })?.tone, "out");
});

test("never carry yesterday, a different device, a malformed event or setup into the badge", () => {
  assert.equal(read(undefined), null);
  assert.equal(read(sample, "other"), null);
  assert.equal(read(sample, "mine", Date.parse("2026-12-30T22:00:00Z")), null);
  assert.equal(read({ ...sample, kind: "connection" } as unknown as TerminalPunch), null);
  assert.equal(read({ ...sample, confirmed: false } as unknown as TerminalPunch), null);
  assert.equal(read({ ...sample, occurred_at: "2026-12-30T07:55:00" }), null);
  assert.equal(read({ ...sample, occurred_at: "2026-12-30T08:11:00Z" }), null);
  assert.equal(read({ ...sample, source_checked_at: "bad" }), null);
  assert.equal(terminalBadge(sample, "mine", "unknown", now, true), null);
});

test("the December cutoff is local midnight and old evidence cannot glow green", () => {
  const before = "2026-12-25T21:59:59Z";
  const start = "2026-12-25T22:00:00Z";
  for (const at of [before, start]) {
    const badge = read({ ...sample, occurred_at: at, source_checked_at: at }, "mine", Date.parse(at));
    assert.equal(badge?.tone, at === start ? "in" : undefined);
  }
  assert.equal(read(sample, "mine", now, false)?.tone, "stale");
  assert.equal(read(sample, "mine", now + 600_000)?.tone, "stale");
});
