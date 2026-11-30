type TaskPage<T> = { data: T[]; meta: Record<string, unknown> };

/** A board needs the complete scoped collection; never silently truncate at 200. */
export async function readTaskCollection<T extends { id: string }>(
  readPage: (page: number) => Promise<TaskPage<T>>,
  signal?: AbortSignal,
): Promise<T[]> {
  const tasks = new Map<string, T>();
  for (let page = 1; ; page++) {
    signal?.throwIfAborted();
    const { data, meta } = await readPage(page);
    signal?.throwIfAborted();
    const previousSize = tasks.size;
    for (const task of data) tasks.set(task.id, task);
    const pages = Number(meta.total_pages);
    if (Number.isSafeInteger(pages) && pages >= 0) {
      if (page >= pages) return [...tasks.values()];
    } else if (data.length < 200) {
      return [...tasks.values()];
    }
    if (tasks.size === previousSize)
      throw new Error("Task pages did not advance. Please retry the list.");
  }
}
