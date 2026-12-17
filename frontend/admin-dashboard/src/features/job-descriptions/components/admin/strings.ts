// Spec 022: the HR screens' strings in the admin's chosen language, and the
// name a list row is known by.
import { formatDisplayDay, formatDisplayDayTime } from "@/lib/display-dates";
import { pickAdminStrings, useAdminLanguage } from "../../../assessments/i18n/admin";
import { jdAdminAr } from "../../i18n/admin-ar";
import { jdAdminEn, type JdAdminStrings } from "../../i18n/admin-en";
import type { JdListRow } from "../../model/types";
import { useCompanyTimeZone } from "../../queries/admin";

export function useJdStrings(): JdAdminStrings {
  const { language } = useAdminLanguage();
  return pickAdminStrings(language, jdAdminEn, jdAdminAr);
}

/**
 * Dates on the HR screens: the shared Profile/JD format ("16 Dec 2026") in the
 * admin's language, timestamps in the company time zone. "—" when empty.
 */
export function useJdDates() {
  const { language } = useAdminLanguage();
  const timeZone = useCompanyTimeZone();
  return {
    day: (value: string | null | undefined) => formatDisplayDay(value, language, timeZone) ?? "—",
    dayTime: (value: string | null | undefined) =>
      formatDisplayDayTime(value, language, timeZone) ?? "—",
  };
}

export const rowName = (t: JdAdminStrings, row: JdListRow) =>
  row.employee?.name ??
  (row.source_name ? t.list.row.unassigned(row.source_name) : t.list.row.unnamed);
