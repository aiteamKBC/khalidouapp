import { useAdminText } from "@/i18n/admin-text";
import { useEffect, useRef } from "react";
import { ArrowDown, ArrowUp, Info, Flag, ChevronRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ColumnHelp } from "./ColumnHelp";
import { columnNotes, calendarNote } from "../model/column-help";
import {
  labels,
  clock,
  dateLabel,
  formatMetric,
  columns,
  duration,
  type Row,
  type Detail,
  type Metric,
} from "../model/ledger";

function LateDays({ row, open }: { row: Row; open: () => void }) {
  const tx = useAdminText();
  const days = row.days.filter((d) => d.status === "late");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className="km-late"
          onClick={open}
          aria-label={row.name + " · " + days.length + " late days"}
        >
          {days.length}
          <Info size={13} />
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        className="max-h-[48vh] overflow-y-auto bg-popover p-3 text-popover-foreground border shadow-md"
      >
        <strong>
          {tx("Late arrivals ·")} {row.name}
        </strong>
        <div className="grid grid-cols-[auto_auto_auto] gap-x-4 gap-y-1 mt-2 tabular-nums">
          {days.map((d) => (
            <div className="contents" key={d.date}>
              <span>{dateLabel(d.date)}</span>
              <span>{clock(d.first)}</span>
              <span>
                +{duration(d.late)} {tx("past grace")}
              </span>
            </div>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
export function LedgerTable({
  rows,
  hidden,
  calendar,
  sort,
  sortBy,
  open,
}: {
  rows: Row[];
  hidden: Set<Metric>;
  calendar: boolean;
  sort: { key: "name" | Metric; dir: number };
  sortBy: (k: Metric | "name") => void;
  open: (v: Detail) => void;
}) {
  const tx = useAdminText();
  const area = useRef<HTMLDivElement>(null);
  const firstDay = useRef<HTMLTableCellElement>(null);
  useEffect(() => {
    const node = area.current;
    if (node)
      node.scrollLeft =
        calendar && firstDay.current
          ? firstDay.current.offsetLeft - (node.querySelector("th")?.offsetWidth ?? 0)
          : 0;
  }, [calendar]);
  const visible = columns.filter(([key]) => !hidden.has(key));
  const header = (key: Metric | "name", name: string) => (
    <th
      key={key}
      scope="col"
      aria-sort={sort.key !== key ? "none" : sort.dir > 0 ? "ascending" : "descending"}
    >
      <ColumnHelp note={columnNotes[key]}>
        <button onClick={() => sortBy(key)}>
          {tx.label(name)}
          {sort.key === key && (sort.dir > 0 ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
        </button>
      </ColumnHelp>
    </th>
  );
  return (
    <>
      {calendar && (
        <div className="km-legend">
          {Object.entries(labels)
            .filter(([key]) => key !== "outside")
            .map(([key, [mark, title]]) => (
              <span key={key}>
                <i data-status={key}>{mark}</i>
                {tx.label(title)}
              </span>
            ))}
        </div>
      )}
      <div
        ref={area}
        className="km-scroll"
        role="region"
        aria-label={tx("Attendance summary and calendar")}
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              {header("name", "Employee")}
              {visible.map(([k, name]) => header(k, name))}
              <ColumnHelp note={columnNotes.review}>
                <th scope="col" tabIndex={0}>
                  {tx("Review")}
                </th>
              </ColumnHelp>
              {calendar &&
                rows[0].days.map((d, i) => (
                  <ColumnHelp key={d.date} note={calendarNote(d.date)}>
                    <th
                      tabIndex={0}
                      ref={i === 0 ? firstDay : undefined}
                      className="km-date"
                      scope="col"
                    >
                      {new Intl.DateTimeFormat(tx.rtl ? "ar-EG-u-nu-latn" : "en", {
                        weekday: "short",
                        timeZone: "UTC",
                      }).format(new Date(d.date))}
                      <b>{dateLabel(d.date)}</b>
                    </th>
                  </ColumnHelp>
                ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = row.id;
              return (
                <tr key={id}>
                  <th scope="row">
                    <button className="km-person" onClick={() => open({ id })}>
                      <span>
                        <b>{row.name}</b>
                        <small>{row.teams.join(", ") || row.job || tx("No team")}</small>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  </th>
                  {visible.map(([metric, title]) => {
                    const value = formatMetric(row, metric);
                    const go = () => open({ id, metric });
                    const hint =
                      metric === "extra"
                        ? "Before " +
                          duration(row.totals.before) +
                          " · After " +
                          duration(row.totals.after)
                        : metric === "rest_days"
                          ? tx("Unique worked rest dates, excluded from shift OT")
                          : title;
                    return (
                      <td
                        key={metric}
                        data-alert={
                          !!row.totals[metric] &&
                          [
                            "absent",
                            "late_days",
                            "late",
                            "short",
                            "unknown",
                            "deductions",
                          ].includes(metric)
                        }
                        data-ot={["extra", "rest_days"].includes(metric)}
                      >
                        {metric === "late_days" && row.totals.late_days > 0 ? (
                          <LateDays row={row} open={go} />
                        ) : (
                          <button
                            disabled={value === "—"}
                            title={
                              metric === "deductions"
                                ? tx("Automatic lateness deductions · See dates and rules")
                                : hint
                            }
                            aria-label={row.name + " · " + title + " " + value}
                            onClick={go}
                          >
                            {value}
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td>
                    <button
                      title={row.review.join(", ") || tx("View all days")}
                      onClick={() => open({ id, metric: row.review.length ? "review" : undefined })}
                      className={row.review.length ? "km-flag" : ""}
                    >
                      {row.review.length ? (
                        <>
                          <Flag size={13} /> {row.review.length}
                        </>
                      ) : (
                        tx("Clear")
                      )}
                    </button>
                  </td>
                  {calendar &&
                    row.days.map((d) => {
                      const [mark, label] = labels[d.status];
                      const desc = [
                        row.name,
                        d.date,
                        label,
                        clock(d.first),
                        d.raw ? "Late " + duration(d.raw) : "",
                        d.worked ? "Worked " + duration(d.worked) : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <td className="km-cell" key={d.date}>
                          <button
                            data-status={d.status}
                            title={desc}
                            aria-label={desc}
                            disabled={d.status === "outside"}
                            onClick={() => open({ id, date: d.date })}
                          >
                            {mark}
                          </button>
                        </td>
                      );
                    })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
