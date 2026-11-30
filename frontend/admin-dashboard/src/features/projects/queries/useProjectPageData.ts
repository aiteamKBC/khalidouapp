import { useQuery } from "@tanstack/react-query";
import { listTeams } from "@/api/teams";
import { listProjects, listTasks, listTaskMetrics } from "@/api/projects";
import { listEmployees } from "@/api/employees";
import { getProjectSummaries } from "../api/read-models";

type ProjectView = "projects" | "kanban" | "list" | "timeline" | "employee";
export function useProjectPageData(
  scope: string[] | undefined,
  view: ProjectView,
  taskOpen: boolean,
  selectedTaskId: string | null,
  canViewPeople = true,
) {
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  });
  const projects = useQuery({
    queryKey: ["projects", scope],
    queryFn: ({ signal }) => listProjects(scope, signal),
  });
  const tasks = useQuery({
    queryKey: ["tasks", scope],
    queryFn: ({ signal }) => listTasks({ scopedTeamIds: scope }, signal),
    enabled: view !== "projects" || Boolean(selectedTaskId),
  });
  const metricTaskId = view === "employee" ? undefined : selectedTaskId ?? undefined;
  const taskMetrics = useQuery({
    queryKey: ["task-metrics", scope, metricTaskId ?? "all"],
    queryFn: ({ signal }) => listTaskMetrics(
      scope?.length === 1 ? scope[0] : undefined, signal, metricTaskId,
    ),
    enabled: view === "employee" || Boolean(selectedTaskId),
  });
  const employees = useQuery({
    queryKey: ["employees", scope],
    queryFn: ({ signal }) => listEmployees(scope, signal),
    enabled: canViewPeople && (view !== "projects" || taskOpen || Boolean(selectedTaskId)),
  });

  return { teams, projects, tasks, taskMetrics, employees };
}

export function useProjectSummaries(projectIds: string[], enabled: boolean, scope?: string[]) {
  return useQuery({
    queryKey: ["project-summaries", scope, projectIds],
    queryFn: ({ signal }) => getProjectSummaries(projectIds, signal),
    enabled: enabled && projectIds.length > 0,
    staleTime: 30_000,
  });
}
