import { apiDownload, apiFetch, withQuery } from "@/api/client";
import { listScreenshotPage } from "@/api/screenshots";
import type { Range, Row } from "../model/ledger";

type Page = { rows: Row[]; next: string | null };
export async function loadRows(range: Range, signal: AbortSignal) {
  const rows: Row[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  do {
    signal.throwIfAborted();
    const page: Page = await apiFetch<Page>(
      withQuery("/cycle-review", { ...range, after }),
      { signal },
      undefined,
      { timeoutMs: 90000 },
    );
    if (page.next && seen.has(page.next)) throw Error("Repeated page. Please retry.");
    for (const row of page.rows) {
      if (seen.has(row.id)) throw Error("Roster changed. Please retry.");
      seen.add(row.id);
      rows.push(row);
    }
    after = page.next ?? undefined;
    if (after && after !== page.rows.at(-1)?.id) throw Error("Incomplete page. Please retry.");
  } while (after);
  return rows;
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
