import { useEffect, useRef } from "react";

/** Reads again every `every` ms, on coming back to the window, and when the view is shown again. Nothing
 *  is read while the page or the view is hidden. */
export function useQuietRefresh(refresh: () => void, every: number, active: boolean) {
  const latest = useRef(refresh);
  const last = useRef<number | null>(null);
  useEffect(() => {
    latest.current = refresh;
  });
  useEffect(() => {
    // The screen has just read once by itself.
    last.current ??= Date.now();
    if (!active) return;
    const quietly = () => {
      // Coming back to the window fires both events; one read is enough.
      if (document.visibilityState !== "visible" || Date.now() - (last.current ?? 0) < 2000) return;
      last.current = Date.now();
      latest.current();
    };
    quietly();
    const timer = setInterval(quietly, every);
    window.addEventListener("focus", quietly);
    document.addEventListener("visibilitychange", quietly);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", quietly);
      document.removeEventListener("visibilitychange", quietly);
    };
  }, [every, active]);
}
