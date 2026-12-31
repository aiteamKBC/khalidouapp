/** Choosing the managers of a house from the employees. */
import type { Colleague, Directory, Manager, Team } from "./types.ts";

/** Search forgives the letters people type differently: hamza, ta marbuta, final ya and the short vowels. */
export const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064b-\u0652]/g, "")
    .trim();
/** Every word typed must be found in the name, the job title or the team. */
export function findPeople(people: Colleague[], teams: Team[], words: string): Colleague[] {
  const wanted = plain(words).split(/\s+/).filter(Boolean);
  if (!wanted.length) return [];
  return people.filter((one) => {
    const text = plain(
      [
        one.name,
        one.job_title ?? "",
        teams.find((team) => team.id === one.team_id)?.name ?? "",
      ].join(" "),
    );
    return wanted.every((word) => text.includes(word));
  });
}

export type Leader = { person: Colleague; teams: Team[] };
/** The leaders of these teams, once each with every team they lead, and the teams nobody leads. */
export function leadersOf(
  { employees, leaders }: Pick<Directory, "employees" | "leaders">,
  teams: Team[],
): { leaders: Leader[]; without: Team[] } {
  const found = new Map<string, Leader>();
  const without: Team[] = [];
  for (const team of teams) {
    const here = leaders
      .filter((one) => one.team_id === team.id)
      .flatMap((one) => employees.find((person) => person.id === one.employee_id) ?? []);
    if (!here.length) without.push(team);
    for (const person of here) {
      const known = found.get(person.id);
      if (known) known.teams.push(team);
      else found.set(person.id, { person, teams: [team] });
    }
  }
  return { leaders: [...found.values()], without };
}

/** A house's present managers as the form holds them: employees, and older accounts that are linked to nobody. */
export const splitManagers = (managers: Manager[]) => ({
  employees: managers.flatMap((one) => one.employee_id ?? []),
  unlinked: managers.filter((one) => one.employee_id === null).map((one) => one.id),
});
