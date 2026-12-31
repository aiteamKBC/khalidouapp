import { apiDownload, apiFetch, withQuery } from "@/api/client";
import { listScreenshotPage } from "@/api/screenshots";
import type { Range, Row } from "../model/ledger";

type Page = { rows: Row[]; next: string | null };
export async function loadPage(
  range: Range,
  after: string | null,
  signal: AbortSignal,
  arrivals = false,
) {
  signal.throwIfAborted();
  const page = await apiFetch<Page>(
    withQuery("/cycle-review", {
      ...range,
      arrivals: arrivals ? "true" : undefined,
      after: after ?? undefined,
    }),
    { signal },
    undefined,
    { timeoutMs: 90000 },
  );
  // API ordering is strictly increasing by UUID, including across page boundaries.
  let previous = after;
  for (const row of page.rows) {
    if (previous && row.id <= previous) throw Error("Roster changed. Please retry.");
    previous = row.id;
  }
  if (page.next && page.next !== page.rows.at(-1)?.id)
    throw Error("Incomplete page. Please retry.");
  return page;
}
export function getCaptures(
  id: string,
  from: string,
  until: string,
  page: number,
  signal: AbortSignal,
) {
  return listScreenshotPage(
    { employeeId: id, capturedFrom: from, capturedUntil: until, page, pageSize: 8 },
    signal,
  );
}
export async function workbook(range: Range, employees: string[], signal: AbortSignal) {
  return (
    await apiDownload("/cycle-review/export", {
      signal,
      jsonBody: { ...range, employees },
      timeoutMs: 180000,
    })
  ).blob;
}
