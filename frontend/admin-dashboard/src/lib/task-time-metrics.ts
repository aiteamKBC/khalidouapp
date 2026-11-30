export type TaskTimeMetric = {
  taskId: string;
  activeSeconds: number;
  idleSeconds: number;
};

export function mapTaskTimeMetrics(
  rows: Array<{ task_id: string; active_seconds: number; idle_seconds: number }>,
): TaskTimeMetric[] {
  return rows.map((row) => ({
    taskId: row.task_id,
    activeSeconds: row.active_seconds,
    idleSeconds: row.idle_seconds,
  }));
}

export function sumTaskTime(metrics: TaskTimeMetric[], taskIds: string[]) {
  const selected = new Set(taskIds);
  const total = metrics.reduce(
    (sum, metric) => {
      if (selected.has(metric.taskId)) {
        sum.activeSeconds += metric.activeSeconds;
        sum.idleSeconds += metric.idleSeconds;
      }
      return sum;
    },
    { activeSeconds: 0, idleSeconds: 0 },
  );
  return { ...total, totalSeconds: total.activeSeconds + total.idleSeconds };
}
