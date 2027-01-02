import { Fingerprint, RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
import { ArrivalReport } from "./arrival-report";
import { MyMonitoring } from "@/features/cycle-review/components/MyMonitoring";
import { SourcePicker } from "@/features/cycle-review/components/AttendanceDays";
import type { Mode } from "@/features/cycle-review/model/overview";
import { useMyPunches } from "../use-my-punches";
import { regularPeriod } from "../model/punches";

const dayLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const button =
  "inline-flex items-center justify-center rounded-md px-3 py-2 text-sm font-semibold hover:bg-ew-bg-2 focus-visible:outline disabled:opacity-50 aria-pressed:bg-ew-solid aria-pressed:text-white";
const start = "2026-12-26";

export default function MyFingerprints({
  token,
  employeeId,
  firstActivity,
  onAttendance,
}: {
  token: string;
  employeeId: string;
  firstActivity?: string | null;
  onAttendance: () => void;
}) {
  const [report, show] = useState(false);
  const [mode, choose] = useState<Mode>("overview");
  const [picked, setPicked] = useState<string>();
  const { query, selected, today, page, setPage, go } = useMyPunches(
    token,
    employeeId,
    mode === "fingerprints" && !report,
  );
  const summary = useRef<HTMLElement>(null);
  const month = selected.length === 7;
  const days = new Map<string, string[]>();
  for (const stamp of query.data?.times ?? []) {
    const date = stamp.slice(0, 10);
    if (!days.has(date)) days.set(date, []);
    days.get(date)!.unshift(stamp.slice(11, 19));
  }
  const latest = page === 1 ? days.get(today)?.at(-1) : undefined;
  const isToday = selected === today;
  const regular = regularPeriod(selected);
  const tracked = firstActivity ? new Date(firstActivity) : null;
  const firstTime =
    tracked &&
    Number.isFinite(tracked.getTime()) &&
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Cairo" }).format(tracked) === today
      ? new Intl.DateTimeFormat("en-GB", {
          timeZone: "Africa/Cairo",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(tracked)
      : null;
  const firstInMonth =
    selected === today.slice(0, 7)
      ? today
      : selected === start.slice(0, 7)
        ? start
        : selected + "-01";
  return (
    <div className="ao-personal">
      <SourcePicker
        personal
        value={mode}
        select={(next) => {
          show(false);
          choose(next);
        }}
      />
      {mode === "fingerprints" ? (
        <>
          {report && (
            <div className="mb-3">
              <button
                className={button + " mb-2 bg-ew-card text-ew-ink"}
                onClick={() => show(false)}
              >
                Back to punches
              </button>
              <ArrivalReport token={token} employeeId={employeeId} />
            </div>
          )}
          <section
            hidden={report}
            ref={summary}
            tabIndex={-1}
            className="overflow-hidden rounded-xl border border-ew-line bg-ew-card text-ew-ink"
            aria-label="My fingerprints"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="flex items-center gap-3">
                <div
                  className={`rounded-xl p-2.5 ${latest ? "bg-emerald-100 text-emerald-800" : "bg-ew-bg-2 text-ew-ink-2"}`}
                >
                  <Fingerprint size={28} aria-hidden />
                </div>
                <div>
                  <h2 className="text-lg font-bold">My fingerprints</h2>
                  <p className="text-sm text-ew-ink-2" aria-live="polite">
                    {latest
                      ? "Latest punch today at " + latest
                      : isToday && query.isSuccess && !days.size
                        ? "No punch received today"
                        : "Terminal records"}{" "}
                    · Cairo time
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={button + " bg-ew-bg-2 font-semibold text-ew-ink"}
                  onClick={() => show(true)}
                >
                  30-day report
                </button>
                <div className="flex rounded-lg border border-ew-line p-0.5">
                  <button
                    className={button}
                    aria-pressed={!month}
                    onClick={() => month && go(firstInMonth)}
                  >
                    Day
                  </button>
                  <button
                    className={button}
                    aria-pressed={month}
                    onClick={() => go(selected.slice(0, 7))}
                  >
                    Month
                  </button>
                </div>
                <input
                  type={month ? "month" : "date"}
                  className="min-w-0 max-w-full rounded-lg border border-ew-line bg-ew-bg px-2 py-2 text-sm"
                  aria-label={month ? "Record month" : "Record day"}
                  min={start.slice(0, selected.length)}
                  max={today.slice(0, selected.length)}
                  value={selected}
                  onChange={(e) => {
                    if (e.target.value && e.target.validity.valid) go(e.target.value);
                  }}
                />
                <button className={button} onClick={() => go(today)}>
                  Today
                </button>
                <button
                  className={button}
                  aria-label="Refresh punches"
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw size={16} className={query.isFetching ? "animate-spin" : ""} />
                </button>
              </div>
            </div>
            {isToday && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ew-line px-5 py-3 text-sm">
                <span>
                  First tracker activity{" "}
                  <strong className="tabular-nums">{firstTime ?? "—"}</strong>
                </span>
                <span>
                  First fingerprint{" "}
                  <strong className="tabular-nums">
                    {page === 1 && !query.data?.more ? (days.get(today)?.[0] ?? "—") : "—"}
                  </strong>
                </span>
                <button type="button" className={button} onClick={onAttendance}>
                  View attendance
                </button>
              </div>
            )}
            {regular && <p className="px-5 py-3 text-sm font-medium bg-ew-bg">{regular}</p>}
            {query.isError && (
              <p className="border-t border-ew-line px-5 py-3 text-sm" role="alert">
                Could not refresh records. Check your connection and try again.
              </p>
            )}
            {query.isPending ? (
              <p className="p-5 text-sm" role="status">
                Loading records…
              </p>
            ) : (
              query.data &&
              (days.size ? (
                <table className="w-full text-left text-sm">
                  <thead className="border-y border-ew-line bg-ew-bg text-xs font-semibold text-ew-ink-2">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-2 py-3">Punch times</th>
                      <th className="px-3 py-3 text-right">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...days].map(([day, times]) => (
                      <tr key={day} className="border-b border-ew-line">
                        <th scope="row" className="px-4 py-4 font-medium">
                          <button className="text-left hover:underline" onClick={() => go(day)}>
                            {dayLabel.format(new Date(day + "T00:00:00Z"))}
                          </button>
                        </th>
                        <td className="px-2 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {times.map((time, i) => (
                              <time
                                key={i}
                                dateTime={day + "T" + time}
                                className="rounded-md border border-ew-line bg-ew-bg px-2 py-1 font-medium tabular-nums"
                              >
                                {time}
                              </time>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-4 text-right tabular-nums">{times.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : regular && !month ? null : (
                <div className="border-y border-ew-line bg-ew-bg px-5 py-8 text-center text-sm">
                  No fingerprint records received for this {month ? "month" : "day"}.
                </div>
              ))
            )}
            {(page > 1 || query.data?.more) && (
              <div className="flex items-center justify-end gap-2 p-3 text-sm">
                <button className={button} disabled={page === 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>{" "}
                Page {page} · Counts on this page{" "}
                <button
                  className={button}
                  disabled={!query.data?.more}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
            <p className="px-5 py-3 text-xs text-ew-ink-2">
              Repeats within 5 seconds show the first punch. A missing punch never confirms an
              absence or a checkout.
            </p>
          </section>
        </>
      ) : (
        <MyMonitoring
          mode={mode}
          picked={picked}
          choose={setPicked}
          token={token}
          employeeId={employeeId}
          today={today}
          onPunch={(date) => {
            show(false);
            choose("fingerprints");
            go(date);
            requestAnimationFrame(() => {
              summary.current?.focus({ preventScroll: true });
              summary.current?.scrollIntoView({ block: "nearest" });
            });
          }}
        />
      )}
    </div>
  );
}
