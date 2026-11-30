import { useQuery } from "@tanstack/react-query";
import { getProject, listTasks, listTaskMetrics } from "@/api/projects";
import { listTeams } from "@/api/teams";
import { listEmployees } from "@/api/employees";
import { retryTransientRequest } from "@/api/client";
import { getProjectSummaries } from "../api/read-models";

export type ProjectDetailTab = "overview" | "members" | "tasks" | "activity";

export function useProjectDetailData(
  projectId: string,
  tab: ProjectDetailTab,
  editOpen: boolean,
  canViewPeople: boolean,
) {
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId, signal),
    retry: retryTransientRequest,
  });
  const summary = useQuery({
    queryKey: ["project-summaries", "detail", projectId],
    queryFn: async ({ signal }) => (await getProjectSummaries([projectId], signal))[0] ?? null,
    enabled: Boolean(project.data),
    staleTime: 30_000,
    retry: retryTransientRequest,
  });
  const tasks = useQuery({
    queryKey: ["tasks", "project", projectId],
    queryFn: ({ signal }) => listTasks({ projectId }, signal),
    enabled: Boolean(project.data) && tab !== "overview",
    retry: retryTransientRequest,
  });
  const teams = useQuery({
    queryKey: ["teams", "project-detail-edit"],
    queryFn: ({ signal }) => listTeams(undefined, signal),
    enabled: editOpen,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  });
  const employees = useQuery({
    queryKey: ["employees", "project-detail", project.data?.teamId],
    queryFn: ({ signal }) => listEmployees([project.data!.teamId], signal),
    enabled:
      canViewPeople && Boolean(project.data?.teamId) && (tab === "members" || tab === "tasks"),
    retry: retryTransientRequest,
  });
  const metrics = useQuery({
    queryKey: ["task-metrics", "project", projectId],
    queryFn: ({ signal }) => listTaskMetrics(project.data?.teamId, signal, undefined, projectId),
    enabled: canViewPeople && Boolean(project.data?.teamId) && tab === "members",
    retry: retryTransientRequest,
  });
  return { project, summary, tasks, teams, employees, metrics };
}
