// Spec 022: the import screen's choices. One choice per handbook record:
// attach to an employee, keep it Unassigned, or skip it. Nothing is created
// until Confirm. Pure; tested in job-descriptions.test.ts.

import type { ImportDecision, ImportPreview, ImportRecord } from "./types";

export type Choice =
  { kind: "employee"; employeeId: string } | { kind: "unassigned" } | { kind: "skip" };

export type Choices = Record<number, Choice>;

/** Confidence words the server pre-selects on (with exactly one matching name). */
export const TRUSTED_CONFIDENCE = ["sure", "likely", "confirmed by owner"];

export type ConfidenceLabel = "sure" | "likely" | "confirmed" | "unsure" | "none";

export function confidenceLabel(confidence: string | null): ConfidenceLabel {
  const value = (confidence ?? "").trim().toLowerCase();
  if (value === "sure") return "sure";
  if (value === "likely") return "likely";
  if (value === "confirmed by owner") return "confirmed";
  if (!value || value === "none") return "none";
  return "unsure";
}

/** The server's suggestion, else Unassigned (a record is never silently dropped). */
export const initialChoice = (record: ImportRecord): Choice =>
  record.suggested_employee_id
    ? { kind: "employee", employeeId: record.suggested_employee_id }
    : { kind: "unassigned" };

export const initialChoices = (preview: ImportPreview): Choices =>
  Object.fromEntries(preview.records.map((record) => [record.index, initialChoice(record)]));

/** Records whose chosen employee is also chosen for another record (index → other indexes). */
export function duplicateChoices(choices: Choices): Map<number, number[]> {
  const byEmployee = new Map<string, number[]>();
  for (const [index, choice] of Object.entries(choices))
    if (choice.kind === "employee")
      byEmployee.set(choice.employeeId, [
        ...(byEmployee.get(choice.employeeId) ?? []),
        Number(index),
      ]);
  const result = new Map<number, number[]>();
  for (const indexes of byEmployee.values())
    if (indexes.length > 1)
      for (const index of indexes)
        result.set(
          index,
          indexes.filter((other) => other !== index),
        );
  return result;
}

export type ImportSummary = { drafts: number; unassigned: number; skipped: number };

export function choiceSummary(choices: Choices): ImportSummary {
  const summary: ImportSummary = { drafts: 0, unassigned: 0, skipped: 0 };
  for (const choice of Object.values(choices)) {
    if (choice.kind === "employee") summary.drafts += 1;
    else if (choice.kind === "unassigned") summary.unassigned += 1;
    else summary.skipped += 1;
  }
  return summary;
}

/** The body of POST /job-descriptions/import/confirm. */
export function decisions(preview: ImportPreview, choices: Choices): ImportDecision[] {
  return preview.records.map((record) => {
    const choice = choices[record.index] ?? initialChoice(record);
    return {
      index: record.index,
      employee_id: choice.kind === "employee" ? choice.employeeId : null,
      skip: choice.kind === "skip",
    };
  });
}

/** Encodes a choice as one select value ("e:<id>", "unassigned", "skip"). */
export const choiceValue = (choice: Choice) =>
  choice.kind === "employee" ? `e:${choice.employeeId}` : choice.kind;

export function parseChoiceValue(value: string): Choice {
  if (value.startsWith("e:") && value.length > 2)
    return { kind: "employee", employeeId: value.slice(2) };
  return value === "skip" ? { kind: "skip" } : { kind: "unassigned" };
}

/** A record whose name matched more than one person (HR must look). */
export const isAmbiguous = (record: ImportRecord) =>
  !record.suggested_employee_id && record.candidates.length > 1;

/** At most 2 MB: a handbook export is far smaller; anything bigger is the wrong file. */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
