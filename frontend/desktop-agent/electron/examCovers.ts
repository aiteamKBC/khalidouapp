// More than one screen: while the exam window is open, every other screen is
// covered with a blank window, so notes or pages there cannot be read.
//
// Covers never take focus (a click on one is not an exit from the exam), hold
// no exam data and disappear with the exam window. A cover that cannot be made
// is logged and never stops the exam.

import electronMain from "electron/main";
import type { BrowserWindow as BrowserWindowType } from "electron";
import { coverPageUrl, displaysToCover } from "./services/examWindowPolicy.js";

export type ExamCovers = { dispose: () => void };

export function coverOtherScreens(
  exam: BrowserWindowType,
  language: "en" | "ar",
  log: (message: string, details?: Record<string, unknown>) => void,
): ExamCovers {
  const { BrowserWindow, screen } = electronMain;
  const covers = new Map<number, BrowserWindowType>();
  let examDisplayId: number | null = null;
  let disposed = false;

  const create = (bounds: Electron.Rectangle) => {
    const cover = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      backgroundColor: "#111827",
      title: "Khaliduo exam",
      webPreferences: {
        partition: "exam-cover",
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
        devTools: false,
      },
    });
    void cover.loadURL(coverPageUrl(language)).catch(() => undefined); // still blank without its text
    // Above ordinary windows and the taskbar. A tracker prompt that is allowed
    // to appear raises itself with moveTop, so it still comes out on top.
    cover.setAlwaysOnTop(true, "pop-up-menu");
    cover.showInactive();
    // Again once it is on its screen: scaling may differ between screens.
    cover.setBounds(bounds);
    return cover;
  };

  const sync = () => {
    if (disposed || exam.isDestroyed()) return;
    try {
      const displays = screen.getAllDisplays();
      // A minimised window has no real position: keep its last screen.
      if (!exam.isMinimized() || !displays.some((display) => display.id === examDisplayId)) {
        // Where it really is now: the normal bounds go stale in full screen, and
        // a stale answer could put a cover over the exam itself.
        const place = exam.isMinimized() ? exam.getNormalBounds() : exam.getBounds();
        examDisplayId = screen.getDisplayMatching(place).id;
      }
      const wanted = displaysToCover(displays, examDisplayId);
      const before = covers.size;
      for (const [id, cover] of covers) {
        if (cover.isDestroyed() || !wanted.some((display) => display.id === id)) {
          covers.delete(id);
          if (!cover.isDestroyed()) cover.destroy();
        }
      }
      for (const { id, bounds } of wanted) {
        const cover = covers.get(id);
        if (!cover) covers.set(id, create(bounds));
        else {
          const now = cover.getBounds();
          if (
            now.x !== bounds.x || now.y !== bounds.y ||
            now.width !== bounds.width || now.height !== bounds.height
          ) cover.setBounds(bounds);
        }
      }
      if (covers.size !== before) log("Exam: other screens covered", { screens: displays.length, covered: covers.size });
    } catch (error) {
      log("Exam: other screens could not be covered", { name: error instanceof Error ? error.name : "unknown" });
    }
  };

  // Dragged to another screen: only a change of screen needs work.
  const onMove = () => {
    if (exam.isDestroyed() || exam.isMinimized()) return;
    if (screen.getDisplayMatching(exam.getBounds()).id !== examDisplayId) sync();
  };

  screen.on("display-added", sync);
  screen.on("display-removed", sync);
  screen.on("display-metrics-changed", sync);
  exam.on("move", onMove);
  exam.on("restore", sync);
  sync();

  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      screen.removeListener("display-added", sync);
      screen.removeListener("display-removed", sync);
      screen.removeListener("display-metrics-changed", sync);
      for (const cover of covers.values()) if (!cover.isDestroyed()) cover.destroy();
      covers.clear();
    },
  };
}
