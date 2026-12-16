// Spec 022: which exam-device notice the Assessments page shows (R05).
//
// The server decides which of the employee's computers may open exams without
// an HR code: the one HR marked, else his only active computer, else none
// (two or more active computers and none marked). The summary tells the
// tracker that decision as `exam_device: { state, this_device }`. The server
// still enforces the rule on every ticket; this only stops the screen from
// offering a Start that will be refused. Pure, no imports.

export type ExamDevice = { state: string; this_device: boolean };

/**
 * - "unchosen": several computers and HR has not chosen one yet.
 * - "elsewhere": an exam device exists, and it is not this computer.
 * - null: this computer may open exams, or the server did not say (older
 *   server, unknown state): behave as before and let the server decide.
 */
export type ExamDeviceNotice = "unchosen" | "elsewhere" | null;

/** The `exam_device` field as the screens may trust it; undefined when absent or malformed. */
export function readExamDevice(value: unknown): ExamDevice | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { state, this_device } = value as { state?: unknown; this_device?: unknown };
  if (typeof state !== "string" || typeof this_device !== "boolean") return undefined;
  return { state, this_device };
}

export function examDeviceNotice(value: unknown): ExamDeviceNotice {
  const device = readExamDevice(value);
  if (!device) return null;
  if (device.state === "unchosen") return "unchosen";
  if ((device.state === "chosen" || device.state === "only") && !device.this_device) return "elsewhere";
  return null;
}
