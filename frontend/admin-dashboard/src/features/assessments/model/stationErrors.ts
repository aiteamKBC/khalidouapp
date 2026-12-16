// Pure mapping from exam page (/exam) API error codes to what the screen says
// and does. Spec 015: no exam devices and no candidate code.

export type StationErrorAction =
  | "stay"
  | "signIn"
  | "timeUp"
  /** The opened attempt was never started in time and is closed. */
  | "voided"
  /** An attempt is already open for this person: load it instead. */
  | "resume"
  /** Something changed on the server: reload the attempt, then try again. */
  | "refresh"
  /** An employee needs to enter the code HR gave him (again). */
  | "codeRequired"
  /** The exam is not on the person's list: back to the list, read again. */
  | "list";

export type StationErrorOutcome = { message: string; action: StationErrorAction };

/** Where the call was made; sign-in errors stay on the sign-in screen. */
export type StationErrorContext = "signIn" | "portal" | "code" | "list" | "start" | "exam";

export const WRONG_PASSWORD_MESSAGE = "Email or password is incorrect.";
export const SIGN_IN_LOCKED_MESSAGE = "Too many attempts. Try again in 15 minutes.";
export const SESSION_ENDED_MESSAGE = "Your exam session ended. Sign in again to continue.";
export const PORTAL_ENDED_MESSAGE =
  "We couldn't continue with your Khaliduo sign-in. Sign in with your email and password.";
export const CODE_REQUIRED_MESSAGE = "Enter the code HR gave you.";
export const CODE_INVALID_MESSAGE = "This code can't be used. Check it, or ask HR for a new one.";
export const CODE_LOCKED_MESSAGE =
  "Too many codes that can't be used. Try again in 15 minutes, or ask HR for help.";
export const NOT_ON_LIST_MESSAGE = "This exam is not on your list.";
export const VOIDED_MESSAGE =
  "That exam closed because it wasn't started within 15 minutes. Your list shows what is left.";
export const OFFLINE_MESSAGE = "Can't reach Khaliduo. Check the connection, then try again.";
export const FAILED_MESSAGE = "Something went wrong. Try again, or ask HR for help.";
export const RATE_LIMITED_MESSAGE = "Too many attempts. Wait a minute, then try again.";
/** Spec 022: the tracker's ticket was refused (one message for every reason). */
export const TICKET_REFUSED_MESSAGE =
  "This exam can only be opened from the Khaliduo tracker. Ask HR for a code and use the exam link.";
export const NOT_AVAILABLE_YET_MESSAGE =
  "This exam is not open yet. Your list shows when it opens.";
export const WINDOW_CLOSED_MESSAGE = "The time to take this exam is over. Ask HR for help.";

export function stationErrorOutcome(
  code: string | null | undefined,
  status: number | null | undefined,
  context: StationErrorContext = "exam",
): StationErrorOutcome {
  switch (code) {
    case "UNAUTHORIZED":
      if (context === "portal") return { message: PORTAL_ENDED_MESSAGE, action: "stay" };
      if (context === "signIn") return { message: WRONG_PASSWORD_MESSAGE, action: "stay" };
      return { message: SESSION_ENDED_MESSAGE, action: "signIn" };
    case "EXAM_SIGN_IN_LOCKED":
      return { message: SIGN_IN_LOCKED_MESSAGE, action: "stay" };
    case "EXAM_SESSION_ENDED":
      return { message: SESSION_ENDED_MESSAGE, action: "signIn" };
    case "EXAM_CODE_REQUIRED":
      return { message: CODE_REQUIRED_MESSAGE, action: "codeRequired" };
    case "EXAM_CODE_INVALID":
      return { message: CODE_INVALID_MESSAGE, action: "stay" };
    case "EXAM_CODE_LOCKED":
      return { message: CODE_LOCKED_MESSAGE, action: "stay" };
    case "EXAM_NOT_ON_LIST":
      return { message: NOT_ON_LIST_MESSAGE, action: "list" };
    case "EXAM_ATTEMPT_EXPIRED":
      return { message: "Time is up. Your saved answers were submitted.", action: "timeUp" };
    case "EXAM_ATTEMPT_VOIDED":
      return { message: VOIDED_MESSAGE, action: "voided" };
    case "EXAM_ATTEMPT_ACTIVE":
      return { message: "You already have an exam open. Opening it now.", action: "resume" };
    case "EXAM_ATTEMPT_EXISTS":
      return { message: "This exam is already open. Ask HR for help.", action: "stay" };
    case "EXAM_NO_ATTEMPT":
      return { message: "No exam is open for you. Choose one from your list.", action: "list" };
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
    case "RATE_LIMITED":
      return { message: RATE_LIMITED_MESSAGE, action: "stay" };
    case "EXAM_TICKET_INVALID":
      return { message: TICKET_REFUSED_MESSAGE, action: "stay" };
    case "EXAM_NOT_AVAILABLE_YET":
      return { message: NOT_AVAILABLE_YET_MESSAGE, action: "list" };
    case "EXAM_WINDOW_CLOSED":
      return { message: WINDOW_CLOSED_MESSAGE, action: "list" };
  }
  if (status === 0 || status === undefined || status === null)
    return { message: OFFLINE_MESSAGE, action: "stay" };
  if (status === 401) {
    if (context === "portal") return { message: PORTAL_ENDED_MESSAGE, action: "stay" };
    if (context === "signIn") return { message: WRONG_PASSWORD_MESSAGE, action: "stay" };
    return { message: SESSION_ENDED_MESSAGE, action: "signIn" };
  }
  if (context === "code" && status === 422)
    return { message: CODE_INVALID_MESSAGE, action: "stay" };
  if (status === 429) return { message: RATE_LIMITED_MESSAGE, action: "stay" };
  return { message: FAILED_MESSAGE, action: "stay" };
}

/** Errors that mean the server is unreachable rather than refusing. */
export const isOfflineStatus = (status: number | null | undefined) =>
  status === 0 || status === null || status === undefined || status >= 502;
