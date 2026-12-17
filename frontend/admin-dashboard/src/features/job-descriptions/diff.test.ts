// Spec 022: the word/line diff and the document view the employee compares with.
// node --experimental-strip-types --test src/features/job-descriptions/diff.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { diffLines, diffSequence, diffWords, similar, tokens } from "./model/diff.ts";
import { documentView, formatEffectiveDate, numberItems } from "./model/document-view.ts";
import { emptyContent } from "./model/content.ts";
import type { JdDocument } from "./model/types";

const text = (segs: { kind: string; text: string }[], kind?: string) =>
  segs
    .filter((seg) => !kind || seg.kind === kind)
    .map((seg) => seg.text)
    .join("");

test("tokens keep the spaces so the text joins back", () => {
  assert.equal(tokens("Plan  the week\nahead").join(""), "Plan  the week\nahead");
});

test("equal texts give one unchanged piece; empty gives nothing", () => {
  assert.deepEqual(diffWords("Same text", "Same text"), [{ kind: "same", text: "Same text" }]);
  assert.deepEqual(diffWords("", ""), []);
});

test("a changed word is a removal then an addition, the rest unchanged", () => {
  const segs = diffWords("Reports to the team lead", "Reports to the head of department");
  assert.equal(text(segs, "same"), "Reports to the ");
  assert.equal(text(segs, "del"), "team lead");
  assert.equal(text(segs, "add"), "head of department");
  // Old text is the same + del pieces; new text is the same + add pieces, in order.
  assert.equal(text(segs.filter((s) => s.kind !== "add")), "Reports to the team lead");
  assert.equal(text(segs.filter((s) => s.kind !== "del")), "Reports to the head of department");
});

test("added words in the middle", () => {
  const segs = diffWords("Write weekly reports", "Write clear weekly reports");
  assert.equal(text(segs, "add").trim(), "clear");
  assert.equal(text(segs, "del"), "");
});

test("Arabic words diff the same way", () => {
  const segs = diffWords("إعداد التقارير الشهرية", "إعداد التقارير الأسبوعية");
  assert.equal(text(segs, "del"), "الشهرية");
  assert.equal(text(segs, "add"), "الأسبوعية");
});

test("sequence diff keeps order and marks moved entries as delete and add", () => {
  const ops = diffSequence(["a", "b", "c"], ["a", "c", "b"]);
  const before = ops.filter((op) => op.kind !== "add").map((op) => op.value);
  const after = ops.filter((op) => op.kind !== "del").map((op) => op.value);
  assert.deepEqual(before, ["a", "b", "c"]);
  assert.deepEqual(after, ["a", "c", "b"]);
});

test("line diff pairs an edited item as a change, unrelated ones stay add/del", () => {
  const lines = diffLines(
    ["Plan the sprint", "Review pull requests every day", "Order lunch"],
    ["Plan the sprint", "Review pull requests twice a day", "Mentor new joiners"],
  );
  assert.deepEqual(
    lines.map((line) => line.kind),
    ["same", "change", "del", "add"],
  );
  assert.ok(similar("Review pull requests every day", "Review pull requests twice a day"));
  assert.ok(!similar("Order lunch", "Mentor new joiners"));
});

test("line diff with only additions or removals", () => {
  assert.deepEqual(
    diffLines([], ["One", "Two"]).map((line) => line.kind),
    ["add", "add"],
  );
  assert.deepEqual(
    diffLines(["One"], []).map((line) => line.kind),
    ["del"],
  );
});

const doc = (
  patch: Partial<JdDocument> = {},
  content: Partial<JdDocument["content"]> = {},
): JdDocument => ({
  job_title: "Data Analyst",
  department: "Analytics",
  language: "en",
  effective_date: "2027-01-01",
  content: {
    ...emptyContent("I have read this job description."),
    role_purpose: "Turn data into decisions.",
    sections: [
      {
        heading: "Main duties",
        list_label: "You will:",
        items: ["Build dashboards", "Clean data"],
      },
      { heading: "Working hours", text: "Sunday to Thursday." },
    ],
    ...content,
  },
  ...patch,
});

test("document view without a previous version marks nothing", () => {
  const view = documentView(doc());
  assert.equal(view.changed, false);
  assert.equal(view.dir, "ltr");
  assert.equal(view.sections.length, 2);
  assert.ok(view.sections.every((section) => section.kind === "same"));
  assert.deepEqual(
    view.sections[0].items?.map((item) => text(item.segs)),
    ["Build dashboards", "Clean data"],
  );
  assert.equal(text(view.fields.role_purpose), "Turn data into decisions.");
  assert.equal(view.fields.note.length, 0);
});

test("document view compared with the same version finds no change", () => {
  assert.equal(documentView(doc(), doc()).changed, false);
});

test("document view marks a changed item, an added section and a removed one", () => {
  const before = doc();
  const after = doc(
    { job_title: "Senior Data Analyst" },
    {
      sections: [
        {
          heading: "Main duties",
          list_label: "You will:",
          items: ["Build dashboards", "Clean and model data"],
        },
        { heading: "Travel", text: "Occasional visits." },
      ],
    },
  );
  const view = documentView(after, before);
  assert.equal(view.changed, true);
  assert.equal(text(view.title, "add").trim(), "Senior");
  const kinds = view.sections.map((section) => section.kind);
  assert.deepEqual(kinds, ["change", "del", "add"]);
  const duties = view.sections[0];
  assert.deepEqual(
    duties.items?.map((item) => item.kind),
    ["same", "change"],
  );
  assert.equal(text(view.sections[1].heading, "del"), "Working hours");
  assert.equal(text(view.sections[2].heading, "add"), "Travel");
});

test("a renamed section in the same place is one changed section", () => {
  const before = doc(
    {},
    { sections: [{ heading: "Duties", list_label: null, items: ["A thing"] }] },
  );
  const after = doc(
    {},
    { sections: [{ heading: "Main duties", list_label: null, items: ["A thing"] }] },
  );
  const view = documentView(after, before);
  assert.deepEqual(
    view.sections.map((s) => s.kind),
    ["change"],
  );
  assert.match(text(view.sections[0].heading, "add"), /Main/);
  assert.deepEqual(
    view.sections[0].items?.map((item) => item.kind),
    ["same"],
  );
});

test("list items are numbered 1, 2, 3... per section, as in the handbook", () => {
  const view = documentView(
    doc(
      {},
      {
        sections: [
          { heading: "Main duties", list_label: null, items: ["One", " ", "Two", "Three"] },
          { heading: "Working hours", text: "Sunday to Thursday." },
          { heading: "Reporting", list_label: null, items: ["Weekly", "Monthly"] },
        ],
      },
    ),
  );
  // Blank items are dropped before numbering; numbering restarts per section.
  assert.deepEqual(
    view.sections[0].items?.map((item) => item.number),
    [1, 2, 3],
  );
  assert.equal(view.sections[1].items, null);
  assert.deepEqual(
    view.sections[2].items?.map((item) => item.number),
    [1, 2],
  );
});

test("a removed item has no number and does not use one up", () => {
  const before = doc(
    {},
    { sections: [{ heading: "Main duties", list_label: null, items: ["A", "B", "C", "D"] }] },
  );
  const after = doc(
    {},
    { sections: [{ heading: "Main duties", list_label: null, items: ["A", "C", "D", "E"] }] },
  );
  const items = documentView(after, before).sections[0].items ?? [];
  assert.deepEqual(
    items.map((item) => [item.kind, text(item.segs), item.number]),
    [
      ["same", "A", 1],
      ["del", "B", null],
      ["same", "C", 2],
      ["same", "D", 3],
      ["add", "E", 4],
    ],
  );
  // The numbers are those of the version shown: duty 4 is the fourth current item.
  const current = items
    .filter((item) => item.kind !== "del")
    .map((item) => text(item.segs, "same") || text(item.segs, "add"));
  assert.deepEqual(current, ["A", "C", "D", "E"]);
  // A removed section keeps its items struck through, all unnumbered.
  const gone = documentView(doc({}, { sections: [] }), before).sections[0];
  assert.equal(gone.kind, "del");
  assert.deepEqual(
    gone.items?.map((item) => item.number),
    [null, null, null, null],
  );
});

test("numberItems counts only items of the version shown", () => {
  assert.deepEqual(
    numberItems([
      { kind: "del", segs: [] },
      { kind: "change", segs: [] },
      { kind: "add", segs: [] },
    ]).map((item) => item.number),
    [null, 1, 2],
  );
});

test("an Arabic document reads right to left", () => {
  assert.equal(documentView(doc({ language: "ar" })).dir, "rtl");
});

test("the effective date reads as a day in the document's language", () => {
  assert.equal(formatEffectiveDate("2026-09-01", "en"), "1 September 2026");
  assert.match(formatEffectiveDate("2026-09-01", "ar") ?? "", /2026/);
  assert.equal(formatEffectiveDate(null, "en"), null);
  assert.equal(formatEffectiveDate("September 2026", "en"), "September 2026");
});
