// Spec 022: the exam device on the Devices page. An employee's exam device
// (the only computer that opens exams without an HR code) is the computer HR
// marked "Exam device"; else his only active computer; else none. With two or
// more active computers and none marked he is "several devices, none chosen"
// until HR or a general admin marks one. The server decides; these rules only
// read its answer. Tested in exam-device.test.ts.
import type { Device, EmployeeExamDeviceState } from "@/types";
import { hasHrAuthority } from "./permissions.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** URL search of /devices. */
export type DevicesSearch = {
  /** Only this employee's computers. */
  employee?: string;
  /** Only the active computers of people with several and none chosen. */
  exam?: "unchosen";
  /** Other views of the list: outdated tracker, not seen recently, revoked. */
  show?: "outdated" | "stale" | "revoked";
  /** The search box. */
  q?: string;
};

/** Route validateSearch: only well-formed values. */
export function parseDevicesSearch(raw: Record<string, unknown>): DevicesSearch {
  const search: DevicesSearch = {};
  if (typeof raw.employee === "string" && UUID.test(raw.employee.trim()))
    search.employee = raw.employee.trim().toLowerCase();
  if (raw.exam === "unchosen") search.exam = "unchosen";
  else if (raw.show === "outdated" || raw.show === "stale" || raw.show === "revoked")
    search.show = raw.show;
  if (typeof raw.q === "string" && raw.q.trim()) search.q = raw.q.trim().slice(0, 100);
  return search;
}

/** GET /devices params for the page's search (the team scope is added by the API helper). */
export const devicesFilterParams = (search: DevicesSearch) => ({
  employee_id: search.employee,
  exam_device: search.exam,
});

export const examDeviceStateOf = (
  device: Pick<Device, "employeeExamDevice">,
): EmployeeExamDeviceState | null => device.employeeExamDevice?.state ?? null;

/**
 * What the row says about the exam device:
 * - "marked": HR marked this computer;
 * - "only": his only active computer (so it is the exam device without a mark);
 * - "unchosen": he has several active computers and none is marked;
 * - null: nothing to say (a revoked computer, or another computer is marked).
 */
export function examDeviceNote(
  device: Pick<Device, "examDeviceMarked" | "active" | "employeeExamDevice">,
): "marked" | "only" | "unchosen" | null {
  if (device.examDeviceMarked) return "marked";
  if (!device.active) return null;
  const state = examDeviceStateOf(device);
  if (state === "only") return "only";
  if (state === "unchosen") return "unchosen";
  return null;
}

/** The device detail's "Exam device" value when the row has no note. */
export function notExamDeviceText(device: Pick<Device, "active" | "employeeExamDevice">): string {
  if (!device.active) return "No (not active)";
  return examDeviceStateOf(device) === "chosen" ? "No (another computer is marked)" : "No";
}

export const EXAM_DEVICE_TEXT = {
  marked: "Exam device",
  only: "Exam device (only computer)",
  unchosen: "Several devices, none chosen",
  filter: "Several devices, none chosen",
  mark: "Mark as exam device",
} as const;

/**
 * "Mark as exam device": HR or a general admin, on an active computer not already
 * marked, and not when it is the employee's only active computer (it already is
 * the exam device, so the button would only add noise).
 */
export function canMarkExamDevice(
  user: { role: string; isSuperAdmin: boolean } | null | undefined,
  device: Pick<Device, "active" | "examDeviceMarked" | "employeeExamDevice">,
): boolean {
  return (
    hasHrAuthority(user) &&
    device.active === true &&
    !device.examDeviceMarked &&
    examDeviceStateOf(device) !== "only"
  );
}

/** The confirmation of "Mark as exam device", naming the computer and the employee. */
export function markExamDeviceCopy(deviceName: string, employeeName: string | null | undefined) {
  const who = employeeName || "this employee";
  return {
    title: `Make ${deviceName} the exam device?`,
    body:
      `${deviceName} becomes the only computer where ${who} can open exams without an HR code. ` +
      `If another of ${who}'s computers is the exam device now, the mark moves from it to ${deviceName}. ` +
      "The change is recorded in the audit log.",
    confirm: "Mark as exam device",
    done: `${deviceName} is now ${who}'s exam device.`,
  };
}

/** The dialog's error line for a failed mark (server codes from POST /devices/{id}/exam-device). */
export function markExamDeviceError(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  if (code === "HR_REQUIRED") return "Only HR or a general admin can choose the exam device.";
  if (code === "DEVICE_NOT_ACTIVE")
    return "This computer is not active any more. Refresh the list and choose an active computer.";
  const message = error instanceof Error && error.message ? error.message : "";
  return message
    ? `Couldn't mark the exam device: ${message}`
    : "Couldn't mark the exam device. Try again.";
}
