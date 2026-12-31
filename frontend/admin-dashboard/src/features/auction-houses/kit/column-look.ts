import type { ColumnLook } from "../model/types.ts";

/** Each person's last view of a column's page, kept on this device. */
const lookKey = (me: string) => `khaliduo.houses.columnView.${me}`;
/** Brought along by the window that opened these screens. A choice made here goes before it. */
export const BROUGHT = "brought";
export function lastLook(me: string): ColumnLook {
  try {
    const kept = localStorage.getItem(lookKey(me)) ?? localStorage.getItem(lookKey(BROUGHT));
    return kept === "list" ? "list" : "cards";
  } catch {
    return "cards";
  }
}
export function rememberLook(me: string, look: ColumnLook) {
  try {
    localStorage.setItem(lookKey(me), look);
  } catch {
    // The address still holds it.
  }
}
