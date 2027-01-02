import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, RefreshCw, Fingerprint } from "lucide-react";
import { cairoDate } from "../model/punches";
import {
  elapsed,
  recentDays,
  type ReportOwner,
  type ReportFilter,
  type Arrivals,
} from "../model/arrival";
import { useArrivals } from "../use-arrivals";
import { ArrivalDays } from "./arrival-days";
import "./arrival.css";

function showDetails(node: HTMLDivElement | null) {
  if (node && node.getBoundingClientRect().top > window.innerHeight - 160)
    node.scrollIntoView({ block: "start" });
}

function Roster({ rows }: { rows: Arrivals[] }) {
  const tx = useAdminText();
  const [selected, choose] = useState<string>();
  const person = rows.find((r) => r.id === selected);
  return (
    <>
      <div
        className="ar-scroll"
        tabIndex={0}
        role="region"
        aria-label={tx("Employee fingerprint totals")}
      >
        <table>
          <thead>
            <tr>
              {[
                "Employee",
                "Terminal ID",
                "Days punched",
                "Punches",
                "On time",
                "Grace",
                "Late days",
                "Raw late",
                "Past grace",
                "No punch",
                "Profile",
              ].map((l) => (
                <th scope="col" key={l}>
                  {tx.label(l)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const t = r.totals;
              return (
                <tr key={r.id} data-open={selected === r.id}>
                  <th scope="row">
                    <button
                      type="button"
                      aria-expanded={selected === r.id}
                      onClick={() => choose(selected === r.id ? undefined : r.id)}
                    >
                      <ChevronDown size={14} />
                      <bdi>{r.name}</bdi>
                    </button>
                  </th>
                  <td>{r.number ?? tx("No link")}</td>
                  <td>{t.days}</td>
                  <td>{t.taps}</td>
                  <td>{t.on_time}</td>
                  <td>{t.grace}</td>
                  <td className={t.late_days ? "ar-late" : ""}>{t.late_days}</td>
                  <td>{elapsed(t.raw)}</td>
                  <td>{elapsed(t.late)}</td>
                  <td>{t.missing}</td>
                  <td>
                    {r.id && (
                      <Link
                        to="/employees/$employeeId"
                        params={{ employeeId: r.id }}
                        search={{ tab: "fingerprints" }}
                        className="underline"
                      >
                        {tx("Profile")}
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {person && (
        <div key={selected} ref={showDetails}>
          <ArrivalDays row={person} />
        </div>
      )}
    </>
  );
}

export function ArrivalReport(owner: ReportOwner) {
  const tx = useAdminText();
  const today = cairoDate();
  const [filter, apply] = useState(() => recentDays(today));
  const [draft, edit] = useState(filter);
  const { data, isFetching, isError, refetch, error } = useArrivals(owner, filter);
  const team = owner.employeeId === undefined && owner.token === undefined;
  const valid =
    !!draft.start &&
    !!draft.end &&
    draft.start <= draft.end &&
    draft.end <= today &&
    Date.parse(draft.end) - Date.parse(draft.start) <= 61 * 86400000;
  const changed =
    filter.start !== draft.start || filter.end !== draft.end || filter.search !== draft.search;
  function change(next: ReportFilter) {
    apply(next);
    edit(next);
  }
  return (
    <section
      className={"ar-panel " + (owner.token ? "ar-portal" : "")}
      aria-label={tx("Fingerprint dashboard")}
      aria-busy={isFetching}
    >
      <div className="ar-top">
        <Fingerprint size={22} />
        <h2>{tx("Fingerprint dashboard")}</h2>
        <span>
          {filter.start} – {filter.end} {tx("· Cairo time")}
        </span>
        <button
          type="button"
          aria-label={tx("Refresh fingerprint report")}
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) change({ ...draft, page: 1, search: draft.search.trim() });
        }}
      >
        {team && (
          <label>
            {tx("Employee or terminal ID")}
            <input
              type="search"
              maxLength={80}
              placeholder={tx("Name, code or ID")}
              value={draft.search}
              onChange={(e) => edit({ ...draft, search: e.target.value })}
            />
          </label>
        )}
        <label>
          {tx("From")}
          <input
            type="date"
            min="1901-01-01"
            required
            max={today}
            value={draft.start}
            onChange={(e) => edit({ ...draft, start: e.target.value })}
          />
        </label>
        <label>
          {tx("Through")}
          <input
            type="date"
            min="1901-01-01"
            required
            max={today}
            value={draft.end}
            onChange={(e) => edit({ ...draft, end: e.target.value })}
          />
        </label>
        <button className="ar-go" type="submit" disabled={!changed || !valid}>
          {tx("Apply dates")}
        </button>
        <button type="button" onClick={() => change(recentDays(today))}>
          {tx("Last 30 days")}
        </button>
      </form>
      {!valid ? (
        <p role="alert">{tx("Select 1 to 62 days through today.")}</p>
      ) : (
        changed && <p role="status">{tx("Apply dates to update the report.")}</p>
      )}
      <p>
        {tx(
          "First punch sets lateness against the shift start and grace period. The last punch does not confirm checkout. Middle punches may indicate breaks.",
        )}
      </p>
      {filter.start < "2026-12-30" && (
        <p>
          {tx("Fingerprint history begins 30 Dec 2026. Earlier dates are excluded from totals.")}
        </p>
      )}
      {isError ? (
        <p role="alert">
          {error.message || tx("Report unavailable.")}{" "}
          <button type="button" onClick={() => void refetch()}>
            {tx("Try again")}
          </button>
        </p>
      ) : !data ? (
        <p role="status">{tx("Loading fingerprints…")}</p>
      ) : !data.rows.length ? (
        <p role="status">{tx("No employees found.")}</p>
      ) : team ? (
        <>
          <p>
            {tx("Select a name to see each day below. Missing punches do not confirm absence.")}
          </p>
          <Roster key={JSON.stringify(filter)} rows={data.rows} />
        </>
      ) : (
        <ArrivalDays key={JSON.stringify(filter)} row={data.rows[0]} />
      )}
      {team && (filter.page > 1 || data?.more) && (
        <div className="ar-top">
          <button
            type="button"
            disabled={changed || filter.page === 1 || isFetching}
            onClick={() => change({ ...filter, page: filter.page - 1 })}
          >
            {tx("Previous")}
          </button>
          <span>
            {tx("Page")} {filter.page}
          </span>
          <button
            type="button"
            disabled={changed || !data?.more || isFetching}
            onClick={() => change({ ...filter, page: filter.page + 1 })}
          >
            {tx("Next")}
          </button>
        </div>
      )}
    </section>
  );
}
