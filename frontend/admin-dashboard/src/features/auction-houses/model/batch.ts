import {
  complete,
  previewTeam,
  validWeight,
  type BatchSuggestion,
  type Execution,
  type Crew,
} from "./plan.ts";
import type { TaskForm } from "./types";
import { directAllowed, fieldMode } from "./task-form.ts";
import { usesPoints } from "./auction-terms.ts";
import type { CreateTaskBody } from "./requests";

export type BatchRow = {
  token: string;
  title: string;
  description: string;
  checks: string;
  deadline: string;
  size: number;
  points: number;
  lead: string;
  mode: Execution;
  crew: Crew;
  hint: string;
};
export function initialBatch(
  batch: BatchSuggestion,
  form: TaskForm,
  token: () => string,
): BatchRow[] {
  return batch.drafts.map((d) => {
    const match = previewTeam(
      d,
      form.members.filter((m) => !m.is_you),
    );
    const team = d.execution === "team" || Boolean(d.participants?.length);
    return {
      token: token(),
      title: d.title,
      description: d.description,
      checks: d.checklist.join("\n"),
      deadline: d.deadline || "",
      size: d.points,
      points: d.points,
      lead: d.method === "direct" && directAllowed(form.settings) ? match.lead || "" : "",
      mode: team
        ? "team"
        : d.execution === "either" ||
            (d.execution === "unspecified" && form.settings["helpers.allowed"] !== false)
          ? "either"
          : "solo",
      crew: match.crew,
      hint: [d.reason, d.lead, d.audience, d.reviewer, d.clarify].filter(Boolean).join(" · "),
    };
  });
}
export const limits = (form: TaskForm) => ({
  keep: Math.max(1, Number(form.settings["helpers.keep_percent"] ?? 10)),
  max: Math.min(20, Number(form.settings["helpers.max_people"] ?? 20)),
});
export function buildRow(row: BatchRow, form: TaskForm): CreateTaskBody | null {
  const { settings, members } = form;
  const { keep, max } = limits(form);
  const eligible = (id: string) => members.some((m) => m.id === id && !m.is_you);
  const auction = row.lead === "house";
  const team = row.mode === "team";
  if (
    !row.title.trim() ||
    !row.lead ||
    !validWeight(row.size) ||
    !validWeight(row.points) ||
    (row.mode !== "solo" && settings["helpers.allowed"] === false)
  )
    return null;
  if (
    !auction &&
    (!directAllowed(settings) ||
      !eligible(row.lead) ||
      (team &&
        (!complete(row.crew, row.lead, keep, max) ||
          row.crew.members.some((p) => !eligible(p.employee_id)))))
  )
    return null;
  const description = row.description.trim();
  const checklist = row.checks
    .split("\n")
    .map((v) => v.trim())
    .filter(Boolean);
  if (
    (fieldMode(settings, "description") === "required" && !description) ||
    (fieldMode(settings, "deadline") === "required" && !row.deadline) ||
    (fieldMode(settings, "checklist") === "required" && !checklist.length)
  )
    return null;
  const base = {
    title: row.title.trim(),
    estimated_points: row.size,
    creation_token: row.token,
    execution_mode: row.mode,
    ...(fieldMode(settings, "description") !== "off" && description ? { description } : {}),
    ...(fieldMode(settings, "deadline") !== "off" && row.deadline
      ? { deadline: row.deadline }
      : {}),
    ...(fieldMode(settings, "checklist") !== "off" ? { checklist } : {}),
  };
  return auction
    ? {
        ...base,
        auction: {
          audience: "house",
          ...(usesPoints(settings, "minimum") ? { min_points: 1 } : {}),
          ...(usesPoints(settings, "maximum") ? { max_points: row.points } : {}),
        },
      }
    : {
        ...base,
        assignment: { employee_id: row.lead, points: row.points },
        ...(team ? { crew: row.crew } : {}),
      };
}
