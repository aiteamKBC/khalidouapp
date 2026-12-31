import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { employeeDay, type PortalSummary, type PortalWorkProfile } from "@/api/employee-portal";
import { retryTransientRequest } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { reportingPeriod } from "@/lib/reporting-period";
import { WorkdayTimeline } from "@/components/workday-timeline";
import { useProfileLanguage } from "@/features/profile/components/ProfileLanguage";
import AttendancePanel from "./AttendancePanel";
import { mapAttendance } from "./adapters";
import { fmtSeconds } from "./format";

export default function DayDetails({
  token,
  summary,
  profile,
  day: controlledDay,
  showFilter = true,
  expanded = false,
}: {
  token: string;
  summary: PortalSummary;
  profile?: PortalWorkProfile;
  day?: string;
  showFilter?: boolean;
  expanded?: boolean;
}) {
  const { language } = useProfileLanguage();
  const today = summary.todayTimeline.date;
  const [selectedDay, setSelectedDay] = useState("");
  const day = controlledDay || selectedDay || today;
  const inputId = useId();
  const bounds = reportingPeriod(day);
  const details = useQuery({
    queryKey: ["employee-portal", jwtSubjectScopeKey(token), "day", day],
    queryFn: ({ signal }) => employeeDay(token, day, signal),
    enabled: day !== today,
    retry: retryTransientRequest,
    staleTime: 60_000,
  });
  const current =
    day === today
      ? {
          summary: summary.today,
          timeline: summary.todayTimeline,
          attendance: summary.daily_attendance,
        }
      : details.data;
  const attendance = current
    ? mapAttendance(
        {
          ...summary,
          daily_attendance: current.attendance,
          todayTimeline: current.timeline,
        },
        profile,
      )
    : null;
  const totals = current?.summary;
  const paidRest = totals?.paid_rest_seconds ?? totals?.paid_break_seconds ?? 0;
  const metrics = totals
    ? ([
        ["Counted time", totals.active_seconds + paidRest],
        ["Paid breaks", paidRest],
        ["Idle", totals.idle_seconds],
        ["Manual approved", totals.manual_approved_seconds],
        ["Manual pending", totals.manual_pending_seconds],
        ["Payable time", current!.attendance.total_payable_seconds],
      ] as const)
    : [];
  const moveDay = (offset: number) => {
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + offset);
    setSelectedDay(next.toISOString().slice(0, 10));
  };
  return (
    <section className="k-card mb-3 p-3.5" aria-label="Daily details">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-ew-plum">Day details</h2>
          <p className="text-xs text-ew-muted">
            Reporting month: {bounds.start} – {bounds.end} · Always 26–25
          </p>
        </div>
        {showFilter && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="Previous day" onClick={() => moveDay(-1)}>
              ←
            </button>
            <label className="text-xs" htmlFor={inputId}>
              Day
            </label>
            <input
              id={inputId}
              type="date"
              value={day}
              max={today}
              className="rounded-md border border-ew-line bg-ew-card p-2 text-sm"
              onChange={(event) => {
                if (event.target.value && event.target.value <= today)
                  setSelectedDay(event.target.value);
              }}
            />
            <button
              type="button"
              aria-label="Next day"
              disabled={day >= today}
              className="disabled:opacity-30"
              onClick={() => moveDay(1)}
            >
              →
            </button>
            <button type="button" className="text-xs underline" onClick={() => setSelectedDay("")}>
              Today
            </button>
          </div>
        )}
      </div>
      {!current ? (
        details.isError ? (
          <p role="alert" className="mt-3 text-sm">
            Could not load this day.{" "}
            <button type="button" className="underline" onClick={() => void details.refetch()}>
              Retry
            </button>
          </p>
        ) : (
          <p role="status" className="mt-3 text-sm">
            Loading day details…
          </p>
        )
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-6">
            {metrics.map(([label, seconds]) => (
              <div key={label}>
                <dt className="text-xs text-ew-muted">{label}</dt>
                <dd className="font-semibold text-ew-ink">{fmtSeconds(seconds)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-ew-muted">
            {totals?.screenshot_count ?? 0} screenshots · Paid breaks are included in counted time.
          </p>
          <details className="mt-3" open={expanded || undefined}>
            <summary className="cursor-pointer text-sm font-semibold text-ew-plum">
              Attendance and activity for {day}
            </summary>
            <div className="mt-3 space-y-3">
              {attendance && (
                <AttendancePanel
                  attendance={attendance}
                  activity={[]}
                  showActivity={false}
                  title={day === today ? "Today's attendance" : `Attendance · ${day}`}
                />
              )}
              <WorkdayTimeline timeline={current.timeline} language={language} />
            </div>
          </details>
        </>
      )}
    </section>
  );
}
