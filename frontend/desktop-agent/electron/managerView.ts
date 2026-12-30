// Spec 023: the managers' screens inside the tracker window. The rules are in services/managerViewPolicy.ts.
//
// The guest has no preload, no Node and no permissions, opens no windows, and can load only the portal's
// sign-in and the auction houses. Its storage lives in memory and is cleared when it closes. The renderer
// never sees the sign-in link: it asks, and this module loads it.

import type { BrowserWindow, WebContents } from "electron";
import { isManagerGuest, isManagerPage, managerViewUrl, type ManagerViewAsk } from "./services/managerViewPolicy.js";

let guest: WebContents | null = null;

export function allowManagerView(window: BrowserWindow, options: { portalUrl: () => string; signedIn: () => boolean }) {
  const { webContents } = window;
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
    const { session } = contents;
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    const stay = (event: Electron.Event, url: string) => {
      if (!isManagerPage(url, options.portalUrl())) event.preventDefault();
    };
    contents.on("will-navigate", stay);
    contents.on("will-redirect", stay);
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.once("destroyed", () => {
      if (guest === contents) guest = null;
      void session.clearStorageData().catch(() => undefined);
      void session.clearCache().catch(() => undefined);
    });
  });
}

/** Signs the open guest in and loads the houses. False when it was closed meanwhile. */
export async function loadManagerView(portalUrl: string, handoff: string, ask: ManagerViewAsk): Promise<boolean> {
  const contents = guest;
  if (!contents || contents.isDestroyed()) return false;
  await contents.loadURL(managerViewUrl(portalUrl, handoff, ask));
  return true;
}
