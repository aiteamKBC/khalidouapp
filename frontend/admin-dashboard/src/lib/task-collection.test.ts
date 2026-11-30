import test from "node:test";
import assert from "node:assert/strict";
import { readTaskCollection } from "./task-collection.ts";

test("a scoped task board loads assignments beyond the first 200 tasks", async () => {
  const calls: number[] = [];
  const result = await readTaskCollection(async (page) => {
    calls.push(page);
    return {
      data: Array.from({ length: page === 1 ? 200 : 7 }, (_, index) => ({
        id: String((page - 1) * 200 + index),
      })),
      meta: { total_pages: 2 },
    };
  });
  assert.equal(result.length, 207);
  assert.equal(result.at(-1)?.id, "206");
  assert.deepEqual(calls, [1, 2]);
});

test("small task collections make one request and empty collections settle", async () => {
  let calls = 0;
  assert.deepEqual(
    await readTaskCollection(async () => {
      calls++;
      return { data: [], meta: { total_pages: 0 } };
    }),
    [],
  );
  assert.equal(calls, 1);
});

test("task collection cancellation stops before fetching another page", async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(
    readTaskCollection(async () => {
      calls++;
      controller.abort();
      return { data: [{ id: "a" }], meta: { total_pages: 2 } };
    }, controller.signal),
    { name: "AbortError" },
  );
  assert.equal(calls, 1);
});

test("failed or repeated task pages never become a successful partial collection", async () => {
  await assert.rejects(
    readTaskCollection(async (page) => {
      if (page === 2) throw new Error("Unavailable");
      return { data: [{ id: "a" }], meta: { total_pages: 2 } };
    }),
    /Unavailable/,
  );
  await assert.rejects(
    readTaskCollection(async () => ({ data: [{ id: "a" }], meta: { total_pages: 3 } })),
    /did not advance/,
  );
});
