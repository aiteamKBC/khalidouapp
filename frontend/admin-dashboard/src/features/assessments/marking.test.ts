// Owner request 14 Dec: per-question weights and marking guides sent with the keys.
import assert from "node:assert/strict";
import test from "node:test";
import { itemSettings } from "./model/admin-results.ts";

test("only weights other than 1 and guides of written questions are sent", () => {
  const sent = itemSettings(
    {
      Q1: { weight: "1", guide: "" },
      Q2: { weight: "2", guide: "" },
      // A guide typed on a choice question is never sent as a guide.
      Q3: { weight: "1", guide: "stray text" },
      W1: { weight: "3", guide: "  names two trade-offs  " },
      W2: { weight: "1", guide: "one example" },
      W3: { weight: "1", guide: "   " },
    },
    [{ original_id: "W1" }, { original_id: "W2" }, { original_id: "W3" }],
  );
  assert.deepEqual(sent, [
    { item_id: "Q2", weight: 2, marking_guide: "" },
    { item_id: "W1", weight: 3, marking_guide: "names two trade-offs" },
    { item_id: "W2", weight: 1, marking_guide: "one example" },
  ]);
});
