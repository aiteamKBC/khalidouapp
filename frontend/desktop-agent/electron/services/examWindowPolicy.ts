// Spec 022: pure rules for the tracker's own exam window (R05).
//
// The exam window loads only the exam page on the portal origin, receives the
// per-window key only on requests to the API origin, and cannot print, open
// developer tools or new windows. Electron wiring lives in electron/examWindow.ts.

export const DEFAULT_EMPLOYEE_PORTAL_URL = "http://localhost:5174/employee";

/** Origin of an http(s) URL; null for anything else or garbage. */
export function originOf(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The exam origin is the employee portal's origin (same default as openEmployeePortal). */
export function examOriginFrom(portalUrl: string | undefined): string | null {
  return originOf(portalUrl ?? DEFAULT_EMPLOYEE_PORTAL_URL);
}

/** `<origin>/exam?source=tracker#ticket=<ticket>` */
export function buildExamUrl(examOrigin: string, ticket: string): string {
  const url = new URL("/exam", examOrigin);
  url.searchParams.set("source", "tracker");
  url.hash = `ticket=${encodeURIComponent(ticket)}`;
  return url.toString();
}

/** The plain exam link (HR code flow), opened in the default browser. */
export function buildExamLinkUrl(examOrigin: string): string {
  return new URL("/exam", examOrigin).toString();
}

/** Navigation and redirects inside the exam window stay on the exam origin. */
export function isAllowedExamNavigation(target: string, examOrigin: string | null): boolean {
  if (!examOrigin) return false;
  const origin = originOf(target);
  return origin !== null && origin === examOrigin;
}

/**
 * Permissions of the exam window: full screen for the exam page itself, asked
 * by its main frame on the exam origin. Everything else is refused (camera,
 * microphone, clipboard, notifications, location, other origins, frames).
 */
export function isAllowedExamPermission(
  permission: string,
  request: { requestingUrl?: string; isMainFrame?: boolean } | null | undefined,
  examOrigin: string | null,
): boolean {
  if (permission !== "fullscreen" || request?.isMainFrame !== true) return false;
  return isAllowedExamNavigation(request.requestingUrl ?? "", examOrigin);
}

/**
 * The screens to cover during an exam: all but the one showing the exam. When
 * the exam's own screen is not known nothing is covered, so the exam itself
 * can never end up behind a cover.
 */
export function displaysToCover<T extends { id: number }>(displays: readonly T[], examDisplayId: number | null): T[] {
  if (!displays.some((display) => display.id === examDisplayId)) return [];
  return displays.filter((display) => display.id !== examDisplayId);
}

/** What a covered screen says and how to get it back (no script, no remote content). */
export function coverText(language: "en" | "ar") {
  return language === "ar"
    ? {
        title: "هذه الشاشة مغطاة أثناء الاختبار",
        body: "أكمل الاختبار على الشاشة الأخرى. تعود هذه الشاشة عند إغلاق نافذة الاختبار.",
      }
    : {
        title: "This screen is covered during the exam",
        body: "Continue the exam on your other screen. This screen comes back when you close the exam window.",
      };
}

export function coverPageUrl(language: "en" | "ar"): string {
  const { title, body } = coverText(language);
  const html =
    `<!doctype html><html lang="${language}" dir="${language === "ar" ? "rtl" : "ltr"}"><meta charset="utf-8">` +
    `<title>Khaliduo exam</title><style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;` +
    `align-items:center;justify-content:center;text-align:center;background:#111827;color:#e5e7eb;` +
    `font-family:"Segoe UI",sans-serif;cursor:default;user-select:none}h1{font-size:24px;margin:0 24px 12px}` +
    `p{font-size:16px;margin:0 24px;max-width:36em;line-height:1.5}</style><h1>${title}</h1><p>${body}</p></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** The window key header goes only to requests whose origin is the API origin. */
export function shouldAttachWindowKey(requestUrl: string, apiOrigin: string | null): boolean {
  if (!apiOrigin) return false;
  const origin = originOf(requestUrl);
  return origin !== null && origin === apiOrigin;
}

/** Electron `onBeforeSendHeaders` URL filter for the API origin. */
export function apiOriginUrlFilter(apiOrigin: string): string[] {
  return [`${apiOrigin}/*`];
}

export type ExamKeyInput = {
  type?: string;
  key?: string;
  code?: string;
  control?: boolean;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
};

/**
 * Keys blocked in the exam window: print, save, view source, developer tools.
 * Reload stays allowed (the exam page survives reloads).
 */
export function isBlockedExamInput(input: ExamKeyInput): boolean {
  if (input.type !== "keyDown" && input.type !== "rawKeyDown") return false;
  const key = String(input.key ?? "").toLowerCase();
  const modifier = Boolean(input.control || input.meta);
  if (key === "f12") return true;
  if (key === "printscreen") return false; // OS-level; not ours to block
  if (modifier && ["p", "s", "u", "o"].includes(key)) return true;
  if (modifier && input.shift && ["i", "j", "c", "k"].includes(key)) return true;
  if (modifier && input.alt && key === "i") return true;
  return false;
}

/** A random, non-persisted partition name for one exam window. */
export function examPartitionName(randomHex: string): string {
  const safe = randomHex.replace(/[^0-9a-f]/gi, "").slice(0, 32);
  return `exam-${safe || "window"}`;
}

/** 32 random bytes base64url (43 chars); the contract accepts 43..128. */
export function isValidWindowKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43,128}$/.test(value);
}

export const TICKET_REFUSAL_CODES = [
  "OWN_DEVICE_EXAMS_OFF",
  "EMPLOYEE_NOT_ACTIVE",
  "DEVICE_NOT_ASSIGNED",
  "DEVICE_CHANGE_PENDING",
  "TRACKER_TOO_OLD",
  // Two or more active computers and HR has not chosen the exam device yet.
  "EXAM_DEVICE_NOT_CONFIRMED",
] as const;

export type TicketRefusalCode = (typeof TICKET_REFUSAL_CODES)[number] | "NETWORK" | "NOT_SIGNED_IN" | "UNKNOWN";

/** Classify a failed ticket request (axios-like error) into a refusal code. */
export function classifyTicketError(error: unknown): TicketRefusalCode {
  if (!error || typeof error !== "object") return "UNKNOWN";
  const response = (error as { response?: { status?: number; data?: unknown } }).response;
  if (!response) {
    const message = String((error as { message?: unknown }).message ?? "");
    if (/not enrolled/i.test(message)) return "NOT_SIGNED_IN";
    return "NETWORK";
  }
  const data = response.data as { error?: { code?: unknown }; detail?: { code?: unknown } } | undefined;
  const code = data?.error?.code ?? data?.detail?.code;
  if (typeof code === "string" && (TICKET_REFUSAL_CODES as readonly string[]).includes(code)) {
    return code as TicketRefusalCode;
  }
  if (response.status === 401) return "NOT_SIGNED_IN";
  return "UNKNOWN";
}

/** Strings for the close-confirmation dialog (main process has no renderer i18n). */
export function closeConfirmationText(language: "en" | "ar") {
  return language === "ar"
    ? {
        title: "نافذة الاختبار",
        message: "هل تريد إغلاق نافذة الاختبار؟",
        detail: "إجاباتك محفوظة، لكن الإغلاق أثناء الاختبار يُحسب خروجًا من الاختبار.",
        stay: "البقاء في الاختبار",
        close: "إغلاق النافذة",
      }
    : {
        title: "Exam window",
        message: "Close the exam window?",
        detail: "Your answers are saved, but closing during the exam counts as leaving the exam.",
        stay: "Stay in the exam",
        close: "Close the window",
      };
}

/**
 * What may be logged about a failed exam page load. Electron's loadURL error
 * message repeats the URL, and the URL carries the one-time ticket in its
 * fragment (`#ticket=kxt_...`), so only the error code and errno are kept.
 */
export function examLoadErrorForLog(error: unknown): { code: string | null; errno: number | null } {
  if (!error || typeof error !== "object") return { code: null, errno: null };
  const { code, errno } = error as { code?: unknown; errno?: unknown };
  return {
    code: typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code) ? code : null,
    errno: typeof errno === "number" && Number.isFinite(errno) ? errno : null,
  };
}

/** Removes a URL fragment and any `ticket=` value from text before it is logged. */
export function redactExamTicket(text: string): string {
  return text.replace(/#\S*/g, "#[removed]").replace(/ticket=[^\s&#'"]*/gi, "ticket=[removed]");
}
