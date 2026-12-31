import { Fragment, useState } from "react";
import { ChevronDown, Fingerprint } from "lucide-react";
import { clock, duration, labels } from "../model/ledger";
import { dayText, statusStyle, type MyDay } from "../model/personal";

function DayBreakdown({ day }: { day: MyDay }) {
  const details = [
    ["Tracker start", clock(day.first)],
    ["Last activity", clock(day.last)],
    ["Sign-out", clock(day.checkout)],
    ["Grace period", day.grace == null ? "—" : day.grace + " min"],
    ["Raw late", duration(day.raw)],
    ["Past grace", duration(day.late)],
    ["Left early", duration(day.early)],
    ["Paid break", duration(day.paid_break)],
    ["Unpaid break", duration(day.unpaid_break)],
    ["Idle", duration(day.idle)],
    ["Before shift", duration(day.before)],
    ["After shift", duration(day.after)],
    ["Regular", duration(day.normal)],
    ["Payable", duration(day.payable)],
    ["Approved OT", duration(day.approved)],
    ["Pending OT", duration(day.pending)],
    ["Recorded OT", duration(day.recorded)],
    ["Rejected OT", duration(day.rejected)],
    ["Recorded only", duration(day.recorded_only)],
    ["Scheduled", duration(day.expected)],
    ["Shortfall", duration(day.short)],
    [
      "Deductions",
      day.deduction
        ? day.deduction.deduct_days +
          "d · " +
          day.deduction.amount +
          " " +
          day.deduction.currency +
          (day.deduction.frozen ? " · Final" : " · Estimate")
        : "—",
    ],
    ["Review", day.review?.join(" · ") || "—"],
  ];
  return (
    <dl className="grid grid-cols-4 gap-4 px-6 py-4 text-xs lg:grid-cols-8">
      {details.map(([label, value]) => (
        <div
          key={label}
          className={
            label === "Review" || label === "Deductions" ? "col-span-4 whitespace-normal" : ""
          }
        >
          <dt className="text-ew-ink-2">{label}</dt>
          <dd className="mt-1 font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MyCycleTable({
  days,
  onPunch,
}: {
  days: MyDay[];
  onPunch: (date: string) => void;
}) {
  const [expanded, open] = useState<string>();
  return (
    <div
      className="max-h-[29rem] overflow-auto overscroll-contain"
      tabIndex={0}
      role="region"
      aria-label="Daily attendance"
    >
      <table className="w-full whitespace-nowrap text-left text-[13px] tabular-nums">
        <thead className="sticky top-0 z-20 bg-ew-bg text-xs text-ew-ink-2">
          <tr>
            {[
              "Date",
              "Status",
              "Shift",
              "First punch",
              "Tracker start",
              "Sign-out",
              "Raw late",
              "Past grace",
              "Worked",
            ].map((title, i) => (
              <th
                key={title}
                scope="col"
                className={
                  "border-b border-ew-line px-4 py-3 font-medium " +
                  (i === 0 ? "sticky left-0 z-10 bg-ew-bg" : "")
                }
              >
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ew-line">
          {days.map((d) => {
            const active = d.date === expanded;
            const name =
              d.leave === "unpaid" && d.status === "leave" ? "Unpaid leave" : labels[d.status][1];
            const inactive = ["future", "outside", "unknown"].includes(d.status);
            const date = dayText.format(new Date(d.date));
            return (
              <Fragment key={d.date}>
                <tr className="hover:bg-ew-bg">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-r border-ew-line bg-ew-card px-3 font-semibold"
                  >
                    <button
                      type="button"
                      className="flex items-center gap-1.5 py-3 hover:underline"
                      aria-expanded={active}
                      onClick={() => open(active ? undefined : d.date)}
                    >
                      <ChevronDown size={14} className={active ? "rotate-180" : ""} />
                      {date}
                    </button>
                  </th>
                  <td className="px-4 py-2">
                    <span
                      className={
                        "inline-flex rounded-md px-2 py-1 text-xs font-semibold " + statusStyle(d)
                      }
                    >
                      {name}
                    </span>
                  </td>
                  <td className="px-4">
                    {d.flexible
                      ? "Flexible"
                      : d.start && d.end
                        ? clock(d.start) + " – " + clock(d.end)
                        : "—"}
                  </td>
                  <td className="px-4">
                    {d.first_punch ? (
                      <button
                        type="button"
                        aria-label={"View punches for " + date + " at " + d.first_punch.slice(11)}
                        onClick={() => onPunch(d.date)}
                        className="inline-flex items-center gap-1.5 font-semibold text-ew-ok hover:underline"
                      >
                        <Fingerprint size={16} aria-hidden />
                        {d.first_punch.slice(11)}
                        {d.punch_count > 1 && (
                          <span className="text-[11px] text-ew-muted">+{d.punch_count - 1}</span>
                        )}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4">{clock(d.first)}</td>
                  <td className="px-4">{clock(d.checkout)}</td>
                  <td className="px-4">{d.raw ? duration(d.raw, true) : "—"}</td>
                  <td className={"px-4 " + (d.late ? "font-semibold text-ew-warn" : "")}>
                    {d.late ? duration(d.late, true) : "—"}
                  </td>
                  <td className="px-4 font-semibold">{inactive ? "—" : duration(d.worked)}</td>
                </tr>
                {active && (
                  <tr className="bg-ew-bg">
                    <td colSpan={9}>
                      <DayBreakdown day={d} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
