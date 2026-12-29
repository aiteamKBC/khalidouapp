// Spec 023: the guide inside the app. Every name it quotes has to be on the screens, in both languages.
// node --experimental-strip-types --test src/features/auction-houses/guide.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { employeeChapter, managerChapter, pieces, wordsOf, type Chapter } from "./guide/content.ts";
import { EMPLOYEE_GUIDE } from "./guide/employee-guide.ts";
import { MANAGER_GUIDE } from "./guide/manager-guide.ts";

const guides: [string, Chapter[]][] = [
  ["employee", EMPLOYEE_GUIDE],
  ["manager", MANAGER_GUIDE],
];
const everyString = guides.flatMap(([guide, chapters]) =>
  chapters.flatMap((chapter) =>
    wordsOf(chapter).map((text) => ({ at: `${guide}/${chapter.id}`, text })),
  ),
);
const labels = (sentence: string) =>
  pieces(sentence)
    .filter((one) => one.label)
    .map((one) => one.text);

/** What the screens say: every source file of the feature but the guide and the tests, and the server's list of rules. */
const here = new URL("./", import.meta.url);
const source = [
  ...readdirSync(here, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter(
      (name) => /\.tsx?$/.test(name) && !name.endsWith(".test.ts") && !name.startsWith("guide/"),
    )
    .map((name) => new URL(name, here)),
  new URL("../../../../../backend/app/domain/auction_houses/catalogue.py", import.meta.url),
]
  .map((file) => readFileSync(file, "utf8").replace(/\s+/g, " "))
  .join("\n");
const onScreen = (en: string, ar: string) =>
  source.includes(`"${en}", "${ar}"`) || source.includes(`en: "${en}", ar: "${ar}"`);

test("both guides cover everything the owner asked for", () => {
  // Topic, the chapter that has it, and words that chapter must use.
  const asked: Record<string, [string, string, RegExp][]> = {
    employee: [
      ["finding auctions", "find", /Auctions/],
      ["sealed bids", "bid", /sealed/],
      ["a quantity", "lots", /Points for each one/],
      ["parts", "lots", /each part/],
      ["helpers and shares", "helpers", /Share this work/],
      ["handing in", "handin", /Hand in the work/],
      ["tickets", "tickets", /Mark fixed/],
      ["points", "points", /My points/],
      ["asking for work", "requests", /Ask to do a task/],
      ["strikes", "strikes", /Strikes/],
      ["bans", "strikes", /ban/],
    ],
    manager: [
      ["houses", "houses", /New house/],
      ["publishing", "publish", /New task/],
      ["awarding", "award", /Award the task/],
      ["bulk tasks", "lots", /Many of the same/],
      ["split tasks", "lots", /In parts/],
      ["routine tasks", "routines", /Make it a routine/],
      ["acceptance", "accept", /Work to review/],
      ["taking work back", "takeback", /Take the work back/],
      ["strikes", "strikes", /Give a strike/],
      ["requests", "requests", /Agree as asked/],
      ["settings", "settings", /Save changes/],
    ],
  };
  for (const [guide, chapters] of guides) {
    for (const [topic, id, words] of asked[guide]!) {
      const chapter = chapters.find((one) => one.id === id);
      assert.ok(chapter, `${guide}: ${topic}`);
      assert.match(
        wordsOf(chapter)
          .map((one) => one.en)
          .join(" "),
        words,
        `${guide}: ${topic}`,
      );
    }
    assert.equal(
      new Set(chapters.map((one) => one.id)).size,
      chapters.length,
      `${guide}: a chapter appears once`,
    );
  }
});

test("every string is there in both languages, and each language is its own", () => {
  for (const { at, text } of everyString) {
    assert.ok(text.en.trim() && text.ar.trim(), `${at}: ${text.en || text.ar}`);
    assert.match(text.ar, /\p{Script=Arabic}/u, `${at}: ${text.ar}`);
    assert.doesNotMatch(text.en, /\p{Script=Arabic}/u, `${at}: ${text.en}`);
    for (const said of [text.en, text.ar])
      assert.doesNotMatch(
        pieces(said)
          .map((one) => one.text)
          .join(""),
        /\[\[|\]\]/,
        `${at}: ${said}`,
      );
  }
});

test("every quoted name is on a screen, as the same pair in both languages", () => {
  let checked = 0;
  for (const { at, text } of everyString) {
    const en = labels(text.en),
      ar = labels(text.ar);
    assert.equal(en.length, ar.length, `${at}: ${text.en}`);
    // The order may differ between the languages, so each name looks for its partner in the same sentence.
    for (const name of en)
      assert.ok(
        ar.some((other) => onScreen(name, other)),
        `${at}: “${name}” with one of ${ar.join(" | ")}`,
      );
    for (const name of ar)
      assert.ok(
        en.some((other) => onScreen(other, name)),
        `${at}: “${name}” with one of ${en.join(" | ")}`,
      );
    checked += en.length;
  }
  assert.ok(checked > 100);
});

test("the guide opens at the chapter of the screen", () => {
  const manager = (path: string) => managerChapter(`/auction-houses${path}`);
  assert.equal(manager(""), "houses");
  assert.equal(manager("/"), "houses");
  assert.equal(manager("/h1"), "houses");
  assert.equal(manager("/h1/new"), "publish");
  assert.equal(manager("/h1/routines"), "routines");
  assert.equal(manager("/routines/r1/publish"), "routines");
  assert.equal(manager("/task/t1/bids"), "award");
  assert.equal(manager("/reviews"), "accept");
  assert.equal(manager("/requests"), "requests");
  assert.equal(manager("/leaderboard"), "results");
  assert.equal(manager("/statistics"), "results");
  assert.equal(manager("/strikes"), "strikes");
  assert.equal(manager("/settings"), "settings");
  assert.equal(managerChapter("/employee"), undefined);
  assert.equal(employeeChapter("work", undefined), "work");
  assert.equal(employeeChapter("work", "share"), "helpers");
  assert.equal(employeeChapter("work", "offers"), "helpers");
  assert.equal(employeeChapter("work", "points"), "points");
  assert.equal(employeeChapter("work", "requests"), "requests");
  assert.equal(employeeChapter("work", "ask"), "requests");
  // The page in place of My work stays behind when another view is open.
  assert.equal(employeeChapter("auctions", "share"), "find");
  assert.equal(employeeChapter("review", undefined), "review");
  assert.equal(employeeChapter("leaderboard", undefined), "points");
  assert.equal(employeeChapter("statistics", undefined), "points");
});
