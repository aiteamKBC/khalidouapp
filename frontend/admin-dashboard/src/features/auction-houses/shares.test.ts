// Spec 023, M3: a manager's change to the shares, and whose turn it is. Invented data only.
// node --experimental-strip-types --test src/features/auction-houses/shares.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { myTurn, openTickets, presentStep, waitingReasons } from "./model/delivery.ts";
import {
  checkShares,
  hasErrors,
  percentOf,
  roomFor,
  rowsFrom,
  sameRows,
  shareRules,
  sharesBody,
  sharesNow,
  unsettled,
  type ShareRow,
} from "./model/shares.ts";
import type { Delivery, Person, ShareState, ShareTerms, Shares, Step } from "./model/types.ts";

const person = (id: string, kind: Person["kind"] = "employee"): Person => ({
  id,
  kind,
  name: `Person ${id}`,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const terms = (percent: number, state: ShareState = "accepted"): ShareTerms => ({
  id: `s${percent}`,
  percent,
  points: 0,
  job: null,
  state,
  reason: null,
});
const row = (id: string, percent: string): ShareRow => ({ person: person(id), percent, job: "" });
const shares: Shares = {
  total: 33.35,
  hidden: false,
  owner: { person: person("w"), percent: 70, points: 23.35 },
  helpers: [
    { person: person("a"), now: terms(30), offer: terms(40, "waiting") },
    { person: person("b"), now: null, offer: terms(10, "approval") },
    { person: person("c"), now: null, offer: terms(10, "declined") },
  ],
};
const rules = { keep: 10, most: 2 };

test("only shares in force are filled in, so an offer is never forced by accident", () => {
  assert.deepEqual(
    rowsFrom(shares).map((one) => [one.person.id, one.percent]),
    [["a", "30"]],
  );
  assert.deepEqual(
    unsettled(shares).map((one) => one.person.id),
    ["a", "b"],
  );
});

test("a share is a whole percent, typed in either set of digits", () => {
  assert.equal(percentOf(" 25 "), 25);
  assert.equal(percentOf("25%"), 25);
  assert.equal(percentOf("٢٥"), 25);
  for (const wrong of ["", "0", "100", "12.5", "-3", "ten"])
    assert.equal(percentOf(wrong), null, wrong);
});

test("the live result is exact and adds up to the whole", () => {
  const live = sharesNow(shares, [row("a", "33"), row("b", "33")]);
  assert.deepEqual(
    live.helpers.map((one) => one.now!.points),
    [11, 11],
  );
  assert.equal(live.owner!.points, 11.35);
  assert.equal(live.owner!.percent, 34);
  const half = sharesNow(shares, [row("a", ""), row("b", "50")]);
  assert.equal(half.helpers[0]!.now!.points, 0);
  assert.equal(half.helpers[1]!.now!.points, 16.67);
  assert.equal(half.owner!.points, 16.68);
});

test("the winner always keeps their part", () => {
  assert.deepEqual(checkShares([row("a", "45"), row("b", "45")], [], "Agreed", rules), {
    rows: {},
  });
  assert.match(
    checkShares([row("a", "46"), row("b", "45")], [], "Agreed", rules).total!.en,
    /91%.*90%/,
  );
  assert.equal(roomFor([row("a", "45"), row("b", "20")], 1, rules), 45);
  assert.equal(roomFor([row("a", "95"), row("b", "")], 1, rules), 0);
});

test("a missing percent, a missing reason and too many people are each said", () => {
  const errors = checkShares([row("a", ""), row("b", "10"), row("c", "10")], [], " ", rules);
  assert.deepEqual(Object.keys(errors.rows), ["a"]);
  assert.ok(errors.people && errors.reason);
  assert.equal(hasErrors(errors), true);
});

test("saving needs a change, unless it ends an offer", () => {
  const before = rowsFrom(shares);
  assert.ok(checkShares(before, before, "Why", rules).total);
  assert.equal(checkShares(before, before, "Why", rules, 1).total, undefined);
  assert.equal(sameRows([row("a", "1"), row("b", "2")], [row("b", "2"), row("a", "1")]), true);
  assert.equal(checkShares([], before, "Why", rules).total, undefined);
});

test("what is sent is trimmed, and rules fall back safely", () => {
  assert.deepEqual(sharesBody([{ ...row("a", "20"), job: " Photos " }, row("b", "5")], " Why "), {
    shares: [
      { employee_id: "a", percent: 20, job: "Photos" },
      { employee_id: "b", percent: 5, job: null },
    ],
    reason: "Why",
  });
  assert.deepEqual(shareRules({ "helpers.keep_percent": 15, "helpers.max_people": null }), {
    keep: 15,
    most: null,
  });
  assert.deepEqual(shareRules({}), { keep: 1, most: null });
});

const step = (state: Step["state"], who: Person | null): Step => ({
  id: `step-${state}`,
  person: who,
  last: who === null,
  state,
  decided_at: null,
});
const delivery = (change: Partial<Delivery>): Delivery => ({
  state: "review",
  form: { documentation: "off", creativity: "off", max_files: 1, max_file_mb: 1 },
  waiting_for: [],
  submissions: [],
  chain: [],
  tickets: [],
  posted: null,
  ...change,
});

test("a named step belongs to that account alone, the last one to any manager", () => {
  const named = delivery({ chain: [step("now", person("me", "admin")), step("next", null)] });
  assert.equal(presentStep(named)?.person?.id, "me");
  assert.equal(myTurn(named, "me"), true);
  assert.equal(myTurn(named, "you"), false);
  // An employee with the same id is not this dashboard account.
  assert.equal(
    myTurn(delivery({ chain: [step("now", person("me")), step("next", null)] }), "me"),
    false,
  );
  const last = delivery({ chain: [step("accepted", person("a")), step("now", null)] });
  assert.equal(myTurn(last, "you"), true);
  assert.equal(myTurn({ ...last, state: "accepted" }, "you"), false);
});

test("fixed tickets are still not closed, and reasons keep the server's order", () => {
  const tickets = (["open", "fixed", "closed"] as const).map((state) => ({
    state,
  })) as Delivery["tickets"];
  assert.equal(openTickets(delivery({ tickets })), 2);
  const said = waitingReasons({
    delivery: delivery({ waiting_for: ["tickets", "shares", "new" as "shares"] }),
  });
  assert.deepEqual(
    said.map((one) => one.id),
    ["tickets", "shares"],
  );
});
