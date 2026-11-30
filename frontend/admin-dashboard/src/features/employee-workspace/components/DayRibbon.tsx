import { useEffect, useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Clock3, Radio, ScanLine } from "lucide-react";
import { employeeDay, type PortalSummary, type PortalWorkProfile } from "@/api/employee-portal";
import { retryTransientRequest } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { fmtSeconds } from "@/components/employee-workspace/format";
import { buildDayRibbon, ribbonLabels, ribbonStateAt, ribbonTime } from "../model/day-ribbon";
import "./day-ribbon.css";

function useServerClock(serverNow?: string) {
  const [now, setNow] = useState(() => Date.parse(serverNow || "") || Date.now());
  useEffect(() => {
    const at = Date.parse(serverNow || "") || Date.now(),
      anchor = performance.now();
    const update = () => {
      if (!document.hidden) setNow(at + performance.now() - anchor);
    };
    update();
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [serverNow]);
  return now;
}

export default function DayRibbon({
  token,
  summary,
  profile,
}: {
  token: string;
  summary: PortalSummary;
  profile?: PortalWorkProfile;
}) {
  const [selectedDay, setSelectedDay] = useState("");
  const today = summary.todayTimeline.date,
    day = selectedDay || today;
  const id = useId();
  const details = useQuery({
    queryKey: ["employee-portal", jwtSubjectScopeKey(token), "day", day],
    queryFn: ({ signal }) => employeeDay(token, day, signal),
    enabled: day !== today,
    staleTime: 60_000,
    retry: retryTransientRequest,
  });
  const current =
    day === today
      ? {
          timeline: summary.todayTimeline,
          attendance: summary.daily_attendance,
          summary: summary.today,
        }
      : details.data;
  const moveDay = (offset: number) => {
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + offset);
    setSelectedDay(next.toISOString().slice(0, 10));
  };
  return (
    <section className="k-card ew-day-ribbon" aria-label="24-hour activity timeline">
      <header className="ew-ribbon-heading">
        <div className="ew-ribbon-heading-copy">
          <span className="ew-ribbon-icon">
            <ScanLine size={19} />
          </span>
          <div>
            <h2>Your day, hour by hour</h2>
            <p>Full-day view · Shift, recorded activity and extra time</p>
          </div>
        </div>
        <div className="ew-ribbon-date">
          <button type="button" aria-label="Previous timeline day" onClick={() => moveDay(-1)}>
            <ChevronLeft size={16} />
          </button>
          <label htmlFor={id} className="sr-only">
            Activity timeline day
          </label>
          <input
            id={id}
            type="date"
            value={day}
            max={today}
            onChange={(event) => {
              if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value) && event.target.value <= today)
                setSelectedDay(event.target.value);
            }}
          />
          <button
            type="button"
            aria-label="Next timeline day"
            disabled={day >= today}
            onClick={() => moveDay(1)}
          >
            <ChevronRight size={16} />
          </button>
          <button type="button" onClick={() => setSelectedDay("")}>
            Today
          </button>
        </div>
      </header>
      {current ? (
        <RibbonView key={day} current={current} serverNow={summary.server_now} profile={profile} />
      ) : details.isError ? (
        <p role="alert">
          Could not load this day.{" "}
          <button type="button" onClick={() => void details.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <p role="status">Loading this day…</p>
      )}
    </section>
  );
}

function RibbonView({
  current,
  profile,
  serverNow,
}: {
  current: {
    timeline: PortalSummary["todayTimeline"];
    attendance: PortalSummary["daily_attendance"];
    summary: PortalSummary["today"];
  };
  profile?: PortalWorkProfile;
  serverNow?: string;
}) {
  const { timeline, attendance } = current;
  const now = useServerClock(serverNow);
  const [selection, setSelection] = useState<number | null>(null);
  const model = useMemo(
    () =>
      buildDayRibbon(timeline, {
        shiftStart: attendance.scheduled_start_at,
        shiftEnd: attendance.scheduled_end_at,
        observedAt: serverNow,
      }),
    [timeline, attendance.scheduled_start_at, attendance.scheduled_end_at, serverNow],
  );
  if (!model) return <p role="status">Full-day timing is not available for this record yet.</p>;
  const at = selection ?? Math.min(model.end - 1000, Math.max(model.start, now));
  const nowVisible = now >= model.start && now < model.end;
  const paidBreak = current.summary.paid_rest_seconds ?? current.summary.paid_break_seconds ?? 0;
  const breakAllowance = profile?.break_rules
    ?.filter((rule) => rule.paid)
    .reduce((sum, rule) => sum + rule.minutes, 0);
  const describe = (segment: (typeof model.segments)[number]) =>
    `${ribbonLabels[segment.kind]} · ${ribbonTime(segment.start, timeline.timezone, true)}–${ribbonTime(segment.end, timeline.timezone, true)} · ${fmtSeconds(segment.seconds)}${segment.task ? ` · ${segment.task}` : ""}`;
  return (
    <>
      <div className="ew-ribbon-meta">
        <span className={timeline.isRunning ? "ew-ribbon-live" : ""}>
          <Radio size={13} />
          {timeline.isRunning ? "Live session" : "Recorded day"}
        </span>
        <span>
          <Clock3 size={13} />
          {timeline.timezone}
        </span>
        <span>
          {model.span === 86_400_000
            ? "00:00–24:00"
            : `${model.span / 3_600_000} hours · daylight-saving change`}
        </span>
        {(timeline.evidenceIssueCount ?? 0) > 0 && <span>Time data needs review</span>}
        <span className="ew-ribbon-selection" aria-live={selection === null ? "off" : "polite"}>
          <strong>{ribbonTime(at, timeline.timezone, true)}</strong>{" "}
          {ribbonStateAt(model.segments, at, model.through)}
        </span>
      </div>
      <div
        className="ew-ribbon-scroll"
        tabIndex={0}
        aria-label="Full day timeline; scroll horizontally on smaller screens"
      >
        <div className="ew-ribbon-plot" dir="ltr">
          <div className="ew-ribbon-ticks" aria-hidden="true">
            {model.ticks.map((tick, index) => (
              <span
                key={tick.at}
                style={{ left: `${tick.left}%` }}
                className={index === model.ticks.length - 1 ? "is-last" : ""}
              >
                {tick.label}
              </span>
            ))}
          </div>
          <div className="ew-ribbon-shift" aria-label="Scheduled shift">
            {model.shift ? (
              <span
                style={{ left: `${model.shift.left}%`, width: `${model.shift.width}%` }}
                title={`Scheduled shift ${ribbonTime(model.shift.start, timeline.timezone)}–${ribbonTime(model.shift.end, timeline.timezone)}`}
              >
                SHIFT{" "}
                <b>
                  {ribbonTime(model.shift.start, timeline.timezone)}–
                  {ribbonTime(model.shift.end, timeline.timezone)}
                </b>
              </span>
            ) : (
              <em>No scheduled shift</em>
            )}
          </div>
          <div className="ew-ribbon-track" aria-label="Recorded activity intervals">
            <div
              className="ew-ribbon-future"
              style={{ left: `${model.percent(model.through)}%` }}
              aria-hidden="true"
            />
            {model.segments.map((segment) => (
              <button
                key={segment.key}
                type="button"
                className={`ew-ribbon-segment is-${segment.kind}`}
                style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
                title={describe(segment)}
                aria-label={describe(segment)}
                onClick={() => setSelection(segment.start)}
                onFocus={() => setSelection(segment.start)}
              />
            ))}
          </div>
          <div className="ew-ribbon-overtime" aria-label="Recorded overtime intervals">
            {model.segments
              .filter((segment) => segment.kind === "overtime")
              .map((segment) => (
                <span
                  key={segment.key}
                  style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
                  title={describe(segment)}
                />
              ))}
          </div>
          {nowVisible && (
            <div
              className="ew-ribbon-now"
              style={{ left: `${model.percent(now)}%` }}
              aria-label={`Current time ${ribbonTime(now, timeline.timezone)}`}
            >
              <span>NOW</span>
            </div>
          )}
          {selection !== null && (
            <div
              className="ew-ribbon-cursor"
              style={{ left: `${model.percent(at)}%` }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      <label className="sr-only" htmlFor={`inspect-${timeline.date}`}>
        Inspect time of day
      </label>
      <input
        id={`inspect-${timeline.date}`}
        className="ew-ribbon-scrubber"
        type="range"
        min={0}
        max={model.span / 1000 - 1}
        step={1}
        value={Math.round((at - model.start) / 1000)}
        onChange={(event) => setSelection(model.start + Number(event.target.value) * 1000)}
        aria-valuetext={`${ribbonTime(at, timeline.timezone, true)} · ${ribbonStateAt(model.segments, at, model.through)}`}
      />
      <div className="ew-ribbon-footer">
        <div className="ew-ribbon-legend" aria-label="Activity colors">
          {(["worked", "overtime", "idle", "paid_break", "locked", "untracked"] as const).map(
            (kind) => (
              <span key={kind}>
                <i className={`is-${kind}`} />
                {ribbonLabels[kind]}
              </span>
            ),
          )}
          <span>
            <i className="is-empty" />
            No recorded activity
          </span>
        </div>
        <div className="ew-ribbon-totals">
          <span>
            Worked <b>{fmtSeconds(timeline.workedSeconds)}</b>
          </span>
          <span>
            Paid breaks <b>{fmtSeconds(paidBreak)}</b>
          </span>
          <span>
            Recorded extra <b>{fmtSeconds(attendance.recorded_overtime_seconds || 0)}</b>
          </span>
        </div>
      </div>
      <p className="ew-ribbon-policy">
        {profile
          ? `Paid break allowance ${breakAllowance || 0}m · Late grace ${profile.late_grace_minutes || 0}m. `
          : "Loading your break policy… "}
        Blank periods have no recorded activity; they are not automatically idle.{" "}
        {selection !== null && (
          <button type="button" onClick={() => setSelection(null)}>
            Follow current time
          </button>
        )}
      </p>
    </>
  );
}
