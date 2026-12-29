import { test } from "node:test";
import assert from "node:assert/strict";
import {
  exact,
  firstPercent,
  headcount,
  isSame,
  isSettled,
  mostFor,
  offersFrom,
  ownerKeeps,
  preview,
  roomLeft,
} from "./model/helper-shares.ts";
import type {
  Person,
  ShareBoard,
  ShareLine,
  Shares,
  ShareState,
  ShareTerms,
} from "./model/types.ts";

const person = (id: string): Person => ({
  id,
  kind: "employee",
  name: id,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const terms = (
  percent: number,
  points: number,
  state: ShareState,
  job: string | null = null,
): ShareTerms => ({ id: `s${percent}`, percent, points, job, state, reason: null });
const line = (id: string, now: ShareTerms | null, offer: ShareTerms | null = null): ShareLine => ({
  person: person(id),
  now,
  offer,
});
const shares = (...helpers: ShareLine[]): Shares => ({
  total: 55,
  owner: { person: person("me"), percent: 100, points: 55 },
  helpers,
  hidden: false,
});
const board = (all: Shares): ShareBoard => ({
  task: { id: "t", title: "T", deadline: null },
  house: { id: "h", name: { en: "H", ar: "" }, everyone: true, teams: [] },
  shares: all,
  rules: { max_people: 3, keep_percent: 40, must_accept: true, manager_approves: false },
  people: [],
  can_change: true,
});

test("figures are written exactly: 30% of 55 is 16.5", () => {
  assert.equal(exact(16.5), "16.5");
  assert.equal(exact(17), "17");
  assert.equal(exact(1234.05), "1,234.05");
  const one = preview(board(shares()), [person("ann")], { ann: { percent: 30, job: "" } });
  assert.equal(one.helpers[0]!.offer!.points, 16.5);
  assert.deepEqual(ownerKeeps(one), { percent: 70, points: 38.5 });
});

test("a share in force counts at its own size while a change waits", () => {
  const all = shares(line("ann", terms(30, 16.5, "accepted"), terms(10, 5.5, "waiting")));
  assert.deepEqual(ownerKeeps(all), { percent: 70, points: 38.5 });
  assert.equal(isSettled(all), false);
  assert.equal(isSettled(shares(line("ann", terms(30, 16.5, "accepted")))), true);
});

test("a declined part is back with the winner, but still has to be settled", () => {
  const all = shares(line("ann", null, terms(30, 16.5, "declined")));
  assert.deepEqual(ownerKeeps(all), { percent: 100, points: 55 });
  assert.equal(isSettled(all), false);
  assert.equal(headcount(all, {}), 0);
  assert.equal(roomLeft(all, {}, 40), 60);
});

test("room counts the larger of the share in force and the one offered", () => {
  const all = shares(
    line("ann", terms(30, 16.5, "accepted"), terms(10, 5.5, "waiting")),
    line("ben", null, terms(20, 11, "waiting")),
  );
  assert.equal(roomLeft(all, {}, 40), 10);
  assert.equal(mostFor("ben", all, {}, 40), 30);
  assert.equal(mostFor("ben", all, { ann: { percent: 45, job: "" } }, 40), 15);
  assert.equal(headcount(all, { cara: { percent: 5, job: "" } }), 3);
  assert.equal(firstPercent(60), 20);
  assert.equal(firstPercent(7), 7);
});

test("only what changes something is sent, and 0 asks a helper to leave", () => {
  const all = shares(
    line("ann", terms(30, 16.5, "accepted", "Photos")),
    line("ben", terms(10, 5.5, "accepted")),
  );
  assert.equal(isSame(all.helpers[0], { percent: 30, job: " Photos " }), true);
  assert.deepEqual(
    offersFrom(all, {
      ann: { percent: 30, job: "Photos" },
      ben: { percent: 0, job: "" },
      cara: { percent: 15, job: " Sound " },
    }),
    [
      { employee_id: "ben", percent: 0, job: null },
      { employee_id: "cara", percent: 15, job: "Sound" },
    ],
  );
  const seen = preview(board(all), [person("cara")], {
    ann: { percent: 30, job: "Photos" },
    ben: { percent: 0, job: "" },
    cara: { percent: 15, job: "" },
  });
  assert.equal(seen.helpers[0]!.offer, null);
  assert.equal(seen.helpers[1]!.now!.percent, 10);
  assert.equal(seen.helpers[1]!.offer!.percent, 0);
  assert.equal(seen.helpers[2]!.offer!.points, 8.25);
});
