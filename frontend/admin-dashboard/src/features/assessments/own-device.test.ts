import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accessChip,
  assignedDeviceText,
  examDeviceChoiceSearch,
  needsExamDeviceChoice,
  isoToZonedInput,
  readinessNote,
  windowBody,
  windowStateText,
  windowInputsFor,
  windowSummary,
  usableZone,
  zonedInputToIso,
  ZONE_PENDING,
} from "./model/own-device.ts";

test("Codes & sessions chip says how the session was opened", () => {
  assert.deepEqual(accessChip({ access: "own_device", device_name: "Invented laptop" }), {
    label: "Own device",
    tone: "own",
    device: "Invented laptop",
  });
  assert.deepEqual(accessChip({ access: "code", device_name: "ignored" }), {
    label: "HR code",
    tone: "code",
    device: null,
  });
  assert.equal(accessChip({}).label, "HR code");
});

test("spec 022: only 'unchosen' asks HR to choose; the link filters Devices to the person", () => {
  assert.equal(needsExamDeviceChoice({ state: "unchosen", active_devices: 2 }), true);
  for (const state of ["chosen", "only", "none"] as const)
    assert.equal(needsExamDeviceChoice({ state, active_devices: 2 }), false);
  assert.equal(needsExamDeviceChoice(undefined), false);
  assert.equal(needsExamDeviceChoice(null), false);
  assert.deepEqual(examDeviceChoiceSearch("11111111-2222-4333-8444-555555555555"), {
    employee: "11111111-2222-4333-8444-555555555555",
  });
});

test("assigned device and the editor note", () => {
  assert.equal(
    assignedDeviceText({ name: "Invented desk PC", agent_version: "2.0.24" }),
    "Assigned device: Invented desk PC",
  );
  assert.equal(assignedDeviceText(null), "No assigned device");
  assert.equal(
    readinessNote({ minimum_version: "2.0.24", below_count: 3, assigned_count: 12 }),
    "Employees need tracker 2.0.24 or later for this limit to be fair on tracked computers. 3 of 12 assigned employees are below it.",
  );
});

test("datetime inputs are read in the company time zone", () => {
  // Cairo is UTC+2 in January.
  assert.equal(zonedInputToIso("2027-01-14T09:00", "Africa/Cairo"), "2027-01-14T07:00:00.000Z");
  assert.equal(isoToZonedInput("2027-01-14T07:00:00Z", "Africa/Cairo"), "2027-01-14T09:00");
  // London in summer (BST, UTC+1). An unknown or missing zone is never read as UTC.
  assert.equal(zonedInputToIso("2027-07-01T12:30", "Europe/London"), "2027-07-01T11:30:00.000Z");
  assert.equal(zonedInputToIso("2027-07-01T12:30", "Not/AZone"), null);
  assert.equal(zonedInputToIso("2027-07-01T12:30", null), null);
  assert.equal(zonedInputToIso("14/01/2027", "UTC"), null);
  assert.equal(
    windowSummary({ available_from: "2027-01-14T07:00:00Z" }, "Africa/Cairo"),
    "From 14 Jan 2027, 09:00",
  );
  assert.equal(windowSummary({}, "UTC"), "");
  assert.equal(windowStateText("not_yet"), "Not open yet");
});

test("a window must end after it starts and in the future", () => {
  const now = Date.parse("2027-01-10T00:00:00Z");
  assert.deepEqual(windowBody("", "", "UTC", now), {
    body: { available_from: null, available_until: null },
    problems: [],
  });
  assert.deepEqual(windowBody("2027-01-14T10:00", "2027-01-14T09:00", "UTC", now).problems, [
    "The end must be after the start.",
  ]);
  assert.deepEqual(windowBody("", "2027-01-01T09:00", "UTC", now).problems, [
    "The end must be in the future.",
  ]);
  assert.deepEqual(windowBody("2027-01-14T09:00", "", "UTC", now).body, {
    available_from: "2027-01-14T09:00:00.000Z",
    available_until: null,
  });
});

test("window times are not written or filled until the company zone is known", () => {
  const now = Date.parse("2027-01-10T00:00:00Z");
  assert.equal(usableZone(null), null);
  assert.equal(usableZone("Not/AZone"), null);
  assert.equal(usableZone("Africa/Cairo"), "Africa/Cairo");
  // Saving is blocked (even an empty window, which would clear a saved one).
  for (const zone of [null, undefined, "Not/AZone"]) {
    assert.deepEqual(windowBody("2027-01-14T09:00", "", zone, now), {
      body: { available_from: null, available_until: null },
      problems: [ZONE_PENDING],
    });
    assert.deepEqual(windowBody("", "", zone, now).problems, [ZONE_PENDING]);
  }
  // A saved window is filled only once the zone is known, in that zone.
  const saved = {
    available_from: "2027-01-14T07:00:00Z",
    available_until: "2027-01-14T15:00:00Z",
  };
  assert.equal(windowInputsFor(saved, null), null);
  assert.deepEqual(windowInputsFor(saved, "Africa/Cairo"), {
    from: "2027-01-14T09:00",
    until: "2027-01-14T17:00",
  });
  assert.deepEqual(windowInputsFor({}, "Africa/Cairo"), { from: "", until: "" });
  // Round trip: the filled inputs save back to the same instants.
  const inputs = windowInputsFor(saved, "Africa/Cairo")!;
  assert.deepEqual(windowBody(inputs.from, inputs.until, "Africa/Cairo", now).body, {
    available_from: "2027-01-14T07:00:00.000Z",
    available_until: "2027-01-14T15:00:00.000Z",
  });
});
