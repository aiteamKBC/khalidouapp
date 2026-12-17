// Spec 022: the Devices page exam device rules (URL filters, row notes,
// who may mark, dialog copy and errors). Invented data only.
// node --experimental-strip-types --test src/lib/exam-device.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canMarkExamDevice,
  devicesFilterParams,
  examDeviceNote,
  markExamDeviceCopy,
  markExamDeviceError,
  notExamDeviceText,
  parseDevicesSearch,
} from "./exam-device.ts";

const PERSON = "11111111-2222-4333-8444-555555555555";

test("URL: employee and exam=unchosen kept, anything else dropped", () => {
  assert.deepEqual(parseDevicesSearch({ employee: PERSON.toUpperCase(), exam: "unchosen" }), {
    employee: PERSON,
    exam: "unchosen",
  });
  assert.deepEqual(parseDevicesSearch({ employee: "not-a-uuid", exam: "chosen" }), {});
  assert.deepEqual(parseDevicesSearch({}), {});
});

test("URL: show and the search box are kept; exam=unchosen wins over show", () => {
  assert.deepEqual(parseDevicesSearch({ show: "stale", q: "  Invented-PC  " }), {
    show: "stale",
    q: "Invented-PC",
  });
  assert.deepEqual(parseDevicesSearch({ show: "outdated" }), { show: "outdated" });
  assert.deepEqual(parseDevicesSearch({ show: "revoked" }), { show: "revoked" });
  assert.deepEqual(parseDevicesSearch({ show: "everything", q: "   " }), {});
  assert.deepEqual(parseDevicesSearch({ exam: "unchosen", show: "stale" }), { exam: "unchosen" });
  assert.equal(parseDevicesSearch({ q: "x".repeat(300) }).q?.length, 100);
});

test("API params: exam=unchosen maps to exam_device=unchosen", () => {
  assert.deepEqual(devicesFilterParams({ exam: "unchosen" }), {
    employee_id: undefined,
    exam_device: "unchosen",
  });
  assert.deepEqual(devicesFilterParams({ employee: PERSON }), {
    employee_id: PERSON,
    exam_device: undefined,
  });
});

test("row note: marked, only computer, several none chosen, or nothing", () => {
  const unchosen = { state: "unchosen" as const, activeDevices: 2 };
  assert.equal(
    examDeviceNote({
      examDeviceMarked: true,
      active: true,
      employeeExamDevice: { state: "chosen", activeDevices: 2 },
    }),
    "marked",
  );
  assert.equal(
    examDeviceNote({ active: true, employeeExamDevice: { state: "only", activeDevices: 1 } }),
    "only",
  );
  assert.equal(examDeviceNote({ active: true, employeeExamDevice: unchosen }), "unchosen");
  // Another of his computers is marked: this row says nothing.
  assert.equal(
    examDeviceNote({ active: true, employeeExamDevice: { state: "chosen", activeDevices: 3 } }),
    null,
  );
  // A revoked computer never carries the employee's state.
  assert.equal(examDeviceNote({ active: false, employeeExamDevice: unchosen }), null);
  assert.equal(examDeviceNote({ active: true }), null);
  assert.equal(notExamDeviceText({ active: false }), "No (not active)");
  assert.equal(
    notExamDeviceText({ active: true, employeeExamDevice: { state: "chosen", activeDevices: 2 } }),
    "No (another computer is marked)",
  );
});

test("mark: HR or a general admin, on an active computer not already marked", () => {
  const active = { active: true, examDeviceMarked: false };
  assert.equal(canMarkExamDevice({ role: "hr", isSuperAdmin: false }, active), true);
  assert.equal(canMarkExamDevice({ role: "general_admin", isSuperAdmin: false }, active), true);
  assert.equal(canMarkExamDevice({ role: "team_owner", isSuperAdmin: true }, active), true);
  assert.equal(canMarkExamDevice({ role: "team_owner", isSuperAdmin: false }, active), false);
  assert.equal(canMarkExamDevice(null, active), false);
  assert.equal(
    canMarkExamDevice(
      { role: "hr", isSuperAdmin: false },
      { active: true, examDeviceMarked: true },
    ),
    false,
  );
  assert.equal(
    canMarkExamDevice(
      { role: "hr", isSuperAdmin: false },
      { active: false, examDeviceMarked: false },
    ),
    false,
  );
});

test("mark: not offered on someone's only computer, offered when several", () => {
  const hr = { role: "hr", isSuperAdmin: false };
  const only = { state: "only" as const, activeDevices: 1 };
  const unchosen = { state: "unchosen" as const, activeDevices: 2 };
  const chosen = { state: "chosen" as const, activeDevices: 2 };
  const device = { active: true, examDeviceMarked: false };
  assert.equal(canMarkExamDevice(hr, { ...device, employeeExamDevice: only }), false);
  assert.equal(canMarkExamDevice(hr, { ...device, employeeExamDevice: unchosen }), true);
  // Another of his computers is marked: HR may move the mark here.
  assert.equal(canMarkExamDevice(hr, { ...device, employeeExamDevice: chosen }), true);
});

test("dialog names the computer and the employee and says the mark moves", () => {
  const copy = markExamDeviceCopy("Invented-Laptop-7", "Mona Invented");
  assert.equal(copy.title, "Make Invented-Laptop-7 the exam device?");
  assert.match(copy.body, /Mona Invented can open exams without an HR code/);
  assert.match(copy.body, /the mark moves from it to Invented-Laptop-7/);
  assert.match(copy.body, /audit log/);
  assert.match(markExamDeviceCopy("PC-1", null).body, /this employee/);
});

test("save errors are explained in the dialog", () => {
  const coded = (code: string, message = "x") => Object.assign(new Error(message), { code });
  assert.match(markExamDeviceError(coded("HR_REQUIRED")), /Only HR or a general admin/);
  assert.match(markExamDeviceError(coded("DEVICE_NOT_ACTIVE")), /not active any more/);
  assert.equal(
    markExamDeviceError(new Error("Network down")),
    "Couldn't mark the exam device: Network down",
  );
  assert.equal(markExamDeviceError(undefined), "Couldn't mark the exam device. Try again.");
});
