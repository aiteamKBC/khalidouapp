import { apiFetch } from "@/api/client";

export type ProjectSummary = {
  projectId: string;
  taskCount: number;
  progress: number;
  progressTaskCount: number;
  completedTaskCount: number;
  memberCount: number;
  members: Array<{ id: string; name: string | null }>;
  trackedSeconds: number;
  lastActiveAt: string | null;
};

export async function getProjectSummaries(
  projectIds: string[],
  signal?: AbortSignal,
): Promise<ProjectSummary[]> {
  if (!projectIds.length) return [];
  const params = new URLSearchParams();
  for (const id of projectIds) params.append("project_id", id);
  const rows = await apiFetch<
    Array<{
      project_id: string;
      task_count: number;
      progress: number;
      progress_task_count?: number;
      completed_task_count?: number;
      member_count: number;
      members: ProjectSummary["members"];
      tracked_seconds: number;
      last_active_at: string | null;
    }>
  >(`/project-summaries?${params}`, { signal });
  return rows.map((row) => ({
    projectId: row.project_id,
    taskCount: row.task_count,
    progress: row.progress,
    progressTaskCount: row.progress_task_count ?? row.task_count,
    completedTaskCount: row.completed_task_count ?? 0,
    memberCount: row.member_count,
    members: row.members,
    trackedSeconds: row.tracked_seconds,
    lastActiveAt: row.last_active_at,
  }));
}
