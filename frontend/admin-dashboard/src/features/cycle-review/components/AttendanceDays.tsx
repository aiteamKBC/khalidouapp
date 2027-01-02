import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { CalendarDays, Clock3, Fingerprint, Layers, Monitor, ListFilter } from "lucide-react";
import { dayText } from "../model/personal";
import { labels, duration } from "../model/ledger";
import {
  checks,
  matchFocus,
  overview,
  reasons,
  type Mode,
  type Observation,
  type Focus,
} from "../model/overview";
import { exact, gapText } from "../model/clock-display";
import "./overview.css";

export function SourcePicker({
  value,
  select,
  personal = false,
}: {
  value: Mode;
  select: (mode: Mode) => void;
  personal?: boolean;
}) {
  const tx = useAdminText();
  return (
    <div className="ao-switch" role="group" aria-label={tx("Attendance source")}>
      {(
        [
          ["overview", personal ? "Compare" : "Overview", Layers],
          ["fingerprints", personal ? "Punch log" : "Fingerprints", Fingerprint],
          ["tracker", "Khaliduo Tracker", Monitor],
        ] as const
      ).map(([id, label, Icon]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => select(id)}>
          <Icon size={18} aria-hidden />
          {tx.label(label)}
        </button>
      ))}
    </div>
  );
}

export function ArrivalStatus({ day }: { day: Observation }) {
  const tx = useAdminText();
  const a = day.arrival;
  const state = a?.status ?? (day.status === "future" ? "Upcoming" : "Unavailable");
  return (
    <span className="ao-state" data-state={state}>
      {tx.label(state)}
      {a?.late ? " +" + exact(a.late) : ""}
    </span>
  );
}

export function TodayComparison({ day }: { day: Observation }) {
  const tx = useAdminText();
  const a = day.arrival;
  return (
    <section aria-label={tx("Today")} className="ao-today">
      <div>
        <span>
          <Fingerprint size={18} />
          {tx("First punch today")}
        </span>
        <strong>{a?.times[0] ?? "—"}</strong>
        <ArrivalStatus day={day} />
      </div>
      <div>
        <span>
          <Monitor size={18} />
          {tx("Tracker start")}
        </span>
        <strong>{day.first?.slice(11, 19) ?? "—"}</strong>
        <span>
          {tx.label(labels[day.status][1])}
          {day.status === "late" ? " +" + exact(day.late) : ""}
        </span>
      </div>
      <div>
        <span>
          <Clock3 size={18} />
          {tx("Start gap")}
        </span>
        <strong>{gapText(day)}</strong>
        <span>{tx("Tracker minus punch")}</span>
      </div>
      <div>
        <span>
          <CalendarDays size={18} />
          {tx("Worked")}
        </span>
        <strong>{duration(day.worked)}</strong>
        <span>{tx("Tracker hours")}</span>
      </div>
    </section>
  );
}

const titles = {
  all: "All days",
  punched: "Days punched",
  arrival: "Fingerprint late",
  tracker: "Tracker late",
  check: "Check differences",
};
type Props = {
  days: Observation[];
  today: string;
  initial?: Focus;
  fingerprints?: boolean;
  onDay?: (date: string) => void;
  personal?: boolean;
};

export function AttendanceDays({
  days,
  today,
  initial = "all",
  fingerprints,
  onDay,
  personal,
}: Props) {
  const tx = useAdminText();
  const [filter, set] = useState<Focus>(initial);
  const totals = overview(days, today);
  const filtered = days
    .filter((d) => matchFocus(d, filter, today))
    .sort(
      (a, b) =>
        Number(a.date > today) - Number(b.date > today) ||
        (a.date > today ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)),
    );
  const options: Focus[] = fingerprints
    ? ["all", "punched", "arrival"]
    : ["all", "punched", "arrival", "tracker", "check"];
  return (
    <div className="ao-detail">
      <div role="group" aria-label={tx("Filter attendance days")} className="ao-options">
        {options.map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === filter}
            onClick={() => set(key === filter ? "all" : key)}
          >
            <span>{tx.label(titles[key])}</span>
            <strong>
              {key === "all"
                ? days.length
                : key === "arrival" && !totals.measured
                  ? "—"
                  : totals[key]}
            </strong>
            {key === "arrival" && totals.measured > 0 && <span>{exact(totals.late)}</span>}
            {key === "tracker" && <span>{exact(totals.trackerLate)}</span>}
          </button>
        ))}
      </div>
      <p className="ao-caption" role="status">
        <ListFilter size={16} aria-hidden />
        {tx.label(titles[filter])} · {filtered.length} {tx("of")} {days.length}{" "}
        {tx("days · Late time is after grace (h:mm:ss).")}
      </p>
      {filtered.length === 0 ? (
        <p className="ao-empty">
          {tx("No dates match.")}{" "}
          <button type="button" onClick={() => set("all")}>
            {tx("Show all days")}
          </button>
        </p>
      ) : (
        <ol className="ao-days">
          {filtered.map((day) => {
            const a = day.arrival;
            const times = a?.times ?? [];
            const flags = checks(day, today);
            return (
              <li key={day.date} className="ao-day" data-fp={!!fingerprints}>
                <div>
                  <strong>{dayText.format(new Date(day.date))}</strong>
                  <span>
                    {a?.shift
                      ? "Shift " + a.shift + " · " + a.grace + " min grace"
                      : day.start && !fingerprints
                        ? "Tracker shift " + day.start.slice(11, 16)
                        : tx("No fixed start")}
                  </span>
                  {onDay &&
                    day.status !== "future" &&
                    day.status !== "outside" &&
                    (!personal || times.length > 0) && (
                      <button type="button" onClick={() => onDay(day.date)}>
                        {personal ? tx("See punches") : tx("Tracker details")}
                      </button>
                    )}
                </div>
                <div>
                  <span>{tx("First punch · Cairo")}</span>
                  <b>{times[0] ?? "—"}</b>
                  <ArrivalStatus day={day} />
                  {!!a?.raw && (
                    <span>
                      {tx("Raw late")} {exact(a.raw)}
                    </span>
                  )}
                </div>
                <div>
                  <span>
                    {tx("Middle punches ·")} {times.length} {tx("total")}
                  </span>
                  <b>{times.slice(1, -1).join(" · ") || "—"}</b>
                  <span>
                    {tx("Last punch")} <b>{times.length > 1 ? times.at(-1) : "—"}</b>
                  </span>
                </div>
                {!fingerprints && (
                  <>
                    <div>
                      <span>
                        {tx("Tracker start")}
                        {day.zone && day.zone !== "Africa/Cairo" ? " · " + day.zone : ""}
                      </span>
                      <b>{day.first?.slice(11, 19) ?? "—"}</b>
                      <span className="ao-state" data-state={labels[day.status][1]}>
                        {tx.label(labels[day.status][1])}
                        {day.status === "late" ? " +" + exact(day.late) : ""}
                      </span>
                      {!!day.raw && (
                        <span>
                          {tx("Raw late")} {exact(day.raw)}
                        </span>
                      )}
                    </div>
                    <div>
                      <span>{tx("Worked · h:mm")}</span>
                      <b>{duration(day.worked)}</b>
                      <span>
                        {tx("Gap")} {gapText(day)}
                      </span>
                      {flags.map((key) => (
                        <span key={key} className="ao-flag">
                          {reasons[key]}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <p className="ao-caption">
        {tx("Middle punches may mark breaks. The last punch does not confirm checkout.")}{" "}
        {fingerprints
          ? ""
          : tx(
              "The gap compares the tracker start to the first punch on the same Cairo day. It does not affect pay.",
            )}
      </p>
    </div>
  );
}
