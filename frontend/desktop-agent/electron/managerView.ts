// Spec 023: the managers' screens inside the tracker window. The rules are in services/managerViewPolicy.ts.
//
// The guest has no preload, no Node and no permissions, opens no windows, and can load only the portal's
// sign-in and the auction houses. Its storage lives in memory and is cleared when it closes. The renderer
// never sees the sign-in link: it asks, and this module loads it.

import type { BrowserWindow, WebContents } from "electron";
import { isManagerGuest, isManagerPage, LOAD_REPLACED, managerLoadError, managerPlace, managerViewUrl, type ManagerViewAsk } from "./services/managerViewPolicy.js";

let guest: WebContents | null = null;

type Options = {
  portalUrl: () => string;
  signedIn: () => boolean;
  /** A file or a new window was asked for and refused. */
  refused: () => void;
};

export function allowManagerView(window: BrowserWindow, options: Options) {
  const { webContents } = window;
  let used = false;
  webContents.on("will-attach-webview", (event, preferences, params) => {
    if (!options.signedIn() || !isManagerGuest(params)) return event.preventDefault();
    delete preferences.preload;
    preferences.nodeIntegration = false;
    preferences.nodeIntegrationInSubFrames = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
    preferences.webSecurity = true;
    preferences.webviewTag = false;
    preferences.navigateOnDragDrop = false;
    preferences.spellcheck = false;
  });
  webContents.on("did-attach-webview", (_event, contents) => {
    guest = contents;
    used = true;
    const { session } = contents;
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.on("will-download", (event) => {
      event.preventDefault();
      options.refused();
    });
    contents.setWindowOpenHandler(() => {
      options.refused();
      return { action: "deny" };
    });
    let cleaned = false;
    const stay = (event: Electron.Event, url: string) => {
      if (!isManagerPage(url, options.portalUrl())) event.preventDefault();
    };
    contents.on("will-navigate", stay);
    contents.on("will-redirect", stay);
    contents.on("will-frame-navigate", (event) => {
      if (!event.isMainFrame) stay(event, event.url);
    });
    // Signed in: the address it came with is not somewhere to go back to.
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame && managerPlace(url) === "houses" && !cleaned) {
        cleaned = true;
        contents.navigationHistory.clear();
      }
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.once("destroyed", () => {
      if (guest === contents) guest = null;
      void session.clearStorageData().catch(() => undefined);
      void session.clearCache().catch(() => undefined);
    });
  });
  // The window that held a guest never stays blank. Time is counted in the main process and does not notice.
  webContents.on("render-process-gone", (_event, { reason }) => {
    if (used && reason !== "clean-exit" && !window.isDestroyed()) {
      used = false;
      webContents.reload();
    }
  });
}

/** Signing out, or another employee signing in: nothing of the last one stays open. */
export function closeManagerView() {
  const contents = guest;
  guest = null;
  if (contents && !contents.isDestroyed()) contents.close();
}

/** Signs the open guest in and loads the houses. False when it was closed meanwhile or did not load.
 *  `failed` gets the number of the error only. */
export async function loadManagerView(portalUrl: string, handoff: string, ask: ManagerViewAsk, failed: (errno: number | null) => void): Promise<boolean> {
  const contents = guest;
  if (!contents || contents.isDestroyed()) return false;
  try {
    await contents.loadURL(managerViewUrl(portalUrl, handoff, ask));
    return true;
  } catch (error) {
    const errno = managerLoadError(error);
    if (errno === LOAD_REPLACED) return true;
    failed(errno);
    return false;
  }
}
