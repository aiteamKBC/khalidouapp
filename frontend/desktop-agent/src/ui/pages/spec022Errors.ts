// Spec 022: the main process answers with a code and an English message. The
// screens show the code's own string in the chosen language; an unknown code
// shows the server's English text only on the English screen, and a generic
// line otherwise. No React here: shared with node tests.
import type { Language, MessageKey } from "../../i18n";

const CODE_KEYS: Record<string, MessageKey> = {
  NETWORK: "common.offline",
  NOT_SIGNED_IN: "err.notSignedIn",
  UNAUTHORIZED: "err.notSignedIn",
  OPENING: "as.window.opening",
  EXAM_DEVICE_NOT_CONFIRMED: "as.refusal.EXAM_DEVICE_NOT_CONFIRMED",
  ABOUT_ME_TOO_LONG: "pr.about.tooLong",
  NOTE_TOO_LONG: "err.noteTooLong",
  VALUE_REQUIRED: "pr.corr.valueRequired",
  VALUE_TOO_LONG: "err.valueTooLong",
  COMMENT_REQUIRED: "jd.form.tooShort",
  COMMENT_TOO_SHORT: "jd.form.tooShort",
  COMMENT_TOO_LONG: "err.commentTooLong",
  JD_COMMENT_LENGTH: "err.commentTooLong",
  JD_CHANGED: "err.jdChanged",
  JD_NOT_WAITING: "err.jdNotWaiting",
  JD_REQUEST_OPEN: "err.jdRequestOpen",
  NOT_PDF: "err.pdfNotReady",
  WRITE_FAILED: "err.writeFailed",
  INVALID_ID: "err.checkDetails",
  INVALID_TEXT: "err.checkDetails",
  INVALID_INPUT: "err.checkDetails",
  INVALID_SECTION: "err.checkDetails",
  INVALID_FIELD: "err.checkDetails",
  INVALID_COMMENT: "err.checkDetails",
  INVALID_REQUEST_KEY: "err.checkDetails",
  INVALID_NOTE: "err.checkDetails",
  INVALID_REVISION: "err.checkDetails",
};

/** The string key for a known code; null = not one the screens translate. */
export function spec022ErrorKey(code: string | null | undefined): MessageKey | null {
  return code ? (CODE_KEYS[code] ?? null) : null;
}

/** The text to show for a failed spec 022 call. */
export function spec022ErrorText(
  result: { code?: string | null; message?: string | null } | null | undefined,
  t: (key: MessageKey) => string,
  language: Language,
  fallback: MessageKey = "err.generic",
): string {
  const key = spec022ErrorKey(result?.code);
  if (key) return t(key);
  if (language === "en" && result?.message) return result.message;
  return t(fallback);
}
