import assert from "node:assert/strict";
import test from "node:test";
import { frontendViolations } from "./check-architecture.mjs";

const check = (files) => frontendViolations(null, new Map(Object.entries(files)));

test("API contracts cannot be owned by a UI component, even for type-only imports", () => {
  assert.match(
    check({ "api/attendance.ts": 'import type { Status } from "@/components/status";' }).join("\n"),
    /API adapter must not depend on presentation/,
  );
});
test("pure models reject transport through dynamic imports and re-export chains", () => {
  assert.match(
    check({
      "features/time/model/rules.ts": 'export * from "@/lib/hidden";',
      "lib/hidden.ts": 'export const read = () => import("@/api/client");',
    }).join("\n"),
    /pure model must not depend on transport/,
  );
});
test("pure models cannot bypass the adapter with direct browser I/O", () => {
  assert.match(
    check({ "features/time/model/rules.ts": 'export const read = () => fetch("/api");' }).join(
      "\n",
    ),
    /must not perform browser or network I\/O/,
  );
});
test("feature components consume query adapters instead of fetching inside the view", () => {
  assert.match(
    check({
      "features/time/components/Clock.tsx": 'import { useQuery } from "@tanstack/react-query";',
    }).join("\n"),
    /must use its query\/action adapter/,
  );
});
test("query adapters cannot import their consumer components through relative paths", () => {
  assert.match(
    check({ "features/time/queries/useTime.ts": 'import Clock from "../components/Clock";' }).join(
      "\n",
    ),
    /query adapter must not depend on presentation/,
  );
});
test("inward dependencies and type-only wire props preserve valid feature boundaries", () => {
  assert.deepEqual(
    check({
      "types/index.ts": "export type Day = { seconds: number };",
      "features/time/model/rules.ts":
        'import type { Day } from "@/types"; export const total = (day: Day) => day.seconds;',
      "api/time.ts": 'import { total } from "@/features/time/model/rules";',
      "features/time/queries/useTime.ts":
        'import { useQuery } from "@tanstack/react-query"; import "@/api/time";',
      "features/time/components/Clock.tsx":
        'import type { Day } from "@/api/time"; import "../queries/useTime";',
    }),
    [],
  );
});
