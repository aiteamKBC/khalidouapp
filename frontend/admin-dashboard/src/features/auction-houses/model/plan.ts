/** Planned base points are integers. The ledger truncates helper cents, leaving the lead the rest. */
export type Execution = "solo" | "team" | "either";
export type Option = { id: string; name: string };
export type Contribution = { employee_id: string; job: string; percent: number };
export type Crew = { lead_job: string; members: Contribution[] };
export type Answer = "waiting" | "accepted" | "declined";
export type TeamView = {
  lead_job?: string;
  participants?: (Omit<Contribution, "employee_id"> & { name: string; state: Answer })[];
};
export type Invite = {
  id: string;
  lead: string;
  percent: number;
  points: number;
  job: string;
  state: Answer;
};
export const cleanCrew = (): Crew => ({ lead_job: "", members: [] });
export const validWeight = (points: number | null) =>
  points !== null && Number.isInteger(points) && points >= 1 && points <= 100;
export const leadPercent = (members: { percent: number }[]) =>
  100 - members.reduce((sum, entry) => sum + entry.percent, 0);
export const valueOfShare = (points: number, percent: number) => Math.round(points * percent) / 100;
export function complete(crew: Crew | undefined, lead: string | null, min: number, max: number) {
  if (!crew?.lead_job.trim() || !crew.members.length || crew.members.length > max) return false;
  const ids = crew.members.map((row) => row.employee_id);
  return (
    new Set(ids).size === ids.length &&
    leadPercent(crew.members) >= Math.max(1, min) &&
    crew.members.every(
      (row) =>
        row.employee_id &&
        row.employee_id !== lead &&
        row.job.trim() &&
        Number.isInteger(row.percent) &&
        row.percent > 0 &&
        row.percent < 100,
    )
  );
}
export function suggested(scores: Record<string, number>, steps: number) {
  const factors = Object.entries(scores)
    .filter(([key]) => !/urgency|priority/i.test(key))
    .map(([, v]) => v);
  const scope = Math.min(10, 2 + steps);
  if (!steps && !factors.length) return null;
  return Math.max(
    1,
    Math.min(
      100,
      Math.round((10 * (scope + factors.reduce((a, b) => a + b, 0))) / (1 + factors.length)),
    ),
  );
}

export type Preview = {
  title: string;
  description: string;
  checklist: string[];
  deadline: string | null;
  points: number;
  reason: string;
  method: "direct" | "auction" | "unspecified";
  execution: Execution | "unspecified";
  lead: string;
  lead_job: string;
  audience: string;
  reviewer: string;
  clarify: string;
  participants: { name: string; job: string; percent: number | null }[];
  reservations: number;
  cost_micros: number;
};

/** Do not guess a colleague from a partial name. Never accept model-provided IDs. */
export function previewTeam(draft: Preview, people: Option[]) {
  const match = (name: string) => {
    const ids = people.filter((row) => row.name.trim().toLowerCase() === name.trim().toLowerCase());
    return ids.length === 1 ? ids[0]!.id : "";
  };
  return {
    lead: match(draft.lead) || null,
    crew: {
      lead_job: draft.lead_job,
      members: draft.participants.map((p) => ({
        employee_id: match(p.name),
        job: p.job,
        percent: p.percent ?? 0,
      })),
    },
  };
}

export type HistoryFilter = {
  employee_id?: string;
  house_id?: string;
  team?: string;
  period?: string;
  offset: number;
};
export type WorkHistory = {
  items: {
    id: string;
    task_id: string;
    title: string;
    stage: string;
    date: string;
    deadline: string | null;
    house: string;
    team: string | null;
    lead: string | null;
    job: string | null;
    points: number | null;
    can_open: boolean;
  }[];
  total: number;
  late: number;
  counts: Record<string, number>;
  teams: string[];
  next: number | null;
};
