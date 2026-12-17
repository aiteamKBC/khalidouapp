// Spec 022: own-device exams, availability windows and the HR pieces around
// them (Codes & sessions, Employees list, person panel, editor note, assign
// dialogs). Pure types and rules only; the server decides everything.

export type SessionAccess = "code" | "own_device";

/** GET/PUT /assessments/settings. */
export type AssessmentSettings = { own_device_exams: boolean; time_zone: string };

/** `assigned_device` on Employees list rows and the person panel. */
export type AssignedDevice = { name: string; agent_version: string } | null;

/** GET /assessments/tests/{id}/tracker-readiness. */
export type TrackerReadiness = {
  minimum_version: string;
  below_count: number;
  assigned_count: number;
};

/** The window fields every exam request list carries. */
export type ExamWindow = {
  available_from?: string | null;
  available_until?: string | null;
  window_state?: "open" | "not_yet" | "closed";
};

/** The two datetime inputs of an optional window ("" = not set). */
export type WindowInputs = { from: string; until: string };
export const NO_WINDOW: WindowInputs = { from: "", until: "" };

/** How an open exam session was opened, for its chip on Codes & sessions. */
export function accessChip(session: {
  access?: SessionAccess | null;
  device_name?: string | null;
}) {
  const own = session.access === "own_device";
  return {
    label: own ? "Own device" : "HR code",
    tone: own ? ("own" as const) : ("code" as const),
    device: own ? session.device_name || null : null,
  };
}

export const assignedDeviceText = (device: AssignedDevice | undefined) =>
  device ? `Assigned device: ${device.name}` : "No assigned device";

/**
 * `exam_device` on Employees list rows and the person panel: "chosen" = HR
 * marked one computer, "only" = his only active computer, "unchosen" = two or
 * more active computers and none marked yet, "none" = no active computer.
 */
export type ExamDeviceState = "chosen" | "only" | "unchosen" | "none";
export type ExamDeviceInfo = { state: ExamDeviceState; active_devices: number };

/** True when HR still has to mark one of his computers as the exam device. */
export const needsExamDeviceChoice = (info: ExamDeviceInfo | null | undefined) =>
  info?.state === "unchosen";

/**
 * The Devices page showing this employee's computers (where HR marks one),
 * as router `search`. Pure, so the link is tested without the router.
 */
export const examDeviceChoiceSearch = (employeeId: string) => ({ employee: employeeId });

/** The editor note beside "Exits allowed". */
export function readinessNote(readiness: TrackerReadiness): string {
  const head = `Employees need tracker ${readiness.minimum_version} or later for this limit to be fair on tracked computers.`;
  if (readiness.assigned_count === 0) return `${head} Nobody is assigned this test yet.`;
  return `${head} ${readiness.below_count} of ${readiness.assigned_count} assigned employees are below it.`;
}

// ---- company time zone ------------------------------------------------------------

function zoneParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour") % 24,
    minute: value("minute"),
    second: value("second"),
  };
}

/** Milliseconds the zone is ahead of UTC at instant `ms`. */
function zoneOffset(ms: number, timeZone: string) {
  const p = zoneParts(ms, timeZone);
  return (
    Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000
  );
}

/** The zone if Intl knows it, else null. Writes never guess a zone. */
export function usableZone(timeZone: string | null | undefined): string | null {
  if (!timeZone) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return null;
  }
}

/** For display only: an unknown zone reads as UTC rather than failing. */
const safeZone = (timeZone: string | null | undefined) => usableZone(timeZone) ?? "UTC";

/**
 * "2027-01-14T09:00" typed in a datetime input, read as a wall-clock time in
 * the company's zone, as an ISO instant (UTC). "", a bad value or a zone that
 * isn't known yet gives null (never a UTC guess).
 */
export function zonedInputToIso(local: string, timeZone: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!match) return null;
  const zone = usableZone(timeZone);
  if (!zone) return null;
  const [, y, mo, d, h, mi] = match.map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(wall)) return null;
  // Two passes settle the offset across a daylight-saving change.
  let guess = wall - zoneOffset(wall, zone);
  guess = wall - zoneOffset(guess, zone);
  return new Date(guess).toISOString();
}

/** An ISO instant as the company zone's "YYYY-MM-DDTHH:mm" (for a datetime input). */
export function isoToZonedInput(iso: string | null | undefined, timeZone: string) {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const p = zoneParts(ms, timeZone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** "14 Jan 2027, 09:00" in the company zone (HR screens are English). */
export function zonedText(iso: string | null | undefined, timeZone: string | null | undefined) {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: safeZone(timeZone),
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/** One line for a request's window: "From 14 Jan 2027, 09:00 until …", or "" for none. */
export function windowSummary(slot: ExamWindow, timeZone: string | null | undefined) {
  const from = zonedText(slot.available_from, timeZone);
  const until = zonedText(slot.available_until, timeZone);
  if (from && until) return `${from} to ${until}`;
  if (from) return `From ${from}`;
  if (until) return `Until ${until}`;
  return "";
}

export const windowStateText = (state: ExamWindow["window_state"]) =>
  state === "not_yet" ? "Not open yet" : state === "closed" ? "Window closed" : "Open";

/**
 * A request's saved window as the two inputs, or null while the company zone
 * is unknown (the fields stay disabled and are filled once it loads).
 */
export function windowInputsFor(
  slot: ExamWindow,
  timeZone: string | null | undefined,
): WindowInputs | null {
  const zone = usableZone(timeZone);
  if (!zone) return null;
  return {
    from: isoToZonedInput(slot.available_from, zone),
    until: isoToZonedInput(slot.available_until, zone),
  };
}

export const ZONE_PENDING = "Waiting for the company time zone before times can be saved.";

/** The body of an optional window from two datetime inputs; problems block saving. */
export function windowBody(
  fromInput: string,
  untilInput: string,
  timeZone: string | null | undefined,
  now = Date.now(),
): { body: { available_from: string | null; available_until: string | null }; problems: string[] } {
  if (!usableZone(timeZone))
    return { body: { available_from: null, available_until: null }, problems: [ZONE_PENDING] };
  const problems: string[] = [];
  const from = fromInput.trim() ? zonedInputToIso(fromInput, timeZone) : null;
  const until = untilInput.trim() ? zonedInputToIso(untilInput, timeZone) : null;
  if (fromInput.trim() && !from) problems.push("Enter the start as a full date and time.");
  if (untilInput.trim() && !until) problems.push("Enter the end as a full date and time.");
  if (from && until && Date.parse(until) <= Date.parse(from))
    problems.push("The end must be after the start.");
  else if (until && Date.parse(until) <= now) problems.push("The end must be in the future.");
  return { body: { available_from: from, available_until: until }, problems };
}
