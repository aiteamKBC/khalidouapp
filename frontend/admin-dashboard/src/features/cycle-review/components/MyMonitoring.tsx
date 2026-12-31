import { useState } from "react";
import { CalendarDays, RefreshCw } from "lucide-react";
import { reportingMonth } from "@/lib/reporting-period";
import { columns, durations, duration, formatDeductions, includesDay } from "../model/ledger";
import { dateText, type Count, type PersonalCycle } from "../model/personal";
import { usePersonalCycle } from "../queries/usePersonalCycle";
import { MyCycleTable } from "./MyCycleTable";
import { AttendanceDays, TodayComparison } from "./AttendanceDays";

const button =
  "inline-flex items-center justify-center rounded-md px-2.5 py-2 text-xs font-semibold hover:bg-ew-bg-2 disabled:opacity-50 focus-visible:outline";
type Props = { token: string; employeeId: string; today: string; onPunch: (day: string) => void };

function CycleResults({ data, onPunch }: { data: PersonalCycle; onPunch: Props["onPunch"] }) {
  const [filter, select] = useState<Count>();
  const [more, setMore] = useState(false);
  const totals = data.totals;
  const metrics: [Count, string][] = [...columns.slice(0, 16), ["review", "Review"]];
  if (more) metrics.push(...columns.slice(16));
  function value(key: Count) {
    if (key === "review") return data.review?.length ?? 0;
    const amount = totals[key];
    if (amount == null) return "—";
    if (key === "deductions") return formatDeductions(amount, data.deduction_amounts ?? {});
    if (key === "punctuality") return amount + "%";
    return durations.some((k) => k === key)
      ? duration(amount, key === "raw" || key === "late")
      : amount;
  }
  const days = data.days.filter((d) => includesDay(d, filter));
  return (
    <>
      <div
        className="grid grid-cols-2 gap-px border-y border-ew-line bg-ew-line sm:grid-cols-4 xl:grid-cols-8"
        role="group"
        aria-label="Filter days by attendance"
      >
        {metrics.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => select(filter === key ? undefined : key)}
            className={
              "flex min-w-0 flex-col justify-between gap-1 bg-ew-card px-3 py-2.5 text-left hover:bg-ew-bg-2 focus-visible:z-10 aria-pressed:bg-ew-solid aria-pressed:text-white sm:px-4 " +
              (key === "deductions"
                ? "col-span-2"
                : key === "review"
                  ? "col-span-2 xl:col-span-3"
                  : "")
            }
          >
            <span className={"text-xs font-medium " + (key === filter ? "" : "text-ew-ink-2")}>
              {label}
            </span>
            <span className="max-w-full break-words text-base font-semibold tabular-nums">
              {value(key)}
            </span>
            {key === "review" && !!data.review?.length && (
              <span className="text-xs">{data.review.join(" · ")}</span>
            )}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 text-xs text-ew-ink-2">
        <button
          type="button"
          aria-expanded={more}
          className={button + " border border-ew-line text-ew-ink font-semibold"}
          onClick={() => {
            if (more && filter && columns.slice(16).some(([key]) => key === filter))
              select(undefined);
            setMore(!more);
          }}
        >
          {more ? "Fewer metrics" : "All metrics"}
        </button>
        <span className="ml-auto" role="status">
          {days.length} of {data.days.length} days
        </span>
        {filter && (
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => select(undefined)}
          >
            Show all
          </button>
        )}
      </div>
      {days.length ? (
        <MyCycleTable key={filter} days={days} onPunch={onPunch} />
      ) : (
        <p className="border-t border-ew-line px-5 py-8 text-center text-sm text-ew-ink-2">
          No days match this filter.
        </p>
      )}
      <p className="border-t border-ew-line px-5 py-3 text-xs leading-relaxed text-ew-ink-2">
        Select a date for details or a fingerprint for all punches. Punches use Cairo time.
        Attendance and lateness follow your tracker and shift schedule. Worked hours use h:mm.
      </p>
    </>
  );
}

export function MyMonitoring({
  token,
  employeeId,
  today,
  onPunch,
  mode,
  picked,
  choose,
}: Props & { mode: "overview" | "tracker"; picked?: string; choose: (v?: string) => void }) {
  const current = reportingMonth(today);
  const month = picked ?? current;
  const query = usePersonalCycle(token, employeeId, month, month === current);
  const data = query.data;
  const now = data?.days.find((d) => d.date === today);
  const overview = mode === "overview";
  return (
    <section
      aria-label={overview ? "My attendance overview" : "My monitoring"}
      aria-busy={query.isFetching}
      className="mt-4 min-w-0 overflow-hidden rounded-xl border border-ew-line bg-ew-card text-ew-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-ew-bg-2 p-2.5">
            <CalendarDays size={24} aria-hidden />
          </div>
          <div>
            <h2 className="text-lg font-bold">
              {overview ? "My attendance overview" : "My monitoring"}
            </h2>
            <p className="text-sm text-ew-ink-2">
              {data ? dateText(data.start) + " – " + dateText(data.end) : "Attendance cycle"}
            </p>
          </div>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <label className="flex flex-wrap items-center gap-2 text-xs font-medium">
            Cycle ending
            <input
              type="month"
              min="1901-01"
              max={current}
              value={month}
              className="min-w-0 max-w-full rounded-lg border border-ew-line bg-ew-bg px-2 py-2 text-sm"
              onChange={(e) => {
                const input = e.currentTarget;
                if (input.value && input.validity.valid)
                  choose(input.value === current ? undefined : input.value);
              }}
            />
          </label>
          {month !== current && (
            <button className={button} type="button" onClick={() => choose(undefined)}>
              Current cycle
            </button>
          )}
          <button
            type="button"
            aria-label="Refresh monitoring"
            className={button}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={16} className={query.isFetching ? "animate-spin" : ""} />
          </button>
        </div>
      </div>
      {query.isError && (
        <p role="alert" className="px-5 pb-4 text-sm text-ew-bad">
          Could not refresh your attendance.{" "}
          <button type="button" className="underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      )}
      {query.isPending && (
        <p role="status" className="px-5 pb-5 text-sm text-ew-ink-2">
          Loading your attendance…
        </p>
      )}
      {data &&
        (overview ? (
          <>
            {now && <TodayComparison day={now} />}
            <AttendanceDays key={month} days={data.days} today={today} onDay={onPunch} personal />
          </>
        ) : (
          <CycleResults key={month} data={data} onPunch={onPunch} />
        ))}
    </section>
  );
}
