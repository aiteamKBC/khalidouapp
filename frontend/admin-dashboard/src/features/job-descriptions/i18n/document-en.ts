// Spec 022: the labels printed on a job description document. They follow the
// document's own language (an Arabic job description reads in Arabic on an
// English screen too), so the HR preview and the employee's page match.
// document-ar.ts has the same keys.

export const documentEn = {
  dir: "ltr" as "ltr" | "rtl",
  lang: "en" as "en" | "ar",
  heading: "Job description",
  department: "Department",
  effectiveDate: "Effective date",
  details: {
    programme: "Programme",
    line_manager: "Line manager",
    job_level: "Job level",
    job_title_translated: "Job title (other language)",
    department_stated: "Department as stated",
  },
  note: "Note",
  role_purpose: "Role purpose",
  outputs_and_performance_indicators: "Outputs and performance indicators",
  skills: "Skills",
  effective_date_text: "Effective date",
  acknowledgement_text: "Acknowledgement",
  version: (number: number) => `Version ${number}`,
  added: "Added",
  removed: "Removed",
  changedSection: "Changed",
  empty: "Nothing written yet.",
};

export type DocumentStrings = typeof documentEn;
