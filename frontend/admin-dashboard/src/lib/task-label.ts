// How recorded time names its work (spec 023). The server sends the task's name, or "No task" when there is
// none or it was deleted, and the name of its house. A task from before the houses has a name and no house.

export const NO_TASK = "No task";
type Language = "en" | "ar";

type Named = {
  taskId?: string | null;
  taskName?: string | null;
  /** Timelines and meetings carry the house under this name. */
  projectName?: string | null;
};

export const isNoTask = (one: Named) => !one.taskId && one.taskName === NO_TASK;

/** The server writes "No task" in English; any other name is shown as written. */
export const taskName = (name: string, language: Language) =>
  name === NO_TASK && language === "ar" ? "دون مهمة" : name;

/** One line for an interval: "<task>, <house>". */
export function workLabel(one: Named, language: Language = "en"): string | undefined {
  if (isNoTask(one)) return taskName(NO_TASK, language);
  if (one.taskId && one.taskName && one.projectName)
    return `${one.taskName}${language === "ar" ? "،" : ","} ${one.projectName}`;
  return one.taskName || one.projectName || undefined;
}

/** The same for a list that also has idle and locked rows: there "No task" would hide what the row is. */
export function rowLabel(one: Named & { type: string }, language: Language = "en") {
  return isNoTask(one) && one.type !== "worked" ? undefined : workLabel(one, language);
}

/** What a day's time is recorded on right now; "No task" when nothing is. */
export function currentWork(
  intervals: Array<Named & { isCurrent: boolean }>,
  language: Language = "en",
): string {
  const current = intervals.find((one) => one.isCurrent);
  return (current && workLabel(current, language)) ?? taskName(NO_TASK, language);
}

type Linked = { taskId?: string | null; taskName?: string | null; houseName?: string | null };

/** The task and the house of a live session or a screenshot, for two separate columns. */
export function linkedWork(
  one: Linked,
  language: Language = "en",
): { task?: string; house?: string } {
  return {
    task: one.taskName ? (one.taskId ? one.taskName : taskName(one.taskName, language)) : undefined,
    house: one.houseName ?? undefined,
  };
}

/** A screenshot's line: "<house> - <task>", or the task alone when it has no house. */
export function screenshotLabel(one: Linked, language: Language = "en"): string {
  const { task = taskName(NO_TASK, language), house } = linkedWork(one, language);
  return house ? `${house} - ${task}` : task;
}

/** A meeting's line, written the same way round: "<house> · <task>". */
export function meetingLabel(one: Named, language: Language = "en"): string {
  const task = !one.taskName || isNoTask(one) ? taskName(NO_TASK, language) : one.taskName;
  return one.projectName ? `${one.projectName} · ${task}` : task;
}
