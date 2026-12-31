import { createContext, useContext } from "react";
import type { Lang, Name } from "../model/types";

export const LangContext = createContext<Lang>("en");

/** A typed name shows in both languages when only one version exists. */
export const said = (name: Name, lang: Lang) =>
  name[lang].trim() || name[lang === "en" ? "ar" : "en"].trim();

/** yyyy-mm-dd as a local calendar day, so a deadline never slips by a time zone. */
export const asDay = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year!, month! - 1, day);
};
export const daysUntil = (value: string, now = new Date()) =>
  Math.round(
    (asDay(value).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000,
  );

export function useText() {
  const lang = useContext(LangContext);
  const locale = lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  const count = (n: number, en: [string, string], ar: [string, string, string, string]) => {
    const shown = n.toLocaleString("en-GB");
    if (lang === "en") return `${shown} ${n === 1 ? en[0] : en[1]}`;
    const rule = new Intl.PluralRules("ar").select(n);
    if (rule === "one") return ar[0];
    if (rule === "two") return ar[1];
    return `${shown} ${rule === "few" ? ar[2] : ar[3]}`;
  };
  return {
    lang,
    t: (en: string, ar: string) => (lang === "ar" ? ar : en),
    l: (name: Name) => said(name, lang),
    /** Arabic forms: one, two, few (3 to 10), many. */
    count,
    points: (n: number) => count(n, ["point", "points"], ["نقطة واحدة", "نقطتان", "نقاط", "نقطة"]),
    date: (value: Date | string) =>
      (typeof value === "string" ? asDay(value) : value).toLocaleDateString(locale, {
        weekday: "short",
        day: "numeric",
        month: "short",
      }),
    /** A day that may be long past: the year is there when it is another one. */
    day: (value: string) => {
      const at = new Date(value);
      return at.toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
        ...(at.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
      });
    },
    dateTime: (value: Date | string) =>
      new Date(value).toLocaleString(locale, {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      }),
  };
}
