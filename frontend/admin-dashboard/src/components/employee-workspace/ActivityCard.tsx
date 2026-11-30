import { activityData, activityDays } from "./activity-data";
import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { employeeDay, type PortalSummary, type PortalWorkProfile } from "@/api/employee-portal";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { retryTransientRequest } from "@/api/client";
import DayDetails from "./DayDetails";
import BreakdownDrawer from "./BreakdownDrawer";
import { mapSummaries } from "./adapters";
import { countedSeconds, type SummaryKey, type TimeSummary } from "./model";
import { fmtSeconds } from "./format";

// V211's activity chart uses account totals; pending requests never count as worked time.
export default function ActivityCard({
  summary,
  summaries,
  onBreakdown,
  token,
  profile,
}: {
  token: string;
  profile?: PortalWorkProfile;
  summary: PortalSummary;
  summaries: TimeSummary[];
  onBreakdown: (key: SummaryKey) => void;
}) {
  const [period, setPeriod] = useState<SummaryKey>("today");
  const [showWorked, setShowWorked] = useState(true);
  const [showIdle, setShowIdle] = useState(true);
  const [selectedDay, setSelectedDay] = useState("");
  const [dayBreakdownOpen, setDayBreakdownOpen] = useState(false);
  const chartId = useId();
  const today = summary.todayTimeline.date;
  const day = selectedDay || today;
  const historical = day !== today;
  const dayQuery = useQuery({
    queryKey: ["employee-portal", jwtSubjectScopeKey(token), "day", day],
    queryFn: ({ signal }) => employeeDay(token, day, signal),
    enabled: period === "today" && historical,
    retry: retryTransientRequest,
    staleTime: 60_000,
  });
  const daySummary = useMemo(
    () =>
      historical && dayQuery.data
        ? {
            ...summary,
            today: dayQuery.data.summary,
            todayTimeline: dayQuery.data.timeline,
            daily_attendance: dayQuery.data.attendance,
          }
        : summary,
    [historical, dayQuery.data, summary],
  );
  const dayScope = useMemo(() => {
    const scope = mapSummaries(daySummary, profile)[0];
    return historical ? { ...scope, label: `Day · ${day}` } : scope;
  }, [daySummary, profile, historical, day]);
  const selected = period === "today" ? dayScope : summaries.find((item) => item.key === period)!;
  const ready = period !== "today" || !historical || Boolean(dayQuery.data);
  const data = useMemo(
    () => activityData(period === "today" ? daySummary : summary, period),
    [summary, daySummary, period],
  );
  const days = useMemo(
    () => (period === "today" ? [] : activityDays(summary, period)),
    [summary, period],
  );
  const selectDay = (value: string) => {
    if (value && value <= today) {
      setSelectedDay(value);
      setPeriod("today");
      setDayBreakdownOpen(false);
    }
  };
  const moveDay = (offset: number) => {
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + offset);
    selectDay(next.toISOString().slice(0, 10));
  };
  return (
    <section className="k-card ew-activity" aria-labelledby={`${chartId}-title`}>
      <header className="ew-activity-header">
        <div>
          <h2 id={`${chartId}-title`}>Activity</h2>
          <p>Your recorded time, across the day and beyond.</p>
        </div>
        <div className="ew-period-tabs" role="group" aria-label="Activity period">
          {(["today", "week", "month"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={period === key}
              onClick={() => setPeriod(key)}
            >
              {key === "today" ? "Day" : key === "week" ? "Week" : "Month"}
            </button>
          ))}
        </div>
      </header>
      <div className="ew-activity-day-filter">
        <label htmlFor={`${chartId}-day`}>Choose a day</label>
        <button type="button" aria-label="Previous activity day" onClick={() => moveDay(-1)}>
          ←
        </button>
        <input
          id={`${chartId}-day`}
          type="date"
          value={day}
          max={today}
          onChange={(event) => selectDay(event.target.value)}
        />
        <button
          type="button"
          aria-label="Next activity day"
          disabled={day >= today}
          onClick={() => moveDay(1)}
        >
          →
        </button>
        <button
          type="button"
          onClick={() => {
            setSelectedDay("");
            setPeriod("today");
          }}
        >
          Today
        </button>
      </div>
      {!ready ? (
        <div className="ew-activity-chart" role={dayQuery.isError ? "alert" : "status"}>
          {dayQuery.isError ? (
            <>
              Could not load this day.{" "}
              <button type="button" onClick={() => void dayQuery.refetch()}>
                Retry
              </button>
            </>
          ) : (
            "Loading selected day…"
          )}
        </div>
      ) : (
        <>
          <div className="ew-activity-totals">
            <div>
              <span>Counted time</span>
              <strong>{fmtSeconds(countedSeconds(selected.breakdown))}</strong>
            </div>
            <div>
              <span>Idle</span>
              <strong>{fmtSeconds(selected.breakdown.idleSeconds)}</strong>
            </div>
            <div>
              <span>Paid breaks</span>
              <strong>{fmtSeconds(selected.breakdown.paidBreakSeconds ?? 0)}</strong>
            </div>
            <button
              type="button"
              onClick={() =>
                period === "today" && historical ? setDayBreakdownOpen(true) : onBreakdown(period)
              }
            >
              View breakdown →
            </button>
          </div>
          <div className="ew-activity-legend" role="group" aria-label="Chart series">
            <button
              type="button"
              aria-pressed={showWorked}
              onClick={() => setShowWorked((value) => !value)}
            >
              <i className="ew-legend-worked" />
              {period === "today" ? "Work + paid breaks" : "Counted time"}
            </button>
            <button
              type="button"
              aria-pressed={showIdle}
              onClick={() => setShowIdle((value) => !value)}
            >
              <i className="ew-legend-idle" />
              Idle
            </button>
            <span>
              <i style={{ background: "var(--k-teal, #14b8a6)" }} />
              Paid breaks (included)
            </span>
            <span>Hours · {selected.range}</span>
          </div>
          <div
            className="ew-activity-chart"
            role="img"
            aria-label={`${period === "today" ? "Hourly tracked" : "Daily counted"} time and idle time in hours`}
          >
            {data.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={data}
                  margin={{ top: 12, right: 18, bottom: 0, left: -18 }}
                  accessibilityLayer
                >
                  <CartesianGrid stroke="var(--k-line)" strokeDasharray="3 6" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "var(--k-muted)", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={25}
                  />
                  <YAxis
                    tick={{ fill: "var(--k-muted)", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    domain={[0, "auto"]}
                  />
                  <Tooltip
                    formatter={(value, name) => [fmtSeconds(Number(value) * 3600), name]}
                    contentStyle={{
                      background: "var(--k-card)",
                      borderColor: "var(--k-line)",
                      borderRadius: 10,
                      color: "var(--k-ink)",
                      fontSize: 12,
                    }}
                  />
                  <Line
                    hide={!showWorked}
                    type="monotone"
                    dataKey="worked"
                    name={period === "today" ? "Work + paid breaks" : "Counted time"}
                    stroke="var(--k-pink)"
                    strokeWidth={3}
                    dot={{ r: 3, fill: "var(--k-card)", strokeWidth: 2 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="paidBreak"
                    name="Paid breaks (included)"
                    stroke="var(--k-teal, #14b8a6)"
                    strokeWidth={2}
                    dot={{ r: 2 }}
                    isAnimationActive={false}
                  />
                  <Line
                    hide={!showIdle}
                    type="monotone"
                    dataKey="idle"
                    name="Idle"
                    stroke="var(--k-amber)"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={{ r: 2 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <p className="ew-hub-empty">No recorded activity for this period yet.</p>
            )}
          </div>
          {period === "today" && historical ? (
            <DayDetails
              key={day}
              token={token}
              summary={summary}
              profile={profile}
              day={day}
              showFilter={false}
            />
          ) : period !== "today" ? (
            <div className="ew-activity-days">
              <table aria-label="Activity by day">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Counted time</th>
                    <th>Paid breaks (included)</th>
                    <th>Idle</th>
                    <th>Manual approved</th>
                    <th>Screenshots</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((item) => (
                    <tr key={item.date}>
                      <th scope="row">{item.date}</th>
                      <td>{fmtSeconds(item.counted)}</td>
                      <td>{fmtSeconds(item.paidBreak)}</td>
                      <td>{fmtSeconds(item.idle)}</td>
                      <td>{fmtSeconds(item.manual)}</td>
                      <td>{item.screenshots}</td>
                      <td>
                        <button
                          type="button"
                          aria-label={`View details for ${item.date}`}
                          onClick={() => selectDay(item.date)}
                        >
                          View day →
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
      <footer>
        {period === "today"
          ? "Hourly activity includes paid breaks. Approved manual time is included in the total above."
          : "Daily chart follows the selected reporting period. Counted time includes paid breaks and approved manual time."}{" "}
        Pending requests are excluded.
      </footer>
      <BreakdownDrawer
        open={dayBreakdownOpen}
        summary={dayScope}
        scopes={[dayScope]}
        onClose={() => setDayBreakdownOpen(false)}
        onSelectScope={() => {}}
      />
    </section>
  );
}
