// Labels and small pure helpers for the shared per-person / per-test table.
import type { PersonAssessmentStatus, TestPeopleSummary } from "./admin-types";

export const PERSON_STATUS: Record<PersonAssessmentStatus, { label: string; tone: string }> = {
  assigned: { label: "Assigned", tone: "not_started" },
  waiting_leader: { label: "Waiting for team leader", tone: "pending" },
  waiting_hr: { label: "Waiting for HR", tone: "pending" },
  approved: { label: "Approved, not started", tone: "not_started" },
  opened: { label: "Opened, not started", tone: "pending" },
  in_progress: { label: "In progress", tone: "in_progress" },
  submitted: { label: "Submitted", tone: "approved" },
  awaiting_marking: { label: "Waiting for marking", tone: "needs_review" },
  voided: { label: "Voided (not started in time)", tone: "expired" },
  reset: { label: "Reset", tone: "expired" },
  declined: { label: "Declined", tone: "rejected" },
  cancelled: { label: "Cancelled", tone: "expired" },
  closed: { label: "Closed without answers", tone: "expired" },
};

/** "9.0" or "—" (never a fake zero). */
export const scoreText = (score: number | null | undefined) =>
  score === null || score === undefined || !Number.isFinite(score) ? "—" : score.toFixed(1);

export function verdictText(passed: boolean | null): { label: string; tone: string } | null {
  if (passed === null) return null;
  return passed ? { label: "Pass", tone: "pass" } : { label: "Not yet", tone: "not_yet" };
}

/** Summary tiles: a missing value reads "—" with a reason, not 0. */
export function summaryTiles(summary: TestPeopleSummary) {
  return [
    { key: "assigned", label: "Assigned or requested", value: String(summary.assigned), note: "" },
    {
      key: "taken",
      label: "Taken",
      value: String(summary.taken),
      note: summary.assigned ? `of ${summary.assigned}` : "",
    },
    {
      key: "average",
      label: "Average score",
      value: summary.average_score === null ? "—" : summary.average_score.toFixed(1),
      note: summary.average_score === null ? "No released scores yet" : "out of 10",
    },
    {
      key: "pass",
      label: "Pass rate",
      value: summary.pass_rate === null ? "—" : `${summary.pass_rate}%`,
      note:
        summary.pass_rate === null
          ? "No released results yet"
          : `of ${summary.scored} released result${summary.scored === 1 ? "" : "s"}`,
    },
  ];
}

/** "<CODE>-people-<YYYY-MM-DD>.csv" for the export download. */
export function exportFileName(code: string, today: Date = new Date()): string {
  const safe = code.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 40) || "test";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${safe}-people-${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}.csv`;
}
