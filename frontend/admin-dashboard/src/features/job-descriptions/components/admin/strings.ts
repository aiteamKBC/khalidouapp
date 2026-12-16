// Spec 022: the HR screens' strings in the admin's chosen language, and the
// name a list row is known by.
import { pickAdminStrings, useAdminLanguage } from "../../../assessments/i18n/admin";
import { jdAdminAr } from "../../i18n/admin-ar";
import { jdAdminEn, type JdAdminStrings } from "../../i18n/admin-en";
import type { JdListRow } from "../../model/types";

export function useJdStrings(): JdAdminStrings {
  const { language } = useAdminLanguage();
  return pickAdminStrings(language, jdAdminEn, jdAdminAr);
}

export const rowName = (t: JdAdminStrings, row: JdListRow) =>
  row.employee?.name ??
  (row.source_name ? t.list.row.unassigned(row.source_name) : t.list.row.unnamed);
