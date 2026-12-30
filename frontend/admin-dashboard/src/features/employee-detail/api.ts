import { apiFetch } from "@/api/client";

export type EmployeeTaskPreview = {
  items: Array<{
    id: string;
    name: string;
    stage: string;
    priority: string;
    houseName: string;
    teamName: string;
  }>;
  total: number;
};

export async function getEmployeeTaskPreview(
  employeeId: string,
  teamIds: string[],
  signal?: AbortSignal,
): Promise<EmployeeTaskPreview> {
  const params = new URLSearchParams();
  for (const teamId of teamIds) params.append("team_id", teamId);
  const data = await apiFetch<{
    items: Array<{
      id: string;
      name: string;
      stage: string;
      priority: string;
      /** The name of the house. */
      project_name: string;
      team_name: string;
    }>;
    total: number;
  }>(`/employees/${employeeId}/task-preview${params.size ? `?${params}` : ""}`, { signal });
  return {
    total: data.total,
    items: data.items.map(({ project_name, team_name, ...task }) => ({
      ...task,
      houseName: project_name,
      teamName: team_name,
    })),
  };
}
