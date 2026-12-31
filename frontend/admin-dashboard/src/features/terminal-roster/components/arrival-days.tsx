import { useState } from "react";
import { arrivals, elapsed, type Arrivals } from "../model/arrival";

const labels = [
  "Date",
  "Shift",
  "First punch",
  "Middle · possible break",
  "Last punch",
  "Count",
  "Arrival",
  "Raw late",
  "Past grace",
];
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function ArrivalDays({ row }: { row: Arrivals }) {
  const [late, onlyLate] = useState(false);
  const days = late ? row.days.filter((d) => d.status === "Late") : row.days;
  return (
    <div className="ar-details">
      <div className="ar-top">
        <strong>{row.name ? <bdi>{row.name}</bdi> : "Daily punches"}</strong>
        <span>
          {row.totals.days} days with punches · {row.totals.taps} punches
        </span>
        <span>
          {row.totals.late_days} late · {elapsed(row.totals.late)} past grace
        </span>
        <button type="button" aria-pressed={late} onClick={() => onlyLate(!late)}>
          Late days only
        </button>
      </div>
      <div className="ar-scroll" tabIndex={0} role="region" aria-label="Punches by date">
        <table>
          <thead>
            <tr>
              {labels.map((l) => (
                <th key={l} scope="col">
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const { first, last, middle } = arrivals(d.times);
              return (
                <tr key={d.date}>
                  <th scope="row">{dateFormat.format(new Date(d.date))}</th>
                  <td>
                    {d.shift ?? "—"}
                    {d.shift && <small> +{d.grace}m</small>}
                  </td>
                  <td>{first ? <strong className="ar-first">{first}</strong> : "—"}</td>
                  <td>
                    {middle.length ? (
                      <div className="ar-times">
                        {middle.map((stamp, i) => (
                          <span key={i}>{stamp}</span>
                        ))}
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>{last ?? (first ? <small>Single punch</small> : "—")}</td>
                  <td>{d.status === "No history" ? "—" : d.times.length}</td>
                  <td className={d.status === "Late" ? "ar-late" : ""}>{d.status}</td>
                  <td>{elapsed(d.raw)}</td>
                  <td className={d.late ? "ar-late" : ""}>{elapsed(d.late)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!days.length && <p role="status">No late arrivals in this period.</p>}
      </div>
    </div>
  );
}
