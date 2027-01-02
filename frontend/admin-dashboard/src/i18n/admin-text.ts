import { createContext, useContext } from "react";
import type { adminArabic } from "./admin-ar.ts";

type Message = keyof typeof adminArabic;
export type AdminText = {
  (message: Message, ...values: unknown[]): string;
  /** Only for UI labels from option lists and status maps, never employee input. */
  label: (label: string) => string;
  /** For formatted dates and durations, never raw values or exports. */
  time: (formatted: string) => string;
  rtl: boolean;
};

export function createAdminText(messages?: typeof adminArabic): AdminText {
  const label = (key: string) =>
    messages && Object.hasOwn(messages, key) ? messages[key as Message] : key;
  const time = (formatted: string) => {
    if (!messages) return formatted;
    const localized = label(formatted)
      .replace(
        /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Sun|Mon|Tue|Wed|Thu|Fri|Sat|AM|PM)\b/g,
        label,
      )
      .replace(
        /(\d)([dhms])\b/g,
        (_, digit, unit: string) => digit + " " + { d: "ي", h: "س", m: "د", s: "ث" }[unit],
      )
      .replace(" (+1 day)", " (اليوم التالي)")
      .replace(/^Continued from /, "مستمر من ")
      .replace(/^Signed out /, "تسجيل الخروج ");
    return localized.endsWith(" ago") ? "منذ " + localized.slice(0, -4) : localized;
  };
  return Object.assign(
    (message: Message, ...values: unknown[]) =>
      label(message).replace(/\{(\d+)\}/g, (_, n) => String(values[Number(n)])),
    { label, time, rtl: Boolean(messages) },
  );
}

// Controls shared with the employee portal keep their original defaults outside the admin tree.
export const english = createAdminText();
export const AdminTextContext = createContext(english);
export const useAdminText = () => useContext(AdminTextContext);
