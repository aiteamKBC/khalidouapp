import assert from "node:assert/strict";
import { test } from "node:test";
import { openedByTracker, trackerTicketFrom, withoutFragment } from "./model/stationTicket.ts";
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
