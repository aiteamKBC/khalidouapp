// Spec 022 section 5: job description states and what HR may do in each.
// The server enforces every rule; these only decide what the screens offer.
// Pure; tested in job-descriptions.test.ts.

import type { FilterState, JdDetail, JdListRow, JdVersion, VersionState } from "./types";

/** Filter order on the HR page (the order HR works through them). */
export const FILTER_STATES: readonly FilterState[] = [
  "none",
  "draft",
  "waiting",
  "changes_requested",
  "approved",
  "edit_requested",
  "unassigned",
];

export type Tone = "plain" | "wait" | "bad" | "pass" | "none";

/** Colour family of a state chip (never the only signal: a word goes with it). */
export function stateTone(state: FilterState | VersionState): Tone {
  switch (state) {
    case "approved":
      return "pass";
    case "waiting":
    case "sent":
      return "wait";
    case "changes_requested":
    case "edit_requested":
      return "bad";
    case "none":
    case "unassigned":
    case "superseded":
      return "none";
    default:
      return "plain";
  }
}

export type RowAction =
  "open" | "edit" | "send" | "withdraw" | "remind" | "pdf" | "attach" | "create";

/** The row actions offered for one list row, in menu order. */
export function rowActions(row: JdListRow): RowAction[] {
  // An employee without one: HR writes a first draft.
  if (!row.id) return row.employee && row.state === "none" ? ["create"] : [];
  const actions: RowAction[] = ["open"];
  if (row.state === "unassigned") actions.push("attach");
  actions.push("edit");
  if (row.draft_version_id && row.employee) actions.push("send");
  if (row.sent_version_id) actions.push("withdraw", "remind");
  if (row.in_force_version_id) actions.push("pdf");
  return actions;
}

/** A row that can be ticked for "Send" (it has a draft and a person). */
export const canSendRow = (row: JdListRow) =>
  Boolean(row.id && row.draft_version_id && row.employee);

/**
 * The ticks left after "Send ticked" (every ticked id is sent to the server,
 * which sends the ready drafts and counts the rest in `skipped`). With the
 * server's `sentIds`, exactly those are cleared. Without them, every tick is
 * cleared except rows known not to have been sent (`knownUnsent`: visible
 * rows with no sendable draft).
 */
export function ticksAfterSend(
  ticked: readonly string[],
  sentIds: readonly string[] | null,
  knownUnsent: readonly string[],
): string[] {
  if (sentIds) {
    const sent = new Set(sentIds);
    return ticked.filter((id) => !sent.has(id));
  }
  const unsent = new Set(knownUnsent);
  return ticked.filter((id) => unsent.has(id));
}

// ---- versions of one job description ------------------------------------------------

export const draftOf = (versions: JdVersion[]) => versions.find((v) => v.state === "draft") ?? null;
export const sentOf = (versions: JdVersion[]) => versions.find((v) => v.state === "sent") ?? null;

/** The latest approved version (the one in force). */
export const inForceOf = (versions: JdVersion[]) =>
  versions.filter((v) => v.state === "approved").sort((a, b) => b.number - a.number)[0] ?? null;

export const latestOf = (versions: JdVersion[]) =>
  [...versions].sort((a, b) => b.number - a.number)[0] ?? null;

/** Draft fields can be edited; any other version is edited "as a new version". */
export const isEditable = (version: JdVersion | null) => version?.state === "draft";

/**
 * "What changed" is required before sending when the employee has seen an
 * earlier version (sent, approved, superseded or changes requested) or has an
 * open request.
 */
export function needsWhatChanged(detail: JdDetail, version: JdVersion): boolean {
  if (detail.open_requests.length > 0) return true;
  return detail.versions.some(
    (other) =>
      other.id !== version.id &&
      other.number < version.number &&
      (other.state !== "draft" || other.sent_at !== null),
  );
}

/** The request the draft answers: the newest open one. */
export function answeringRequest(detail: JdDetail) {
  return (
    [...detail.open_requests].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
  );
}

/** "Edit as new version" is offered when there is no draft yet. */
export const canStartNewVersion = (detail: JdDetail) =>
  detail.versions.length > 0 && draftOf(detail.versions) === null;

/** Whole days from `since` to `now` (0 on the same day; null without a date). */
export function daysSince(since: string | null, now: number): number | null {
  if (!since) return null;
  const start = Date.parse(since);
  if (!Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((now - start) / 86_400_000));
}
