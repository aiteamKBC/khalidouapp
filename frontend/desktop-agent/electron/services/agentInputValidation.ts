// Spec 022: validation of renderer input for the Assessments and Profile IPC
// channels. The main process checks every value before it reaches the API; the
// renderer uses the same rules to show errors early. No imports: shared by the
// main process, the renderer and node tests.

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ABOUT_ME_MAX = 1000;
export const JD_COMMENT_MIN = 10;
export const JD_COMMENT_MAX = 2000;
export const JD_SECTION_MAX = 200;
export const CORRECTION_VALUE_MAX = 500;
export const CORRECTION_COMMENT_MAX = 1000;
export const EXAM_NOTE_MAX = 1000;

export const CORRECTION_FIELDS = [
  "name",
  "job_title",
  "employee_code",
  "email",
  "teams",
  "team_leader",
  "join_date",
  "status",
  "time_zone",
  "schedule",
  "leave",
  "specialisation",
  "seniority",
  "stack",
  "device",
  "other",
] as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[number];

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Characters as the server counts them (code points, not UTF-16 units). */
export function textLength(value: string): number {
  return Array.from(value).length;
}

export function checkUuid(value: unknown): Checked<string> {
  return isUuid(value) ? { ok: true, value: value.toLowerCase() } : { ok: false, error: "INVALID_ID" };
}

export function checkAboutMe(value: unknown): Checked<string> {
  if (typeof value !== "string") return { ok: false, error: "INVALID_TEXT" };
  const text = value.replace(/\r\n/g, "\n").trim();
  if (textLength(text) > ABOUT_ME_MAX) return { ok: false, error: "ABOUT_ME_TOO_LONG" };
  return { ok: true, value: text };
}

export function checkJdComment(input: unknown): Checked<{ comment: string; section: string | null }> {
  if (!input || typeof input !== "object") return { ok: false, error: "INVALID_INPUT" };
  const { comment, section } = input as { comment?: unknown; section?: unknown };
  if (typeof comment !== "string") return { ok: false, error: "COMMENT_REQUIRED" };
  const text = comment.trim();
  const length = textLength(text);
  if (length < JD_COMMENT_MIN) return { ok: false, error: "COMMENT_TOO_SHORT" };
  if (length > JD_COMMENT_MAX) return { ok: false, error: "COMMENT_TOO_LONG" };
  let sectionValue: string | null = null;
  if (section !== undefined && section !== null && section !== "") {
    if (typeof section !== "string") return { ok: false, error: "INVALID_SECTION" };
    sectionValue = section.trim() || null;
    if (sectionValue && textLength(sectionValue) > JD_SECTION_MAX) return { ok: false, error: "INVALID_SECTION" };
  }
  return { ok: true, value: { comment: text, section: sectionValue } };
}

export function checkCorrection(
  input: unknown,
): Checked<{ field: CorrectionField; requested_value: string; comment: string | null }> {
  if (!input || typeof input !== "object") return { ok: false, error: "INVALID_INPUT" };
  const { field, requestedValue, comment } = input as {
    field?: unknown;
    requestedValue?: unknown;
    comment?: unknown;
  };
  if (typeof field !== "string" || !(CORRECTION_FIELDS as readonly string[]).includes(field)) {
    return { ok: false, error: "INVALID_FIELD" };
  }
  if (typeof requestedValue !== "string") return { ok: false, error: "VALUE_REQUIRED" };
  const value = requestedValue.trim();
  if (textLength(value) < 1) return { ok: false, error: "VALUE_REQUIRED" };
  if (textLength(value) > CORRECTION_VALUE_MAX) return { ok: false, error: "VALUE_TOO_LONG" };
  let commentValue: string | null = null;
  if (comment !== undefined && comment !== null && comment !== "") {
    if (typeof comment !== "string") return { ok: false, error: "INVALID_COMMENT" };
    commentValue = comment.trim() || null;
    if (commentValue && textLength(commentValue) > CORRECTION_COMMENT_MAX) {
      return { ok: false, error: "COMMENT_TOO_LONG" };
    }
  }
  return { ok: true, value: { field: field as CorrectionField, requested_value: value, comment: commentValue } };
}

export function checkExamRequest(
  input: unknown,
): Checked<{ instrument_id: string; note: string; request_key: string }> {
  if (!input || typeof input !== "object") return { ok: false, error: "INVALID_INPUT" };
  const { instrumentId, note, requestKey } = input as {
    instrumentId?: unknown;
    note?: unknown;
    requestKey?: unknown;
  };
  if (!isUuid(instrumentId)) return { ok: false, error: "INVALID_ID" };
  if (typeof requestKey !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(requestKey)) {
    return { ok: false, error: "INVALID_REQUEST_KEY" };
  }
  const text = note === undefined || note === null ? "" : note;
  if (typeof text !== "string") return { ok: false, error: "INVALID_NOTE" };
  if (textLength(text.trim()) > EXAM_NOTE_MAX) return { ok: false, error: "NOTE_TOO_LONG" };
  return { ok: true, value: { instrument_id: instrumentId.toLowerCase(), note: text.trim(), request_key: requestKey } };
}

export function checkCancelRequest(input: unknown): Checked<{ requestId: string; expectedRevision: number }> {
  if (!input || typeof input !== "object") return { ok: false, error: "INVALID_INPUT" };
  const { requestId, expectedRevision } = input as { requestId?: unknown; expectedRevision?: unknown };
  if (!isUuid(requestId)) return { ok: false, error: "INVALID_ID" };
  if (!Number.isInteger(expectedRevision) || Number(expectedRevision) < 1 || Number(expectedRevision) > 1_000_000) {
    return { ok: false, error: "INVALID_REVISION" };
  }
  return { ok: true, value: { requestId: requestId.toLowerCase(), expectedRevision: Number(expectedRevision) } };
}

export function checkLanguage(value: unknown): "en" | "ar" {
  return value === "ar" ? "ar" : "en";
}

/** A safe default file name for a saved job description PDF. */
export function jdPdfFileName(input: { number?: unknown; title?: unknown }): string {
  const number = Number.isInteger(input.number) ? Number(input.number) : null;
  const title = typeof input.title === "string" ? input.title : "";
  const cleaned = Array.from(title, (char) => (char.charCodeAt(0) < 32 ? " " : char))
    .join("")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  const base = cleaned ? `Job description - ${cleaned}` : "Job description";
  return `${base}${number ? ` v${number}` : ""}.pdf`;
}

/** The first bytes of a PDF file. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}
