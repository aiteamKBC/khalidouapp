import assert from "node:assert/strict";
import test from "node:test";
import { compareJobDescriptions } from "../src/jdCompare.ts";

const previous = {
  role_purpose: "Build the product.",
  sections: [
    { heading: "Duties", items: ["Write code", "Review code", "Write tests"] },
    { heading: "Hours", text: "40 hours a week" },
    { heading: "Old section", items: ["Gone"] },
  ],
  skills: "TypeScript",
};

const current = {
  role_purpose: "Build and run the product.",
  sections: [
    { heading: " duties ", items: ["Write code", "Write tests", "Mentor juniors"] },
    { heading: "Hours", text: "40 hours a week" },
    { heading: "Travel", text: "Rare" },
  ],
  skills: "TypeScript",
};

test("marks added and removed items, changed text and new or removed sections", () => {
  const result = compareJobDescriptions(current, previous);
  assert.equal(result.hasChanges, true);
  const duties = result.sections[0];
  assert.deepEqual(
    duties.items.map((item) => [item.text, item.added]),
    [
      ["Write code", false],
      ["Write tests", false],
      ["Mentor juniors", true],
    ],
  );
  assert.deepEqual(duties.removedItems, ["Review code"]);
  assert.equal(result.sections[1].textChanged, false);
  assert.equal(result.sections[2].isNew, true);
  assert.deepEqual(result.removedSections, ["Old section"]);
  assert.equal(result.rolePurpose.changed, true);
  assert.equal(result.rolePurpose.previous, "Build the product.");
  assert.equal(result.skills.changed, false);
});

test("nothing to compare with: nothing is marked", () => {
  const result = compareJobDescriptions(current, null);
  assert.equal(result.hasChanges, false);
  assert.equal(result.sections.every((section) => !section.isNew && section.items.every((item) => !item.added)), true);
  assert.deepEqual(result.removedSections, []);
});

test("identical versions have no changes; missing content is safe", () => {
  assert.equal(compareJobDescriptions(previous, previous).hasChanges, false);
  assert.equal(compareJobDescriptions(null, null).sections.length, 0);
});
