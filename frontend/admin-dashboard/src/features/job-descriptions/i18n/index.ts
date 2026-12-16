// Spec 022: language helpers for the job description screens. Employee
// strings come from en.ts / ar.ts (stringsFor); the document's own labels
// follow the document's language (documentStrings); HR screens use
// admin-en.ts / admin-ar.ts with the admin's language choice.
import type { DocLanguage } from "../model/types";
import { ar } from "./ar.ts";
import { documentAr } from "./document-ar.ts";
import { documentEn, type DocumentStrings } from "./document-en.ts";
import { en, type EmployeeJdStrings } from "./en.ts";

export type { DocumentStrings, EmployeeJdStrings };

export const stringsFor = (language: DocLanguage | null | undefined): EmployeeJdStrings =>
  language === "ar" ? ar : en;

export const documentStrings = (language: DocLanguage | null | undefined): DocumentStrings =>
  language === "ar" ? documentAr : documentEn;
