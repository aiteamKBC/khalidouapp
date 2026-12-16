// Spec 022: team and employee pickers for the HR job description screens,
// from the existing directory endpoints (HR sees the whole company).

import { listEmployees } from "@/api/employees";
import { listTeams } from "@/api/teams";

export type TeamOption = { id: string; name: string };
export type PersonOption = {
  id: string;
  name: string;
  jobTitle: string | null;
  teamIds: string[];
  status: string | null;
};

export async function teamOptions(signal?: AbortSignal): Promise<TeamOption[]> {
  const teams = await listTeams(undefined, signal);
  return teams
    .filter((team) => team.status !== "archived")
    .map((team) => ({ id: team.id, name: team.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function personOptions(signal?: AbortSignal): Promise<PersonOption[]> {
  const people = await listEmployees(undefined, signal);
  return people
    .map((person) => ({
      id: person.id,
      name: person.name,
      jobTitle: person.jobTitle || null,
      teamIds: person.teamIds,
      status: person.status ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
