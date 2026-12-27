// Spec 022: the tracker's own exam window (R05).
//
// One window at a time. It runs in an isolated, non-persistent partition
// (`exam-<random>`), sandboxed, without preload, devtools, menu or address bar.
// Navigation stays on the exam origin. The per-window key is generated here,
// kept only in this module for the life of the window, sent once (hashed by
// the server) with the ticket request and then added only as the
// `X-Khaliduo-Window` header on requests to the API origin. The page never
// sees it. Closing asks for confirmation; blur/visibility/close are counted by
// the exam page itself (spec 021), not here.

import electronMain from "electron/main";
import type { BrowserWindow as BrowserWindowType, Session } from "electron";
import { randomBytes } from "node:crypto";
import {
  apiOriginUrlFilter,
  buildExamUrl,
  closeConfirmationText,
  examLoadErrorForLog,
  examPartitionName,
  isAllowedExamNavigation,
  isAllowedExamPermission,
  isBlockedExamInput,
  shouldAttachWindowKey,
} from "./services/examWindowPolicy.js";
import { coverOtherScreens, type ExamCovers } from "./examCovers.js";

const { BrowserWindow, dialog, session } = electronMain;

export type ExamWindowOptions = {
  examOrigin: string;
  apiOrigin: string | null;
  /** Requests the ticket with the window key; throws on refusal or network error. */
  requestTicket: (windowKey: string) => Promise<{ ticket: string }>;
  language: "en" | "ar";
  iconPath?: string;
  isQuitting: () => boolean;
  onStateChange: (open: boolean) => void;
  log: (message: string, details?: Record<string, unknown>) => void;
};

let current: { window: BrowserWindowType; session: Session; language: "en" | "ar" } | null = null;
let opening = false;

export type OpenExamWindowResult = { alreadyOpen: boolean; opening?: boolean };

export function isExamWindowOpen(): boolean {
  return current !== null && !current.window.isDestroyed();
}

export function focusExamWindow(): boolean {
  if (!isExamWindowOpen() || !current) return false;
  const { window } = current;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return true;
}

/** A Start is still waiting for its ticket or page (a second Start is refused as OPENING). */
export function isExamWindowOpening(): boolean {
  return opening;
}

/** Same question as closing the window; true = close it. */
function askToCloseExam(window: BrowserWindowType, language: "en" | "ar"): Promise<boolean> {
  const text = closeConfirmationText(language);
  return dialog
    .showMessageBox(window, {
      type: "warning",
      title: text.title,
      message: text.message,
      detail: text.detail,
      buttons: [text.stay, text.close],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    .then(({ response }) => response === 1)
    .catch(() => false);
}

let quitQuestion: Promise<boolean> | null = null;

/**
 * Quitting Khaliduo with the exam window open asks the close question first.
 * Resolves true when there is no exam window or the employee chose to close it.
 */
export function confirmQuitWithExamWindow(): Promise<boolean> {
  if (!isExamWindowOpen() || !current) return Promise.resolve(true);
  if (quitQuestion) return quitQuestion;
  const { window, language } = current;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  quitQuestion = askToCloseExam(window, language).finally(() => {
    quitQuestion = null;
  });
  return quitQuestion;
}

export async function openExamWindow(options: ExamWindowOptions): Promise<OpenExamWindowResult> {
  if (focusExamWindow()) return { alreadyOpen: true };
  if (opening) return { alreadyOpen: false, opening: true };
  opening = true;
  try {
    let windowKey: string | null = randomBytes(32).toString("base64url");
    const { ticket } = await options.requestTicket(windowKey);

    const partition = examPartitionName(randomBytes(16).toString("hex"));
    // No persist prefix: the partition lives in memory only.
    const examSession = session.fromPartition(partition, { cache: false });
    // Full screen for the exam page only. A refused full screen request never
    // settles in Electron, so the page's Start waited for ever (2.0.24).
    examSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
      callback(isAllowedExamPermission(permission, details, options.examOrigin)),
    );
    // Full screen from a click does not need this check; it stays closed.
    examSession.setPermissionCheckHandler(() => false);
    examSession.on("will-download", (event) => event.preventDefault());
    if (options.apiOrigin) {
      const apiOrigin = options.apiOrigin;
      examSession.webRequest.onBeforeSendHeaders(
        { urls: apiOriginUrlFilter(apiOrigin) },
        (details, callback) => {
          const requestHeaders = { ...details.requestHeaders };
          if (windowKey && shouldAttachWindowKey(details.url, apiOrigin)) {
            requestHeaders["X-Khaliduo-Window"] = windowKey;
          }
          callback({ requestHeaders });
        },
      );
    }

    const window = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 720,
      minHeight: 560,
      show: false,
      title: "Khaliduo exam",
      icon: options.iconPath,
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        devTools: false,
        spellcheck: false,
        navigateOnDragDrop: false,
        safeDialogs: true,
      },
    });
    window.removeMenu();
    window.setMenuBarVisibility(false);
    current = { window, session: examSession, language: options.language };
    const contents = window.webContents;
    const examOrigin = options.examOrigin;

    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
      if (!isAllowedExamNavigation(url, examOrigin)) event.preventDefault();
    });
    contents.on("will-redirect", (event, url) => {
      if (!isAllowedExamNavigation(url, examOrigin)) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("context-menu", (event) => event.preventDefault());
    contents.on("before-input-event", (event, input) => {
      if (isBlockedExamInput(input)) event.preventDefault();
    });
    contents.on("devtools-opened", () => contents.closeDevTools());
    // Printing: block window.print() in the page (the shortcut is blocked above).
    contents.on("dom-ready", () => {
      void contents
        .executeJavaScript("window.print = function () {}; undefined;", true)
        .catch(() => undefined);
    });

    let closeConfirmed = false;
    let confirming = false;
    window.on("close", (event) => {
      if (closeConfirmed || options.isQuitting()) return;
      event.preventDefault();
      if (confirming) return;
      confirming = true;
      void askToCloseExam(window, options.language).then((close) => {
        confirming = false;
        if (close && !window.isDestroyed()) {
          closeConfirmed = true;
          window.close();
        }
      });
    });

    // More than one screen: the others stay blank while this window is open.
    let covers: ExamCovers | null = null;
    window.once("show", () => {
      covers = coverOtherScreens(window, options.language, options.log);
    });

    window.on("closed", () => {
      covers?.dispose();
      windowKey = null;
      if (current?.window === window) current = null;
      examSession.webRequest.onBeforeSendHeaders(null);
      void examSession.clearStorageData().catch(() => undefined);
      void examSession.clearCache().catch(() => undefined);
      void examSession.clearAuthCache().catch(() => undefined);
      options.log("Exam window closed");
      options.onStateChange(false);
    });

    window.once("ready-to-show", () => {
      if (window.isDestroyed()) return;
      window.show();
      window.focus();
    });

    options.onStateChange(true);
    options.log("Exam window opened");
    await window.loadURL(buildExamUrl(examOrigin, ticket)).catch((error: unknown) => {
      // The error message repeats the URL with the ticket: log the code only.
      options.log("Exam page did not load", examLoadErrorForLog(error));
      if (!window.isDestroyed() && !window.isVisible()) window.show();
    });
    return { alreadyOpen: false };
  } finally {
    opening = false;
  }
}

/** Close without asking (sign-out, identity change). */
export function destroyExamWindow() {
  if (current && !current.window.isDestroyed()) current.window.destroy();
}
