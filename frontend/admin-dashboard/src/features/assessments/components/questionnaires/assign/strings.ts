// The assign strings in the admin's language, and plain words for a failure.
import { ApiClientError } from "../../../api/http";
import { pickAdminStrings, useAdminLanguage } from "../../../i18n/admin";
import { assignAr } from "../../../i18n/questionnaires-assign-ar";
import { assignEn, type AssignStrings } from "../../../i18n/questionnaires-assign-en";
import { errorCode, errorMessage } from "../../../queries/admin-common";

export function useAssignStrings() {
  const { language } = useAdminLanguage();
  return { language, t: pickAdminStrings(language, assignEn, assignAr) };
}

/** Known codes in the chosen language; anything else in the server's own words. */
export const failureText = (t: AssignStrings, error: unknown, fallback: string) =>
  t.errors[errorCode(error) ?? ""] ?? errorMessage(error, fallback);

export const failureDetails = (error: unknown) =>
  error instanceof ApiClientError ? error.details : undefined;
