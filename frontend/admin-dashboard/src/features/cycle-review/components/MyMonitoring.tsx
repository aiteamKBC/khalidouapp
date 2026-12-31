import { useState } from "react";
import { CalendarDays, RefreshCw } from "lucide-react";
import { reportingMonth } from "@/lib/reporting-period";
import { duration, includesDay } from "../model/ledger";
import { counts, dateText, type Count, type PersonalCycle } from "../model/personal";
import { usePersonalCycle } from "../queries/usePersonalCycle";
import { MyCycleTable } from "./MyCycleTable";

const button =
  "inline-flex items-center justify-center rounded-md px-2.5 py-2 text-xs font-semibold hover:bg-ew-bg-2 disabled:opacity-50 focus-visible:outline";
type Props = { token: string; employeeId: string; today: string; onPunch: (day: string) => void };

function CycleResults({ data, onPunch }: { data: PersonalCycle; onPunch: Props["onPunch"] }) {
  const [filter, select] = useState<Count>();
  const totals = data.totals;
  const days = data.days.filter((d) => includesDay(d, filter));
  return (
    <>
      <div
        className="grid grid-cols-4 gap-px border-y border-ew-line bg-ew-line lg:grid-cols-8"
        role="group"
        aria-label="Filter days by attendance"
      >
        {counts.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => select(filter === key ? undefined : key)}
            className="flex flex-col gap-1 bg-ew-card px-3 py-3 text-left hover:bg-ew-bg-2 focus-visible:z-10 aria-pressed:bg-ew-solid aria-pressed:text-white sm:px-5"
          >
            <span className={"text-xs font-medium " + (key === filter ? "" : "text-ew-ink-2")}>
              {label}
            </span>
            <span className="text-xl font-semibold tabular-nums">{totals[key]}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 text-xs text-ew-ink-2">
        <span>
          Worked <strong className="text-ew-ink">{duration(totals.worked)}</strong>
        </span>
        <span>
          Past grace <strong className="text-ew-ink">{duration(totals.late, true)}</strong>
        </span>
        <span>
          Shift OT <strong className="text-ew-ink">{duration(totals.extra)}</strong>
        </span>
        <span>
          Punctual{" "}
          <strong className="text-ew-ink">
            {totals.punctuality == null ? "—" : totals.punctuality + "%"}
          </strong>
        </span>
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

export function MyMonitoring({ token, employeeId, today, onPunch }: Props) {
  const current = reportingMonth(today);
  const [picked, choose] = useState<string>();
  const month = picked ?? current;
  const query = usePersonalCycle(token, employeeId, month);
  const data = query.data;
  return (
    <section
      aria-label="My monitoring"
      aria-busy={query.isFetching}
      className="mt-4 min-w-0 overflow-hidden rounded-xl border border-ew-line bg-ew-card text-ew-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-ew-bg-2 p-2.5">
            <CalendarDays size={24} aria-hidden />
          </div>
          <div>
            <h2 className="text-lg font-bold">My monitoring</h2>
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
      {data && <CycleResults key={month} data={data} onPunch={onPunch} />}
    </section>
  );
}
