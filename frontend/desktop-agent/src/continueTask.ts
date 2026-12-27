// Spec 023: the one-click "Continue on" offer in the tracker card, and how a line of work is named.
import type { AgentStatus } from "./types/electron";

const TRACKABLE = new Set(["backlog", "assigned", "in_progress"]);

type Offer = Pick<
  AgentStatus,
  "auctionHouses" | "continueTask" | "selectedTask" | "trackingStatus" | "trackingPaused" | "tasks"
>;

/** Only while the timer counts with nothing selected, and only a task the picker offers too. */
export function continueOffer(status: Offer) {
  const task = status.continueTask;
  if (!status.auctionHouses || !task || status.selectedTask) return null;
  if (status.trackingStatus !== "active" || status.trackingPaused) return null;
  return status.tasks.some((one) => one.id === task.id && TRACKABLE.has(one.stage)) ? task : null;
}

type Named = {
  task_id?: string | null;
  project_id?: string | null;
  task_name?: string | null;
  project_name?: string | null;
};

/** A house task has no project of its own: the server puts the house where the project was. */
export function workName(one: Named, noTask: string, comma: string): string | null {
  if (!one.task_id && one.task_name === "No task") return noTask;
  if (one.task_id && !one.project_id && one.task_name && one.project_name)
    return `${one.task_name}${comma} ${one.project_name}`;
  return one.task_name ?? one.project_name ?? null;
}
