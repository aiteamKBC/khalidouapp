import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSettingsSearch } from "./model/access.ts";
import { findPeople, leadersOf, splitManagers } from "./model/managers.ts";
import { explain } from "./model/messages.ts";
import { HouseError, type Colleague, type Manager, type Team } from "./model/types.ts";

const team = (id: string, name: string): Team => ({
  id,
  name,
  arms: { colour: "violet", shape: "star" } as unknown as Team["arms"],
  member_count: 1,
});
const design = team("t1", "Design"),
  data = team("t2", "Data"),
  food = team("t3", "Food");
const person = (
  id: string,
  name: string,
  job: string | null,
  at: Team | null,
  has_account = false,
): Colleague => ({
  id,
  kind: "employee",
  name,
  avatar_url: null,
  team_id: at?.id ?? null,
  arms: null,
  job_title: job,
  has_account,
});
const people = [
  person("a", "أحمد خالد", "مصمم", design),
  person("b", "Omar Daher", "Scrum master", data),
  person("c", "Lina Saad", null, null, true),
];

test("the search looks at the name, the job title and the team", () => {
  const ids = (words: string) => findPeople(people, [design, data], words).map((one) => one.id);
  assert.deepEqual(ids("omar"), ["b"]);
  assert.deepEqual(ids("scrum"), ["b"]);
  assert.deepEqual(ids("design"), ["a"]);
  assert.deepEqual(ids("omar scrum data"), ["b"]);
  assert.deepEqual(ids("omar design"), []);
  assert.deepEqual(ids("  "), []);
  // Typed without the hamza.
  assert.deepEqual(ids("احمد"), ["a"]);
});

test("leaders come once each, with every chosen team they lead, and teams without one are named", () => {
  const leaders = [
    { team_id: "t1", employee_id: "b" },
    { team_id: "t2", employee_id: "b" },
    { team_id: "t2", employee_id: "a" },
    { team_id: "t3", employee_id: "gone" },
  ];
  const found = leadersOf({ employees: people, leaders }, [design, data, food]);
  assert.deepEqual(
    found.leaders.map((one) => [one.person.id, one.teams.map((it) => it.id)]),
    [
      ["b", ["t1", "t2"]],
      ["a", ["t2"]],
    ],
  );
  assert.deepEqual(
    found.without.map((one) => one.id),
    ["t3"],
  );
  assert.deepEqual(
    leadersOf({ employees: people, leaders }, [design]).leaders.map((one) => one.person.id),
    ["b"],
  );
  assert.deepEqual(leadersOf({ employees: people, leaders }, []), { leaders: [], without: [] });
});

test("a house keeps an older manager whose account is linked to nobody", () => {
  const manager = (id: string, employee_id: string | null): Manager => ({
    id,
    kind: "admin",
    name: id,
    avatar_url: null,
    team_id: null,
    arms: null,
    employee_id,
    has_account: true,
  });
  assert.deepEqual(splitManagers([manager("acc1", "a"), manager("acc2", null)]), {
    employees: ["a"],
    unlinked: ["acc2"],
  });
});

test("the Accounts page has an address, and an unknown one falls back to the rules", () => {
  assert.deepEqual(parseSettingsSearch({ view: "accounts" }), { view: "accounts" });
  assert.deepEqual(parseSettingsSearch({ view: "people" }), {});
});

test("every refusal about managers and accounts has its own words in both languages", () => {
  const general = explain(new HouseError("SOMETHING_NEW", ""));
  for (const code of [
    "NOT_A_HOUSE_MANAGER",
    "INVALID_MANAGER",
    "ACCOUNT_NOT_FOUND",
    "EMPLOYEE_NOT_FOUND",
    "ACCOUNT_PROTECTED",
    "ACCOUNT_ALREADY_LINKED",
    "EMPLOYEE_ALREADY_LINKED",
    "MANAGERS_NOT_LINKED",
  ]) {
    const said = explain(new HouseError(code, ""));
    assert.notDeepEqual(said, general, code);
    assert.match(said.ar, /[\u0600-\u06ff]/, code);
  }
});
