// The Devices page counts, filters and search. Expected results written from
// the owner's request (17 Dec 2026), not from the code. Invented data only.
// node --experimental-strip-types --test src/lib/devices-view.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  daysSinceSeen,
  deviceCounts,
  isStale,
  canReceiveDevice,
  matchesQuery,
  STALE_DAYS,
  visibleDevices,
} from "./devices-view.ts";
import type { Device } from "../types/index.ts";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

function device(id: string, over: Partial<Device> = {}): Device {
  return {
    id,
    name: `Invented-PC-${id}`,
    employeeId: `emp-${id}`,
    os: "Windows 11",
    agentVersion: "2.0.24",
    updateRequired: false,
    status: "online",
    lastSeen: daysAgo(0),
    registeredAt: daysAgo(60),
    tokenStatus: "valid",
    active: true,
    examDeviceMarked: false,
    employeeExamDevice: { state: "only", activeDevices: 1 },
    ...over,
  };
}

// Mona has two active computers, none chosen: one in use, one silent for 20 days
// on an old tracker. Sami has one. Rana's old computer is revoked.
const fleet: Device[] = [
  device("mona-new", {
    employeeId: "mona",
    employeeExamDevice: { state: "unchosen", activeDevices: 2 },
  }),
  device("mona-old", {
    employeeId: "mona",
    status: "offline",
    lastSeen: daysAgo(20),
    updateRequired: true,
    agentVersion: "2.0.16",
    employeeExamDevice: { state: "unchosen", activeDevices: 2 },
  }),
  device("sami", { employeeId: "sami", status: "offline", lastSeen: daysAgo(2) }),
  device("rana-old", {
    employeeId: "rana",
    status: "revoked",
    tokenStatus: "revoked",
    active: false,
    lastSeen: daysAgo(90),
    updateRequired: true,
    employeeExamDevice: { state: "none", activeDevices: 0 },
  }),
];
const names: Record<string, string> = {
  mona: "Mona Invented",
  sami: "Sami Invented",
  rana: "Rana Invented",
};
const employeeName = (id: string) => names[id];

test("headline numbers add up: online + offline + revoked = registered", () => {
  const counts = deviceCounts(fleet, NOW);
  assert.equal(counts.total, 4);
  assert.equal(counts.online + counts.offline + counts.revoked, counts.total);
  assert.deepEqual(
    { online: counts.online, offline: counts.offline, revoked: counts.revoked },
    { online: 1, offline: 2, revoked: 1 },
  );
});

test("people needing an exam device are counted once each, not per computer", () => {
  assert.equal(deviceCounts(fleet, NOW).peopleNeedingExamDevice, 1);
});

test("revoked computers are never stale or outdated", () => {
  const counts = deviceCounts(fleet, NOW);
  assert.equal(counts.stale, 1);
  assert.equal(counts.outdated, 1);
});

test(`stale = active and silent for ${STALE_DAYS} days or more`, () => {
  assert.equal(isStale(device("a", { lastSeen: daysAgo(STALE_DAYS) }), NOW), true);
  assert.equal(isStale(device("a", { lastSeen: daysAgo(STALE_DAYS - 1) }), NOW), false);
  assert.equal(isStale(device("a", { lastSeen: daysAgo(40), active: false }), NOW), false);
  // Never reported: counted from registration.
  assert.equal(isStale(device("a", { lastSeen: undefined, registeredAt: daysAgo(30) }), NOW), true);
  assert.equal(daysSinceSeen(device("a", { lastSeen: daysAgo(20) }), NOW), 20);
});

test("each Show filter returns the right computers", () => {
  const ids = (show?: "unchosen" | "outdated" | "stale" | "revoked") =>
    visibleDevices(fleet, { show, employeeName, now: NOW }).map((d) => d.id);
  assert.deepEqual(ids(), ["mona-new", "mona-old", "sami", "rana-old"]);
  assert.deepEqual(ids("unchosen"), ["mona-new", "mona-old"]);
  assert.deepEqual(ids("stale"), ["mona-old"]);
  assert.deepEqual(ids("outdated"), ["mona-old"]);
  assert.deepEqual(ids("revoked"), ["rana-old"]);
});

test("search matches computer, employee, IP and MAC; case, spaces and separators ignored", () => {
  const pc = device("x", {
    name: "DESKTOP-ABC123",
    lastIpAddress: "197.43.154.106",
    macAddress: "18:47:3D:18:CD:8B",
    windowsUsername: "invented.user",
  });
  assert.equal(matchesQuery(pc, "Mona Invented", "desktop-abc"), true);
  assert.equal(matchesQuery(pc, "Mona Invented", "mona inv"), true);
  assert.equal(matchesQuery(pc, "Mona Invented", "197.43.154"), true);
  assert.equal(matchesQuery(pc, "Mona Invented", "18473d"), true);
  assert.equal(matchesQuery(pc, "Mona Invented", "18-47-3d"), true);
  assert.equal(matchesQuery(pc, "Mona Invented", "invented.user"), true);
  assert.equal(matchesQuery(pc, "Mona Invented", "   "), true);
  assert.equal(matchesQuery(pc, "Mona Invented", "sami"), false);
});

test("search, Show and the employee filter combine", () => {
  const rows = visibleDevices(fleet, { show: "unchosen", query: "old", employeeName, now: NOW });
  assert.deepEqual(
    rows.map((d) => d.id),
    ["mona-old"],
  );
  const sami = visibleDevices(fleet, { employee: "sami", employeeName, now: NOW });
  assert.deepEqual(
    sami.map((d) => d.id),
    ["sami"],
  );
});

test("needs-an-exam-device view keeps each person's computers together", () => {
  const mixed = [
    device("z1", {
      employeeId: "zed",
      employeeExamDevice: { state: "unchosen", activeDevices: 2 },
    }),
    device("a1", {
      employeeId: "amy",
      employeeExamDevice: { state: "unchosen", activeDevices: 2 },
    }),
    device("z2", {
      employeeId: "zed",
      employeeExamDevice: { state: "unchosen", activeDevices: 2 },
    }),
    device("a2", {
      employeeId: "amy",
      employeeExamDevice: { state: "unchosen", activeDevices: 2 },
    }),
  ];
  const label = (id: string) => ({ zed: "Zed Invented", amy: "Amy Invented" })[id];
  const rows = visibleDevices(mixed, { show: "unchosen", employeeName: label, now: NOW });
  assert.deepEqual(
    rows.map((d) => d.employeeId),
    ["amy", "amy", "zed", "zed"],
  );
});

// 18 Dec 2026: HR could not reassign a computer to a new employee who had
// accepted the invitation but had no computer yet ("app pending"): the picker
// hid her. The server accepts any employee whose account is active.
test("a computer can go to an active or app-pending employee, not the owner", () => {
  const owner = "emp-old";
  assert.equal(canReceiveDevice({ id: "emp-new", accountStatus: "app_pending" }, owner), true);
  assert.equal(canReceiveDevice({ id: "emp-2", accountStatus: "active" }, owner), true);
  assert.equal(canReceiveDevice({ id: "emp-3", accountStatus: "invited" }, owner), false);
  assert.equal(canReceiveDevice({ id: "emp-4", accountStatus: "inactive" }, owner), false);
  assert.equal(canReceiveDevice({ id: owner, accountStatus: "active" }, owner), false);
});
