// Pure mapping from station API error codes to what the screen says and does.

export type StationErrorAction =
  | "stay"
  | "signIn"
  | "pairing"
  | "disabled"
  | "timeUp"
  /** The redeemed attempt was never started in time and is closed. */
  | "voided"
  /** An attempt is already open for this employee: load it instead. */
  | "resume"
  /** Something changed on the server: reload the attempt, then try again. */
  | "refresh"
  /** Spec 014: the candidate code is needed again (expired or never entered). */
  | "codeRequired";

export type StationErrorOutcome = { message: string; action: StationErrorAction };

export const CODE_INVALID_MESSAGE = "This code can't be used. Ask HR for a new one.";
export const CANDIDATE_CODE_REQUIRED_MESSAGE =
  "Enter your candidate code again to see your exams. If it has run out, ask HR for a new one.";
export const VOIDED_MESSAGE =
  "This exam closed because it wasn't started within 15 minutes. Ask HR for a new code.";

export function stationErrorOutcome(
  code: string | null | undefined,
  status: number | null | undefined,
  context: "pair" | "signIn" | "code" | "start" | "exam" | "device" = "exam",
): StationErrorOutcome {
  switch (code) {
    case "EXAM_DEVICE_UNKNOWN":
      return {
        message: "This device is not registered. Ask HR to register it.",
        action: "pairing",
      };
    case "EXAM_DEVICE_DISABLED":
      return { message: "This exam device has been switched off by HR.", action: "disabled" };
    case "EXAM_SESSION_ENDED":
      return { message: "Your session ended. Sign in again.", action: "signIn" };
    case "EXAM_CODE_INVALID":
      return { message: CODE_INVALID_MESSAGE, action: "stay" };
    case "EXAM_CODE_LOCKED":
      return {
        message: "Too many codes that can't be used. You have been signed out, ask HR for help.",
        action: "signIn",
      };
    case "EXAM_ATTEMPT_EXPIRED":
      return { message: "Time is up — your saved answers were submitted.", action: "timeUp" };
    case "EXAM_ATTEMPT_VOIDED":
      return { message: VOIDED_MESSAGE, action: "voided" };
    case "EXAM_ATTEMPT_ACTIVE":
      return { message: "You already have an exam open. Opening it now.", action: "resume" };
    case "EXAM_ATTEMPT_EXISTS":
      return {
        message: "This exam is already open on an exam device. Ask HR for help.",
        action: "stay",
      };
    case "EXAM_NO_ATTEMPT":
      return { message: "No exam is open for you. Enter your exam code.", action: "stay" };
    case "ASSESSMENT_EXAM_UNAVAILABLE":
      return { message: "This exam is no longer available. Ask HR for help.", action: "stay" };
    case "ASSESSMENT_TIME_LIMIT_REQUIRED":
      return { message: "This exam isn't ready yet. Ask HR for help.", action: "stay" };
    case "ASSESSMENT_AUTHOR_CANNOT_TAKE":
      return { message: "You wrote this exam, so you can't take it. Ask HR.", action: "stay" };
    case "HCI_REVISION_CONFLICT":
      return {
        message: "Something changed since this screen opened. Check the details and try again.",
        action: "refresh",
      };
    case "HCI_LANGUAGE_FROZEN":
      return { message: "The exam language can't change after you start.", action: "refresh" };
    case "EXAM_LANGUAGE_UNAVAILABLE":
      return { message: "This exam isn't available in that language.", action: "stay" };
    case "EXAM_NOT_STARTED":
      return { message: "Press Start before answering.", action: "refresh" };
    case "EXAM_PAIRING_INVALID":
      return { message: "That pairing code can't be used. Ask HR for a new one.", action: "stay" };
    // spec 014, candidates
    case "CANDIDATE_CODE_REQUIRED":
      return { message: CANDIDATE_CODE_REQUIRED_MESSAGE, action: "codeRequired" };
    case "CANDIDATE_EXAM_TAKEN":
      return { message: "You have already taken this exam.", action: "stay" };
    case "EXAM_STATION_CANDIDATE_ONLY":
      return { message: "This code is for candidates. Enter your exam code.", action: "stay" };
    case "EXAM_STATION_EMPLOYEE_ONLY":
      return {
        message: "Candidates choose their exam from their list. Enter your candidate code.",
        action: "codeRequired",
      };
    case "RATE_LIMITED":
      return { message: "Too many attempts. Wait a minute, then try again.", action: "stay" };
  }
  if (status === 0 || status === undefined || status === null)
    return {
      message: "Can't reach Khaliduo. Check the connection, then try again.",
      action: "stay",
    };
  if (context === "signIn" && status === 401)
    return { message: "That email or password is not right.", action: "stay" };
  if (context === "pair" && (status === 400 || status === 404 || status === 422))
    return { message: "That pairing code can't be used. Ask HR for a new one.", action: "stay" };
  if (context === "code" && status === 422)
    return { message: CODE_INVALID_MESSAGE, action: "stay" };
  if (status === 429)
    return { message: "Too many attempts. Wait a minute, then try again.", action: "stay" };
  return { message: "Something went wrong. Try again, or ask HR for help.", action: "stay" };
}

/** Errors that mean the server is unreachable rather than refusing. */
export const isOfflineStatus = (status: number | null | undefined) =>
  status === 0 || status === null || status === undefined || status >= 502;
