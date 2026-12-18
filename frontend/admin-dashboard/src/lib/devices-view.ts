// The Devices page: headline counts, the "Show" filters and the search box.
// Pure rules over the list the page already has; tested in devices-view.test.ts.
import type { Device, Employee } from "@/types";

/** An active computer that has not reported for this many days is "not seen recently". */
export const STALE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type DevicesShow = "unchosen" | "outdated" | "stale" | "revoked";

type Row = Pick<
  Device,
  | "id"
  | "name"
  | "employeeId"
  | "status"
  | "active"
  | "updateRequired"
  | "lastSeen"
  | "registeredAt"
  | "examDeviceMarked"
  | "employeeExamDevice"
  | "lastIpAddress"
  | "macAddress"
  | "windowsUsername"
>;

/** Whole days since the computer last reported (or registered, if it never did). */
export function daysSinceSeen(device: Pick<Device, "lastSeen" | "registeredAt">, now: number) {
  const at = Date.parse(device.lastSeen ?? device.registeredAt);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.floor((now - at) / DAY_MS));
}

/** Active, not revoked, and silent for STALE_DAYS or more. */
export function isStale(device: Pick<Device, "active" | "lastSeen" | "registeredAt">, now: number) {
  if (!device.active) return false;
  const days = daysSinceSeen(device, now);
  return days !== null && days >= STALE_DAYS;
}

/** Active computer on an older tracker than the published release. */
export const isOutdated = (device: Pick<Device, "active" | "updateRequired">) =>
  device.active && device.updateRequired;

/** Active computer of someone with two or more active computers and none chosen. */
export const needsExamDevice = (device: Pick<Device, "active" | "employeeExamDevice">) =>
  device.active && device.employeeExamDevice?.state === "unchosen";

export type DeviceCounts = {
  total: number;
  online: number;
  offline: number;
  revoked: number;
  stale: number;
  outdated: number;
  /** People, not computers. */
  peopleNeedingExamDevice: number;
};

/** online + offline + revoked always adds up to total. */
export function deviceCounts(devices: readonly Row[], now: number): DeviceCounts {
  const people = new Set<string>();
  const counts: DeviceCounts = {
    total: devices.length,
    online: 0,
    offline: 0,
    revoked: 0,
    stale: 0,
    outdated: 0,
    peopleNeedingExamDevice: 0,
  };
  for (const device of devices) {
    counts[device.status] += 1;
    if (isStale(device, now)) counts.stale += 1;
    if (isOutdated(device)) counts.outdated += 1;
    if (needsExamDevice(device)) people.add(device.employeeId);
  }
  counts.peopleNeedingExamDevice = people.size;
  return counts;
}

export function matchesShow(device: Row, show: DevicesShow | undefined, now: number) {
  if (show === "unchosen") return needsExamDevice(device);
  if (show === "outdated") return isOutdated(device);
  if (show === "stale") return isStale(device, now);
  if (show === "revoked") return device.status === "revoked";
  return true;
}

const fold = (value: string) => value.toLocaleLowerCase().replace(/[\s:-]+/g, "");

/** Search on computer name, employee name, IP, MAC and Windows user; spaces, ":" and "-" ignored. */
export function matchesQuery(device: Row, employeeName: string | undefined, query: string) {
  const needle = fold(query.trim());
  if (!needle) return true;
  return [
    device.name,
    employeeName,
    device.lastIpAddress,
    device.macAddress,
    device.windowsUsername,
  ]
    .filter((value): value is string => Boolean(value))
    .some((value) => fold(value).includes(needle));
}

/**
 * Rows for the table: the filters applied, then people who need an exam device
 * first when that filter is on (grouped by person so their computers sit together).
 */
export function visibleDevices<T extends Row>(
  devices: readonly T[],
  options: {
    show?: DevicesShow;
    employee?: string;
    query?: string;
    employeeName: (id: string) => string | undefined;
    now: number;
  },
): T[] {
  const rows = devices.filter(
    (device) =>
      (!options.employee || device.employeeId === options.employee) &&
      matchesShow(device, options.show, options.now) &&
      matchesQuery(device, options.employeeName(device.employeeId), options.query ?? ""),
  );
  if (options.show !== "unchosen") return rows;
  return [...rows].sort(
    (a, b) =>
      (options.employeeName(a.employeeId) ?? "").localeCompare(
        options.employeeName(b.employeeId) ?? "",
      ) || a.employeeId.localeCompare(b.employeeId),
  );
}

export const SHOW_TEXT: Record<
  DevicesShow | "all",
  { label: string; help?: string; empty: string }
> = {
  all: { label: "All devices", empty: "No devices registered yet." },
  unchosen: {
    label: "Needs an exam device",
    help:
      "These people have two or more active computers and none is their exam device yet. " +
      "Until you mark one they can open exams only with an HR code.",
    empty: "Nobody is waiting for an exam device choice.",
  },
  outdated: {
    label: "Outdated tracker",
    help:
      "These active computers run an older Khaliduo than the published release. They update " +
      "themselves when online; if one stays outdated after an hour online, reinstall Khaliduo on it.",
    empty: "Every active computer is on the current release.",
  },
  stale: {
    label: `Not seen for ${STALE_DAYS}+ days`,
    help:
      `These active computers haven't reported for ${STALE_DAYS} days or more. If the employee ` +
      "no longer uses one, revoke it. When someone is left with one active computer, it becomes " +
      "their exam device automatically.",
    empty: `Every active computer has reported in the last ${STALE_DAYS} days.`,
  },
  revoked: {
    label: "Revoked",
    help: "Revoked computers can't sign in or track until you reactivate them.",
    empty: "No revoked computers.",
  },
};

/**
 * Who may be given a computer: anyone whose account is active, including a new
 * employee who accepted the invitation but has no computer yet ("app_pending").
 * Matches the server, which refuses only non-active employees. Never the owner.
 */
export function canReceiveDevice(
  employee: Pick<Employee, "id" | "accountStatus">,
  ownerId: string | undefined,
): boolean {
  return (
    (employee.accountStatus === "active" || employee.accountStatus === "app_pending") &&
    employee.id !== ownerId
  );
}
