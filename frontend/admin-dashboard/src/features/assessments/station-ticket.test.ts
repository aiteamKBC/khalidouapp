import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createTicketMemory,
  createTicketRedeemer,
  openedByTracker,
  ticketFailureKind,
  trackerTicketFrom,
  withoutFragment,
  TICKET_RETRIES,
} from "./model/stationTicket.ts";
import { examListView, windowLine, windowTime } from "./model/stationList.ts";
import type { StationExamList, StationListExam } from "./model/stationView.ts";

const TICKET = "kxt_" + "a".repeat(43);

test("the ticket is read only from the fragment of a tracker-opened page", () => {
  assert.equal(trackerTicketFrom("?source=tracker", `#ticket=${TICKET}`), TICKET);
  assert.equal(trackerTicketFrom("source=tracker", `ticket=${TICKET}`), TICKET);
  assert.equal(trackerTicketFrom("", `#ticket=${TICKET}`), null);
  assert.equal(trackerTicketFrom("?source=portal", `#ticket=${TICKET}`), null);
  assert.equal(trackerTicketFrom("?source=tracker", ""), null);
  assert.equal(trackerTicketFrom("?source=tracker", "#ticket=kxs_not-a-ticket"), null);
  assert.equal(trackerTicketFrom("?source=tracker", "#ticket=kxt_<script>"), null);
  assert.equal(openedByTracker("?source=tracker"), true);
  assert.equal(openedByTracker("?x=1"), false);
  assert.equal(withoutFragment("/exam", "?source=tracker"), "/exam?source=tracker");
});

const exam = (state: StationListExam["state"], extra: Partial<StationListExam> = {}) =>
  ({
    request_id: state,
    title: `Exam ${state}`,
    title_ar: "",
    subject: null,
    level: null,
    time_limit_minutes: 30,
    item_count: 5,
    languages: ["en"],
    state,
    ...extra,
  }) as StationListExam;

const list = (exams: StationListExam[], allDone = false): StationExamList => ({
  name: "Invented person",
  person: "employee",
  notice: null,
  exams,
  all_done: allDone,
});

test("scheduled and closed exams are listed without a button and never finish the list", () => {
  const view = examListView(
    list([exam("closed"), exam("scheduled"), exam("taken"), exam("available")]),
  );
  assert.deepEqual(
    view.cards.map((card) => [card.state, card.action]),
    [
      ["available", "Start"],
      ["scheduled", null],
      ["closed", null],
      ["taken", null],
    ],
  );
  assert.equal(view.left, 1);
  assert.equal(examListView(list([exam("scheduled"), exam("taken")])).allDone, false);
  assert.equal(examListView(list([exam("taken")])).allDone, true);
  assert.equal(examListView(list([])).allDone, false);
});

test("the window is shown in the company's time zone and the screen language", () => {
  const iso = "2027-01-14T07:00:00Z";
  assert.equal(windowTime(iso, "en", "Africa/Cairo"), "14 Jan, 09:00");
  assert.match(windowTime(iso, "ar", "Africa/Cairo"), /٠٩:٠٠|09:00/);
  assert.equal(windowTime(null, "en", "UTC"), "");
  const view = examListView(
    list([
      exam("scheduled", { available_from: iso }),
      exam("closed", { available_until: iso }),
      exam("available", { available_until: iso }),
      exam("taken"),
    ]),
  );
  const lines = view.cards.map((card) => windowLine(card, "en", "UTC"));
  assert.deepEqual(lines, [
    { kind: "until", time: "14 Jan, 07:00" },
    { kind: "opens", time: "14 Jan, 07:00" },
    { kind: "closed", time: "14 Jan, 07:00" },
    null,
  ]);
});

test("a ticket is redeemed once while in flight and never replayed after it settles", async () => {
  const calls: string[] = [];
  let settle: (value: string) => void = () => {};
  const redeemer = createTicketRedeemer(
    (ticket: string) =>
      new Promise<string>((resolve) => {
        calls.push(ticket);
        settle = resolve;
      }),
  );
  // React mounting the page twice shares one request.
  const first = redeemer.run(TICKET);
  const second = redeemer.run(TICKET);
  assert.equal(first, second);
  assert.equal(calls.length, 1);
  settle("signed in");
  assert.equal(await first, "signed in");
  await Promise.resolve();
  assert.equal(redeemer.inFlight(), 0);
  // After it settled nothing is kept: a new run asks the server again
  // (which refuses a used ticket) instead of replaying the old sign-in.
  void redeemer.run(TICKET);
  assert.equal(calls.length, 2);
});

test("a failed redeem is cleared too, so the one retry is a real new request", async () => {
  let calls = 0;
  const redeemer = createTicketRedeemer(() => {
    calls += 1;
    return Promise.reject(new Error("offline"));
  });
  await assert.rejects(redeemer.run(TICKET));
  await Promise.resolve();
  assert.equal(redeemer.inFlight(), 0);
  await assert.rejects(redeemer.run(TICKET));
  assert.equal(calls, 2);
});

test("the ticket is read once per page load and forgotten after the redeem", () => {
  let reads = 0;
  const memory = createTicketMemory(() => {
    reads += 1;
    return TICKET;
  });
  assert.equal(memory.take(), TICKET);
  assert.equal(memory.take(), TICKET);
  assert.equal(reads, 1);
  memory.forget();
  // A remount after sign-out finds no ticket and does not read the address again.
  assert.equal(memory.take(), null);
  assert.equal(reads, 1);
});

test("offline and server errors may be retried; a refused ticket may not", () => {
  assert.equal(ticketFailureKind(null, 0), "temporary");
  assert.equal(ticketFailureKind(null, undefined), "temporary");
  assert.equal(ticketFailureKind("SERVER_ERROR", 503), "temporary");
  assert.equal(ticketFailureKind("EXAM_TICKET_INVALID", 401), "refused");
  assert.equal(ticketFailureKind("VALIDATION_ERROR", 422), "refused");
  assert.equal(ticketFailureKind("EXAM_TICKET_INVALID", 500), "refused");
  assert.equal(ticketFailureKind("FORBIDDEN", 403), "refused");
  assert.equal(TICKET_RETRIES, 1);
});
