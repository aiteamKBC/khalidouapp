// How recorded time names its work (spec 023). With auction houses off the server adds none of these
// names for a house task or for no task, and every screen keeps the words it has always shown.

export const NO_TASK = "No task";
type Language = "en" | "ar";

type Named = {
  taskId?: string | null;
  projectId?: string | null;
  taskName?: string | null;
  projectName?: string | null;
};

export const isNoTask = (one: Named) => !one.taskId && one.taskName === NO_TASK;

/** The server writes "No task" in English; any other name is shown as written. */
export const taskName = (name: string, language: Language) =>
  name === NO_TASK && language === "ar" ? "دون مهمة" : name;

/** One line for an interval: "<task>, <house>" for house work, which has no project of its own. */
export function workLabel(one: Named, language: Language = "en"): string | undefined {
  if (isNoTask(one)) return taskName(NO_TASK, language);
  if (one.taskId && !one.projectId && one.taskName && one.projectName)
    return `${one.taskName}${language === "ar" ? "،" : ","} ${one.projectName}`;
  return one.taskName || one.projectName || undefined;
}

/** The same for a list that also has idle and locked rows: there "No task" would hide what the row is. */
export function rowLabel(one: Named & { type: string }, language: Language = "en") {
  return isNoTask(one) && one.type !== "worked" ? undefined : workLabel(one, language);
}

/** The task and the project (or house) of a session or screenshot that only names its house work. */
export function linkedWork(
  known: { name: string; projectName: string } | undefined,
  one: { taskId?: string | null; taskName?: string | null; houseName?: string | null },
  language: Language = "en",
): { task?: string; project?: string } {
  if (known) return { task: known.name, project: known.projectName };
  return {
    task: one.taskName ? (one.taskId ? one.taskName : taskName(one.taskName, language)) : undefined,
    project: one.houseName ?? undefined,
  };
}
