// Team and employee pickers for the assessment screens, from the existing
// directory endpoints. Leaders get their own teams only (the server scopes too).

import { listEmployees } from "@/api/employees";
import { listTeams } from "@/api/teams";
import type { EmployeeOption, TeamOption } from "../model/admin-types";

export async function listTeamOptions(
  scope: string[] | undefined,
  signal?: AbortSignal,
): Promise<TeamOption[]> {
  const teams = await listTeams(scope, signal);
  return teams
    .filter((team) => team.status !== "archived")
    .map((team) => ({
      id: team.id,
      name: team.name,
      owners: team.owners.map((owner) => ({ id: owner.id, name: owner.name })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listEmployeeOptions(
  scope: string[] | undefined,
  signal?: AbortSignal,
): Promise<EmployeeOption[]> {
  const employees = await listEmployees(scope, signal);
  return employees
    .map((employee) => ({ id: employee.id, name: employee.name, teamIds: employee.teamIds }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
