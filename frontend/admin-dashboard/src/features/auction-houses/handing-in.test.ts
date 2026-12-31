import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptBody,
  addDelivered,
  blocking,
  explainWork,
  handInBody,
  handInProblems,
  liveSubmission,
  payouts,
  postedLine,
  queueOrder,
  ticketOrder,
  verdictProblems,
} from "./model/handing-in.ts";
import { queue } from "./model/queue.ts";
import {
  HouseError,
  type Delivery,
  type Person,
  type ReviewItem,
  type Shares,
  type Step,
  type Submission,
  type Ticket,
  type TicketState,
} from "./model/types.ts";

const person = (name: string): Person => ({
  id: name,
  kind: "employee",
  name,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const form = (change: Partial<Delivery["form"]> = {}): Delivery["form"] => ({
  documentation: "required",
  creativity: "off",
  max_files: 2,
  max_file_mb: 1,
  ...change,
});
const draft = { note: "", creativity: "", files: [] };

test("handing in asks for a note or a file, and for creativity when the house does", () => {
  assert.ok(handInProblems(draft, form()).note);
  assert.deepEqual(handInProblems({ ...draft, note: "Done" }, form()), {});
  assert.deepEqual(handInProblems({ ...draft, files: [{ size: 5 }] }, form()), {});
  assert.ok(
    handInProblems({ ...draft, note: "Done" }, form({ creativity: "required" })).creativity,
  );
  assert.ok(handInProblems({ ...draft, files: [{ size: 2 * 1024 * 1024 }] }, form()).files);
  assert.deepEqual(handInBody({ note: " Done ", creativity: "New", files: [] }, form()), {
    note: "Done",
    creativity: null,
  });
  assert.deepEqual(
    handInBody(
      { note: "Done", creativity: "", files: [] },
      form({ documentation: "off", creativity: "optional" }),
    ),
    { note: null, creativity: null },
  );
});

test("files that do not fit are left out, and the sentence says why", () => {
  const file = (name: string, size = 5) => ({ name, size });
  const result = addDelivered(
    [file("a")],
    [file("b"), file("c"), file("d", 2 * 1024 * 1024)],
    form(),
  );
  assert.deepEqual(
    result.files.map((one) => one.name),
    ["a", "b"],
  );
  assert.match(result.left!.en, /2 files at most/);
  assert.equal(addDelivered([], [file("b")], form()).left, null);
});

const shares = (percent: number): Shares => ({
  total: 55,
  owner: { person: person("Ann"), percent: 100 - percent, points: 0 },
  hidden: false,
  helpers: [
    {
      person: person("Ben"),
      now: { id: "s", percent, points: 0, job: null, state: "accepted", reason: null },
      offer: { id: "x", percent: 50, points: 0, job: null, state: "waiting", reason: null },
    },
  ],
});
test("the payout is exact, with the bonus in it, and counts only shares in force", () => {
  assert.deepEqual(
    payouts(shares(30), person("Ann"), 55, 0).people.map((one) => one.points),
    [38.5, 16.5],
  );
  const { total, people } = payouts(shares(30), person("Ann"), 55, 10);
  assert.equal(total, 60.5);
  assert.deepEqual(
    people.map((one) => one.points),
    [42.35, 18.15],
  );
  assert.equal(postedLine(people).en, "Points added: Ann 42.35 and Ben 18.15.");
});

const step = (last: boolean): Step & { id: string } => ({
  id: "step",
  person: null,
  last,
  state: "now",
  decided_at: null,
});
test("accepting names the delivery and the turn; a named step sends no bonus", () => {
  const verdict = { bonus: 10, why: " Fast ", creative: true };
  const rules = {
    bonus: { max_percent: 20, reason_required: true },
    creativity: "optional",
  } as const;
  assert.equal(acceptBody({ ...verdict, quality: 5 }, "sub", step(true), rules).quality_stars, 5);
  assert.equal(
    acceptBody({ ...verdict, quality: 4 }, "sub", step(false), rules).quality_stars,
    undefined,
  );
  assert.deepEqual(acceptBody(verdict, "sub", step(true), rules), {
    submission_id: "sub",
    step_id: "step",
    bonus_percent: 10,
    bonus_reason: "Fast",
    creative: true,
  });
  assert.deepEqual(acceptBody(verdict, "sub", step(false), rules), {
    submission_id: "sub",
    step_id: "step",
    bonus_percent: 0,
    bonus_reason: null,
    creative: false,
  });
  assert.ok(verdictProblems({ ...verdict, why: "" }, rules, true).why);
  assert.ok(
    verdictProblems({ ...verdict, creative: false }, { bonus: null, creativity: "required" }, true)
      .creative,
  );
  assert.deepEqual(
    verdictProblems(
      { bonus: 5, why: "", creative: false },
      { ...rules, creativity: "required" },
      false,
    ),
    {},
  );
});

const ticket = (number: number, state: TicketState, mine: boolean): Ticket => ({
  id: String(number),
  number,
  title: "T",
  state,
  opened_by: person("Ann"),
  opened_at: "",
  messages: [],
  can: { reply: false, mark_fixed: false, close: mine, reopen: false },
});
test("a named step waits for its own tickets, the last one for all of them", () => {
  const tickets = [ticket(1, "closed", false), ticket(2, "fixed", false), ticket(3, "open", true)];
  assert.deepEqual(
    blocking(tickets, false).map((one) => one.number),
    [3],
  );
  assert.deepEqual(
    blocking(tickets, true).map((one) => one.number),
    [2, 3],
  );
  assert.deepEqual(
    ticketOrder([...tickets, ticket(4, "open", true)]).map((one) => one.number),
    [4, 3, 2, 1],
  );
});

test("work that waits comes before work being fixed, oldest first", () => {
  const item = (task_id: string, submitted_at: string, state: ReviewItem["state"]) =>
    ({ task_id, submitted_at, state }) as ReviewItem;
  const items = [
    item("c", "2026-12-01T00:00:00Z", "returned"),
    item("b", "2026-12-03T00:00:00Z", "review"),
    item("a", "2026-12-02T00:00:00Z", "review"),
  ];
  assert.deepEqual(
    queueOrder({ waiting: 2, points_pending: 0, items }).map((one) => one.task_id),
    ["a", "b", "c"],
  );
  const sub = (id: string, state: Submission["state"]) => ({ id, state }) as Submission;
  assert.equal(liveSubmission([sub("2", "review"), sub("1", "returned")])?.id, "2");
  assert.equal(liveSubmission([]), null);
});

test("refusals are said in both languages, with the server's limit", () => {
  for (const code of [
    "DELIVERY_CHANGED",
    "TICKETS_OPEN",
    "OFFER_CHANGED",
    "SHARES_NOT_SETTLED",
    "OWN_WORK",
  ]) {
    const said = explainWork(new HouseError(code, "raw"));
    assert.notEqual(said.en, "raw", code);
    assert.match(said.ar, /[\u0600-\u06ff]/, code);
  }
  assert.match(explainWork(new HouseError("SHARES_TOO_LARGE", "raw", { most: 25 })).en, /25%/);
  assert.match(explainWork(new HouseError("TOO_MANY_FILES", "raw"), form()).en, /2 files/);
});

test("pictures are asked for a few at a time, and one that scrolled away is skipped", async () => {
  const turn = queue(2);
  let running = 0,
    most = 0;
  const job = async () => {
    running++;
    most = Math.max(most, running);
    await new Promise((done) => setTimeout(done, 1));
    running--;
    return 1;
  };
  const answers = await Promise.all([turn(job), turn(job), turn(job, () => false), turn(job)]);
  assert.deepEqual(answers, [1, 1, null, 1]);
  assert.equal(most, 2);
  await assert.rejects(turn(() => Promise.reject(new Error("no"))));
  assert.equal(await turn(job), 1);
});
