import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Camera, ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ProtectedImage } from "@/components/ProtectedImage";
import { Button } from "@/components/ui/button";
import { useCaptures } from "../queries/useCycle";
import { ColumnHelp } from "./ColumnHelp";
import { dailyNotes } from "../model/column-help";
import {
  columns,
  labels,
  clock,
  duration,
  includesDay,
  formatDeductions,
  windowFor,
  type Row,
  type Detail,
  type Day,
  type WindowKind,
} from "../model/ledger";

type Evidence = { day: Day; kind: WindowKind };
const windowName = { all: "Full day", before: "Before shift", after: "After shift" };
function Captures({
  id,
  scope,
  from,
  until,
  zone,
}: {
  id: string;
  scope: string;
  from: string;
  until: string;
  zone: string;
}) {
  const tx = useAdminText();
  const [page, change] = useState(1);
  const [large, zoom] = useState<number>();
  const query = useCaptures(scope, id, from, until, page);
  const time = (t: string) => new Date(t).toLocaleTimeString("en-GB", { timeZone: zone });
  if (query.isPending) return <p role="status">{tx("Loading screenshots…")}</p>;
  if (query.isError)
    return (
      <p role="alert">
        {tx("Couldn’t load screenshots.")}{" "}
        <button onClick={() => query.refetch()}>{tx("Retry")}</button>
      </p>
    );
  const { items, pages, total } = query.data;
  if (!items.length)
    return (
      <p className="py-3">
        {tx("No captures available for this window. This alone does not establish absence.")}
      </p>
    );
  const selected = large == null ? null : items[large];
  return (
    <div>
      <div className="flex items-center gap-2 my-2">
        <strong className="mr-auto">
          {total} {tx("captures")}
        </strong>
        <Button
          aria-label={tx("Previous captures")}
          size="sm"
          variant="outline"
          disabled={page <= 1}
          onClick={() => change(page - 1)}
        >
          <ChevronLeft />
        </Button>
        {page} / {pages}
        <Button
          aria-label={tx("Next captures")}
          size="sm"
          variant="outline"
          disabled={page >= pages}
          onClick={() => change(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {items.map((item, i) => (
          <button key={item.id} onClick={() => zoom(i)} className="cursor-zoom-in text-sm">
            <ProtectedImage
              src={item.thumbnailUrl}
              alt={"Capture at " + time(item.capturedAt)}
              className="w-full aspect-video object-contain bg-muted rounded-md"
            />
            {time(item.capturedAt)}
          </button>
        ))}
      </div>
      {selected && large != null && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) zoom(undefined);
          }}
        >
          <DialogContent className="sm:max-w-[94vw]">
            <DialogTitle>
              {tx("Capture ·")} {time(selected.capturedAt)} · {zone}
            </DialogTitle>
            <ProtectedImage
              key={selected.id}
              src={selected.fullUrl}
              alt={tx("Selected capture")}
              eager
              className="w-full max-h-[74vh] object-contain"
            />
            <div className="flex justify-center gap-3">
              <Button disabled={!large} onClick={() => zoom(large - 1)}>
                {tx("Previous")}
              </Button>
              <Button disabled={large === items.length - 1} onClick={() => zoom(large + 1)}>
                {tx("Next")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
function EvidencePanel({
  evidence,
  id,
  scope,
  choose,
}: {
  evidence: Evidence;
  id: string;
  scope: string;
  choose: (value?: Evidence) => void;
}) {
  const tx = useAdminText();
  const { day, kind } = evidence;
  const bounds = windowFor(day, kind);
  return (
    <section className="km-captures">
      <div className="flex gap-2 flex-wrap items-center">
        <b>
          {day.date} · {day.zone}
        </b>
        {(["all", "before", "after"] as const)
          .filter((k) => k === "all" || ((day[k] ?? 0) > 0 && windowFor(day, k)))
          .map((k) => (
            <Button
              key={k}
              size="sm"
              variant={k === kind ? "default" : "outline"}
              onClick={() => choose({ day, kind: k })}
            >
              {windowName[k]}
            </Button>
          ))}
        <Button size="sm" variant="ghost" onClick={() => choose(undefined)}>
          {tx("Hide captures")}
        </Button>
      </div>
      {bounds && day.zone ? (
        <>
          <small>
            {clock(bounds.from)} – {clock(bounds.until)} · {windowName[kind]}
          </small>
          <Captures key={day.date + kind} id={id} scope={scope} zone={day.zone} {...bounds} />
        </>
      ) : (
        <p>{tx("No matching capture window.")}</p>
      )}
    </section>
  );
}
export function DaySheet({
  row,
  detail,
  scope,
  close,
  canSee,
  canMonitor,
}: {
  row: Row;
  detail: Detail;
  scope: string;
  close: () => void;
  canSee: boolean;
  canMonitor: boolean;
}) {
  const tx = useAdminText();
  const [all, setAll] = useState(false);
  const days = row.days.filter(
    (d) => all || (detail.date ? d.date === detail.date : includesDay(d, detail.metric)),
  );
  const [evidence, choose] = useState<Evidence>();
  const title =
    detail.date ??
    (detail.metric === "review"
      ? tx("Needs review")
      : (columns.find(([key]) => key === detail.metric)?.[1] ?? tx("All days")));
  const comparison = row.comparison;
  return (
    <Sheet
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <SheetContent className="km km-sheet w-full sm:max-w-[92vw] xl:max-w-[1180px]">
        <SheetTitle className="pr-8">
          {row.name} · {all ? tx("All days") : title}
        </SheetTitle>
        <SheetDescription>
          {row.job} · {row.teams.join(", ")} · {days.length}{" "}
          {days.length === 1 ? tx("day") : tx("days")} {tx("· Times in the employee’s time zone")}
        </SheetDescription>
        <div className="flex flex-wrap gap-2 items-center my-3">
          {(detail.metric || detail.date) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                choose(undefined);
                setAll(!all);
              }}
            >
              {all ? tx("Back to selection") : tx("Show all days")}
            </Button>
          )}
          <span>
            {tx("Worked")} <b>{duration(row.totals.worked)}</b> {tx("· Before")}{" "}
            <b>{duration(row.totals.before)}</b> {tx("· After")} <b>{duration(row.totals.after)}</b>{" "}
            {tx("· Rest days")} <b>{row.totals.rest_days}</b>
            {row.totals.deductions > 0 && (
              <>
                {" "}
                {tx("· Deductions")}{" "}
                <b>{formatDeductions(row.totals.deductions, row.deduction_amounts)}</b>
              </>
            )}
          </span>
        </div>
        {comparison ? (
          <p className="km-note">
            {tx("Saved payroll ·")} {comparison.absent} {tx("absent ·")} {comparison.late}{" "}
            {tx("min past grace ·")} {duration(comparison.approved)} {tx("approved OT ·")}{" "}
            {duration(comparison.payable)} {tx("payable")}
          </p>
        ) : (
          <p className="km-note">{tx("No saved payroll comparison for these dates.")}</p>
        )}
        {row.review.length > 0 && <p className="km-warning">{row.review.join(" · ")}</p>}
        {canSee && evidence && (
          <EvidencePanel evidence={evidence} choose={choose} id={row.id} scope={scope} />
        )}
        <div className="km-scroll">
          <table>
            <thead>
              <tr>
                {Object.entries(dailyNotes).map(([label, note]) => (
                  <ColumnHelp key={label} note={note}>
                    <th scope="col" tabIndex={0}>
                      {tx.label(label)}
                    </th>
                  </ColumnHelp>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => {
                const kind = all
                  ? "all"
                  : detail.metric === "before" || detail.metric === "after"
                    ? detail.metric
                    : detail.metric === "extra"
                      ? d.after
                        ? "after"
                        : "before"
                      : "all";
                const show = (k: WindowKind) => choose({ day: d, kind: k });
                return (
                  <tr key={d.date}>
                    <th scope="row">
                      {canMonitor && d.from && d.status !== "future" ? (
                        <Link
                          to="/monitoring"
                          search={{ employeeId: row.id, day: d.date, tab: "attendance" }}
                        >
                          {d.date} <ArrowUpRight size={12} />
                        </Link>
                      ) : (
                        d.date
                      )}
                    </th>
                    <td>
                      <span data-status={d.status}>{tx.label(labels[d.status][1])}</span>
                      {d.leave && <small>{d.leave}</small>}
                    </td>
                    <td>
                      {d.deduction ? (
                        <div className="grid gap-1 text-start min-w-52 max-w-64 whitespace-normal break-words px-2 py-2">
                          <b className="whitespace-nowrap">
                            {formatDeductions(d.deduction.deduct_days, {
                              [d.deduction.currency]: d.deduction.amount,
                            })}
                          </b>
                          <span>{d.deduction.reason}</span>
                          <small>
                            {d.deduction.late_minutes} {tx("min late · Rule ≥")}{" "}
                            {d.deduction.threshold_minutes} {tx("min")}
                          </small>
                          {d.deduction.frozen && <small>{tx("Approved payroll")}</small>}
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {canSee && d.from && d.status !== "future" ? (
                        <button className="km-action" onClick={() => show(kind)}>
                          <Camera size={14} />
                          {windowName[kind]}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {d.flexible
                        ? tx("Flexible")
                        : d.start
                          ? clock(d.start) + "–" + clock(d.end)
                          : "—"}
                    </td>
                    <td>{clock(d.first)}</td>
                    <td>
                      {clock(d.last)} / {clock(d.checkout)}
                    </td>
                    <td>{duration(d.raw, true)}</td>
                    <td>{d.start && !d.flexible && !d.leave ? d.grace + "m" : "—"}</td>
                    <td>{duration(d.late, true)}</td>
                    <td>
                      {canSee && d.worked ? (
                        <button className="km-action" onClick={() => show("all")}>
                          {duration(d.worked)}
                        </button>
                      ) : (
                        duration(d.worked)
                      )}
                    </td>
                    {(["before", "after"] as const).map((k) => (
                      <td key={k}>
                        {canSee && d[k] ? (
                          <button className="km-action" onClick={() => show(k)}>
                            {duration(d[k])}
                          </button>
                        ) : (
                          duration(d[k])
                        )}
                      </td>
                    ))}
                    <td>
                      {duration(d.recorded)} / {duration(d.approved)}
                    </td>
                    <td>{duration(d.payable)}</td>
                    <td>{duration(d.early)}</td>
                    <td>{d.review.join(" · ") || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!days.length && (
            <p className="km-message">
              {detail.metric === "deductions"
                ? tx("No automatic lateness deductions in this period.")
                : tx("No matching dates in this period.")}
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
