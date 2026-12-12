// Pure mapping from station API error codes to what the screen says and does.

export type StationErrorAction =
  | "stay"
  | "signIn"
  | "pairing"
  | "disabled"
  | "timeUp";

export type StationErrorOutcome = { message: string; action: StationErrorAction };

export const CODE_INVALID_MESSAGE = "This code can't be used. Ask HR for a new one.";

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
    case "EXAM_PAIRING_INVALID":
      return { message: "That pairing code can't be used. Ask HR for a new one.", action: "stay" };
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
  if (context === "code" && status === 422) return { message: CODE_INVALID_MESSAGE, action: "stay" };
  if (status === 429)
    return { message: "Too many attempts. Wait a minute, then try again.", action: "stay" };
  return { message: "Something went wrong. Try again, or ask HR for help.", action: "stay" };
}

/** Errors that mean the server is unreachable rather than refusing. */
export const isOfflineStatus = (status: number | null | undefined) =>
  status === 0 || status === null || status === undefined || status >= 502;
