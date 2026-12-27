import { createContext, useContext } from "react";

export type Lang = "en" | "ar";
export type Text = { en: string; ar: string };
export const LangContext = createContext<Lang>("en");

/** Prototype-only: both languages sit beside each other so the owner can compare them. */
export function useText() {
  const lang = useContext(LangContext);
  const locale = lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB";
  const plural = new Intl.PluralRules(lang === "ar" ? "ar" : "en");
  const count = (n: number, en: [string, string], ar: [string, string, string, string]) => {
    if (lang === "en") return `${n.toLocaleString("en-GB")} ${n === 1 ? en[0] : en[1]}`;
    const rule = plural.select(n);
    if (rule === "one") return ar[0];
    if (rule === "two") return ar[1];
    return `${n.toLocaleString("en-GB")} ${rule === "few" ? ar[2] : ar[3]}`;
  };
  return {
    lang,
    rtl: lang === "ar",
    t: (en: string, ar: string) => (lang === "ar" ? ar : en),
    l: (text: Text) => text[lang],
    count,
    points: (n: number) =>
      count(n, ["point", "points"], ["نقطة واحدة", "نقطتان", "نقاط", "نقطة"]),
    date: (d: Date) =>
      d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" }),
    dateTime: (d: Date) =>
      d.toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
    month: (d: Date, style: "short" | "long" = "long") =>
      d.toLocaleDateString(locale, style === "short" ? { month: "short" } : { month: "long", year: "numeric" }),
  };
}
