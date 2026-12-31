import { useSyncExternalStore } from "react";

function watch(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
/** The dashboard marks dark mode with a class on the page itself. */
export const useDark = () =>
  useSyncExternalStore(
    watch,
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );
