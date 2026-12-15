import type { MouseEvent } from "react";

/**
 * Row click opens the row (the name button does the same from the keyboard).
 * Clicks on links, buttons and boxes inside the row keep their own meaning.
 */
export function rowClick(open: () => void) {
  return (event: MouseEvent<HTMLTableRowElement>) => {
    const target = event.target as HTMLElement;
    // React events bubble out of portals (a dialog opened from the row): ignore those.
    if (!event.currentTarget.contains(target)) return;
    if (target.closest("a, button, input, label, [role='checkbox'], [role='menuitem']")) return;
    if (window.getSelection()?.toString()) return; // selecting text is not a click
    open();
  };
}
