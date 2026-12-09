// Pure rules for preview employees and their photos. No browser APIs here.
import { addDays } from "./format";
import type { DepartmentId, Employee, HcState } from "./types";

export const NAME_MAX = 80;
export const TITLE_MAX = 80;
export const INSTRUCTIONS_MAX = 500;
export const EARLIEST_JOIN = "1990-01-01";
/** A future starter can be recorded up to this many days ahead. */
export const JOIN_AHEAD_DAYS = 365;

export interface NewEmployeeInput {
  name: string;
  jobTitle: string;
  departmentId: string;
  joinedOn: string;
}

export type NewEmployeeErrors = Partial<Record<keyof NewEmployeeInput, string>>;

function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function validateNewEmployee(state: HcState, input: NewEmployeeInput): NewEmployeeErrors {
  const errors: NewEmployeeErrors = {};
  const name = input.name.trim();
  const title = input.jobTitle.trim();
  if (name.length < 2) errors.name = "Enter the employee's full name.";
  else if (name.length > NAME_MAX) errors.name = `Use ${NAME_MAX} characters or fewer.`;
  if (title.length < 2) errors.jobTitle = "Enter a job title.";
  else if (title.length > TITLE_MAX) errors.jobTitle = `Use ${TITLE_MAX} characters or fewer.`;
  if (!state.departments.some((d) => d.id === input.departmentId))
    errors.departmentId = "Choose a department.";
  const latest = addDays(state.today, JOIN_AHEAD_DAYS);
  if (!input.joinedOn) errors.joinedOn = "Enter the date of joining.";
  else if (!isIsoDate(input.joinedOn)) errors.joinedOn = "Enter a valid date.";
  else if (input.joinedOn < EARLIEST_JOIN) errors.joinedOn = "The date of joining is too early.";
  else if (input.joinedOn > latest)
    errors.joinedOn = "The date of joining can be at most one year ahead.";
  return errors;
}

export function nextEmployeeId(state: HcState): string {
  const used = new Set(state.employees.map((e) => e.id));
  let n = state.employees.filter((e) => e.previewCreated).length + 1;
  while (used.has(`n${String(n).padStart(2, "0")}`)) n += 1;
  return `n${String(n).padStart(2, "0")}`;
}

/**
 * A new preview employee: recorded fields only. Specialization, stack and level stay empty
 * (never guessed from the title), with no tracker evidence, no photo and no assessments.
 */
export function buildEmployee(id: string, input: NewEmployeeInput): Employee {
  return {
    id,
    name: input.name.trim().replace(/\s+/g, " "),
    jobTitle: input.jobTitle.trim().replace(/\s+/g, " "),
    departmentId: input.departmentId as DepartmentId,
    employmentStatus: "active",
    joinedOn: input.joinedOn,
    endedOn: null,
    team: "",
    manager: null,
    schedule: "",
    photoUrl: null,
    specialization: null,
    stack: null,
    level: null,
    tracker: null,
    pilot: true,
    previewCreated: true,
  };
}

export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PHOTO_ACCEPT = PHOTO_TYPES.join(",");

/** Reads the real format from the first bytes, whatever the file name or declared type says. */
export function sniffImageType(head: Uint8Array): (typeof PHOTO_TYPES)[number] | null {
  const at = (i: number) => head[i] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => at(i) === b)) return "image/png";
  const ascii = (from: number, text: string) =>
    [...text].every((c, i) => at(from + i) === c.charCodeAt(0));
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  return null;
}

/** Returns a message for the admin, or null when the file may go on to be decoded. */
export function photoProblem(
  file: { type: string; size: number },
  head: Uint8Array,
): string | null {
  if (!(PHOTO_TYPES as readonly string[]).includes(file.type))
    return "Choose a JPEG, PNG or WebP image. Other file types, including SVG, are not accepted.";
  if (file.size > PHOTO_MAX_BYTES) return "This image is larger than 2 MB. Choose a smaller one.";
  if (file.size === 0 || sniffImageType(head) !== file.type)
    return "This file is not a valid JPEG, PNG or WebP image.";
  return null;
}
