import { useAdminText } from "@/i18n/admin-text";
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronRight, Info } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { exact, gapText } from "../model/clock-display";
import { AttendanceDays, ArrivalStatus } from "./AttendanceDays";
import { matchFocus, overview, type Choice, type Focus, type Overview } from "../model/overview";
import { dateLabel, duration, labels, type Detail, type Row } from "../model/ledger";

type Entry = { row: Row; totals: Overview };
type SortKey =
  | "name"
  | "arrival"
  | "tracker"
  | "punched"
  | "check"
  | "worked"
  | "late"
  | "taps"
  | "raw"
  | "first"
  | "start"
  | "trackerLate";
function sortValue({ row, totals }: Entry, key: SortKey) {
  switch (key) {
    case "name":
      return row.name.toLowerCase();
    case "first":
      return row.days[0].arrival?.times[0] ?? "";
    case "start":
      return row.days[0].first ?? "";
    case "worked":
      return row.totals.worked;
    default:
      return totals[key];
  }
}
function matches({ row, totals }: Entry, key: Choice) {
  if (key === "all") return true;
  if (key === "present" || key === "absent") return !!row.totals[key];
  if (key === "leave") return !!(row.totals.paid_leave + row.totals.unpaid_leave);
  return totals[key] > 0;
}
function Late({
  entry,
  source,
  open,
  today,
  single,
}: {
  entry: Entry;
  source: "tracker" | "arrival";
  open: () => void;
  today: string;
  single: boolean;
}) {
  const tx = useAdminText();
  const { row, totals } = entry;
  const terminal = source === "arrival";
  const title = terminal ? tx("Fingerprint late") : tx("Tracker late");
  const value = totals[source];
  const days = row.days.filter((d) => matchFocus(d, source, today));
  if (!value) {
    if (single)
      return terminal ? (
        <ArrivalStatus day={row.days[0]} />
      ) : (
        <span>{tx.label(labels[row.days[0].status][1])}</span>
      );
    if (terminal && !totals.measured)
      return (
        <span className="ao-muted">
          {row.days.some((d) => d.arrival?.status === "No link") ? tx("No link") : "—"}
        </span>
      );
    return <span>0</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className="ao-late"
          type="button"
          aria-label={row.name + " · " + title + " · " + value + " days"}
          onClick={open}
        >
          {single ? tx("Late") : value}
          <Info size={15} />
          <span>{exact(terminal ? totals.late : totals.trackerLate)}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-h-[45vh] overflow-y-auto border bg-popover p-3 text-popover-foreground shadow-md">
        <strong>
          {tx.label(title)} · {row.name}
        </strong>
        {days.map((d) => (
          <div key={d.date} className="mt-1 flex gap-3 tabular-nums">
            <span>{dateLabel(d.date)}</span>
            <b>{terminal ? d.arrival?.times[0] : d.first?.slice(11, 19)}</b>
            <span>
              +{exact(terminal ? d.arrival?.late : d.late)} {tx("past grace")}
            </span>
          </div>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

type Props = {
  rows: Row[];
  today: string;
  single: boolean;
  terminal: boolean;
  open: (value: Detail) => void;
  complete: boolean;
  choice: Choice;
  pick: (value: Choice) => void;
};
export function OverviewTable({
  rows,
  today,
  single,
  terminal,
  open,
  complete,
  choice,
  pick,
}: Props) {
  const tx = useAdminText();
  const [detail, show] = useState<{ id: string; focus: Focus }>();
  const [sort, order] = useState<{ key: SortKey; dir: number }>({ key: "name", dir: 1 });
  const entries = useMemo(
    () => rows.map((row) => ({ row, totals: overview(row.days, today) })),
    [rows, today],
  );
  const visible = entries
    .filter((entry) => matches(entry, choice))
    .sort((a, b) => {
      const x = sortValue(a, sort.key),
        y = sortValue(b, sort.key);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.row.name.localeCompare(b.row.name);
    });
  const selected = rows.find((r) => r.id === detail?.id);
  const sum = (key: "punched" | "arrival" | "tracker" | "check" | "taps") =>
    entries.reduce((total, e) => total + e.totals[key], 0);
  const count = (key: "present" | "absent" | "paid_leave" | "unpaid_leave") =>
    entries.reduce((total, e) => total + e.row.totals[key], 0);
  const stats: [Choice, string, number][] = [
    ["all", "Employees", rows.length],
    ["punched", single ? "Punched" : "Days punched", sum("punched")],
    ["arrival", single ? "Late arrivals" : "Fingerprint late days", sum("arrival")],
  ];
  if (!terminal)
    stats.push(
      ["tracker", single ? "Tracker late" : "Tracker late days", sum("tracker")],
      ["present", "Tracker present", count("present")],
      ["absent", "Tracker absent", count("absent")],
      ["leave", "Leave", count("paid_leave") + count("unpaid_leave")],
      ["check", "Check differences", sum("check")],
    );
  function head(key: SortKey, label: string) {
    return (
      <th
        scope="col"
        aria-sort={sort.key !== key ? "none" : sort.dir > 0 ? "ascending" : "descending"}
      >
        <button
          type="button"
          onClick={() =>
            order({
              key,
              dir:
                sort.key === key
                  ? -sort.dir
                  : key === "name" || key === "first" || key === "start"
                    ? 1
                    : -1,
            })
          }
        >
          {tx.label(label)}
          {sort.key === key && (sort.dir > 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
        </button>
      </th>
    );
  }
  return (
    <>
      {complete && (
        <section className="ao-stats" aria-label={tx("Attendance totals")}>
          {stats.map(([id, label, value]) => (
            <button
              type="button"
              key={id}
              aria-pressed={choice === id}
              onClick={() => pick(choice === id ? "all" : id)}
            >
              <span>{tx.label(label)}</span>
              <strong>{value}</strong>
            </button>
          ))}
        </section>
      )}
      <p className="ao-caption">
        {visible.length} {tx("of")} {rows.length}{" "}
        {tx("employees · Select a name for all days or a late figure for exact times after grace.")}{" "}
        {terminal
          ? tx("All punches use Cairo time.")
          : tx("Fingerprint is the arrival reference. Tracker attendance is separate.")}
      </p>
      {!visible.length ? (
        <p className="km-message">
          {tx("No matching employees.")}{" "}
          <button type="button" className="underline" onClick={() => pick("all")}>
            {tx("Show all")}
          </button>
        </p>
      ) : (
        <div
          className="km-scroll ao-grid"
          tabIndex={0}
          role="region"
          aria-label={tx("Attendance overview")}
        >
          <table>
            <thead>
              <tr>
                {head("name", "Employee")}
                {single ? head("first", "First punch") : head("punched", "Days punched")}
                {head("arrival", single ? "Arrival" : "Fingerprint late days")}
                {terminal ? (
                  <>
                    {head("taps", "Punches")}
                    {single ? (
                      <>
                        <th>{tx("Middle punches")}</th>
                        <th>{tx("Last punch")}</th>
                      </>
                    ) : (
                      <>
                        <th>{tx("On time")}</th>
                        <th>{tx("Grace")}</th>
                      </>
                    )}
                    {head("raw", "Raw late")}
                  </>
                ) : (
                  <>
                    {single && head("start", "Tracker start")}
                    {head("tracker", single ? "Tracker" : "Tracker late days")}
                    {single ? (
                      <th>{tx("Start gap")}</th>
                    ) : (
                      <>
                        <th>{tx("Due")}</th>
                        <th>{tx("Present")}</th>
                        <th>{tx("Absent")}</th>
                        <th>{tx("Leave")}</th>
                      </>
                    )}
                    {head("worked", "Worked")}
                    {head("check", "Check")}
                  </>
                )}
                <th>{tx("Profile")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((entry) => {
                const { row, totals } = entry;
                const day = row.days[0],
                  times = day.arrival?.times ?? [];
                const inspect = (focus: Focus) => show({ id: row.id, focus });
                return (
                  <tr key={row.id}>
                    <th scope="row">
                      <button className="km-person" onClick={() => inspect("all")}>
                        <span>
                          <b>{row.name}</b>
                          <small>{row.teams.join(", ") || row.job}</small>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    </th>
                    <td>
                      <button onClick={() => inspect(single ? "all" : "punched")}>
                        <b>{single ? (times[0] ?? "—") : totals.punched}</b>
                      </button>
                    </td>
                    <td>
                      <Late
                        {...{ entry, today, single }}
                        source="arrival"
                        open={() => inspect("arrival")}
                      />
                    </td>
                    {terminal ? (
                      <>
                        <td>{totals.taps}</td>
                        {single ? (
                          <>
                            <td>{times.slice(1, -1).join(" · ") || "—"}</td>
                            <td>{times.length > 1 ? times.at(-1) : "—"}</td>
                          </>
                        ) : (
                          <>
                            <td>{totals.onTime}</td>
                            <td>{totals.grace}</td>
                          </>
                        )}
                        <td>{totals.measured ? exact(totals.raw) : "—"}</td>
                      </>
                    ) : (
                      <>
                        {single && <td>{day.first?.slice(11, 19) ?? "—"}</td>}
                        <td>
                          <Late
                            {...{ entry, today, single }}
                            source="tracker"
                            open={() => inspect("tracker")}
                          />
                        </td>
                        {single ? (
                          <td>{gapText(day)}</td>
                        ) : (
                          <>
                            <td>{row.totals.scheduled}</td>
                            <td>{row.totals.present}</td>
                            <td>{row.totals.absent}</td>
                            <td>{row.totals.paid_leave + row.totals.unpaid_leave}</td>
                          </>
                        )}
                        <td>
                          <button onClick={() => open({ id: row.id, metric: "worked" })}>
                            {duration(row.totals.worked)}
                          </button>
                        </td>
                        <td>
                          {totals.check ? (
                            <button className="ao-flag" onClick={() => inspect("check")}>
                              {totals.check} <Info size={14} />
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </>
                    )}
                    <td>
                      <Link
                        className="ao-profile"
                        to="/employees/$employeeId"
                        params={{ employeeId: row.id }}
                        search={{ tab: "fingerprints" }}
                        aria-label={"Open profile for " + row.name}
                      >
                        {tx("Open")} <ArrowUpRight size={15} />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {selected && detail && (
        <Sheet
          open
          onOpenChange={(value) => {
            if (!value) show(undefined);
          }}
        >
          <SheetContent className="ao-sheet w-full overflow-y-auto sm:max-w-[94vw] xl:max-w-[1190px]">
            <SheetTitle className="pr-8">{selected.name}</SheetTitle>
            <SheetDescription>
              {selected.days[0].date} – {selected.days.at(-1)?.date}{" "}
              {tx("· Fingerprints in Cairo time")}
              {terminal ? "" : " " + tx("· Tracker in employee time")}
            </SheetDescription>
            <div className="ao-links">
              <Link
                to="/employees/$employeeId"
                params={{ employeeId: selected.id }}
                search={{ tab: "fingerprints" }}
              >
                {tx("Open profile")} <ArrowUpRight size={16} />
              </Link>
              {!terminal && (
                <button
                  type="button"
                  onClick={() => {
                    show(undefined);
                    open({ id: selected.id });
                  }}
                >
                  {tx("Full tracker sheet")}
                </button>
              )}
            </div>
            <AttendanceDays
              days={selected.days}
              today={today}
              initial={detail.focus}
              fingerprints={terminal}
              onDay={
                terminal
                  ? undefined
                  : (date) => {
                      show(undefined);
                      open({ id: selected.id, date });
                    }
              }
            />
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}
