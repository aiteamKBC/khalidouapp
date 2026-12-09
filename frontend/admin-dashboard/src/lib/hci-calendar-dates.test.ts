import test from "node:test";
import assert from "node:assert/strict";
import { dateLabel } from "../features/hci/model/dates.ts";

test("joining and inclusive end dates keep their HR calendar day in either hemisphere", () => {
  assert.equal(dateLabel("2025-02-03", "America/Los_Angeles"), "3 Feb 2025");
  assert.equal(dateLabel("2025-02-03", "Pacific/Auckland"), "3 Feb 2025");
  assert.equal(dateLabel("2026-11-30", "America/New_York"), "30 Nov 2026");
  assert.equal(dateLabel(null), "Not recorded");
});
test("actual assignment timestamps still use the viewer timezone", () => {
  assert.equal(dateLabel("2025-02-03T00:30:00Z", "America/Los_Angeles"), "2 Feb 2025");
  assert.equal(dateLabel("2025-02-03T00:30:00Z", "Africa/Cairo"), "3 Feb 2025");
});
