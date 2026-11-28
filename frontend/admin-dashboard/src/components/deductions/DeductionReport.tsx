import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getDeductions } from "@/api/deductions";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { reportingPeriod } from "@/lib/reporting-period";
import { retryTransientRequest } from "@/api/client";
import { cairoToday } from "@/lib/company-date";

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(amount);

export default function DeductionReport({ token }: { token?: string }) {
  const [period, setPeriod] = useState(() => reportingPeriod(cairoToday()));
  const [search, setSearch] = useState("");
  const invalid =
    !period.start ||
    !period.end ||
    period.end < period.start ||
    (Date.parse(period.end) - Date.parse(period.start)) / 86_400_000 > 92;
  const report = useQuery({
    queryKey: token
      ? ["employee-portal", jwtSubjectScopeKey(token), "deductions", period.start, period.end]
      : ["deductions", "report", period.start, period.end],
    queryFn: ({ signal }) => getDeductions(period.start, period.end, signal, token),
    enabled: !invalid,
    refetchInterval: 30_000,
    retry: retryTransientRequest,
  });
  const rows = (report.data?.rows ?? []).filter((r) =>
    r.employee_name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const days = rows.reduce((sum, r) => sum + r.deduct_days, 0);
  const totals = rows.reduce<Record<string, number>>((sum, r) => {
    sum[r.currency] = (sum[r.currency] ?? 0) + r.amount;
    return sum;
  }, {});
  return (
    <section className={token ? "k-card mt-3 space-y-5 p-5" : "admin-card space-y-5 p-5"}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">
            {token ? "My deductions" : "Employee deductions"}
          </h2>
          <p className="mt-1 text-sm opacity-70">
            Automatic lateness penalties for the selected period. Updates every 30 seconds.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="grid gap-1 text-sm">
            From
            <input
              aria-label="Deductions from"
              type="date"
              className="rounded-md border bg-transparent p-2"
              value={period.start}
              onChange={(e) => setPeriod({ ...period, start: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-sm">
            To
            <input
              aria-label="Deductions to"
              type="date"
              className="rounded-md border bg-transparent p-2"
              value={period.end}
              onChange={(e) => setPeriod({ ...period, end: e.target.value })}
            />
          </label>
        </div>
      </div>
      {!token && (
        <input
          type="search"
          aria-label="Search employee deductions"
          placeholder="Search employee…"
          className="w-full rounded-md border bg-transparent p-2 md:max-w-sm"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      {invalid ? (
        <p role="alert">Choose an ordered date range of at most 93 days.</p>
      ) : report.isError ? (
        <p role="alert">
          Could not refresh deductions.{" "}
          <button type="button" className="underline" onClick={() => void report.refetch()}>
            Retry
          </button>
        </p>
      ) : report.isPending ? (
        <p role="status">Loading deductions…</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border p-4">
              <p className="text-sm opacity-70">Deduction records</p>
              <p className="mt-2 text-2xl font-semibold">{rows.length}</p>
            </div>
            <div className="rounded-lg border p-4">
              <p className="text-sm opacity-70">Total deducted days</p>
              <p className="mt-2 text-2xl font-semibold">{Number(days.toFixed(2))}</p>
            </div>
            <div className="rounded-lg border p-4">
              <p className="text-sm opacity-70">Total amount</p>
              <p className="mt-2 text-xl font-semibold">
                {Object.entries(totals)
                  .map(([c, a]) => money(a, c))
                  .join(" · ") || "—"}
              </p>
            </div>
          </div>
          <p className="text-sm opacity-70">
            The highest matching bracket applies once per day, using total lateness from shift
            start. Days within the attendance grace allowance are exempt. Amounts use monthly salary
            ÷ 30, or hourly rate × daily hours. Zero salary gives a zero amount; deducted days still
            appear. Approved payroll amounts remain fixed.
          </p>
          <div className="space-y-3 sm:hidden">
            {rows.map((row) => (
              <article key={row.id} className="rounded-lg border p-4">
                <div className="flex items-center justify-between gap-3">
                  <strong>{row.date}</strong>
                  <strong>{row.deduct_days} day</strong>
                </div>
                {!token && <p className="mt-2 font-medium">{row.employee_name}</p>}
                <p className="mt-2 text-sm opacity-70">
                  {row.late_minutes} min late · Rule: ≥ {row.threshold_minutes} min
                </p>
                <p className="mt-2 font-semibold">{money(row.amount, row.currency)}</p>
                <p className="mt-1 text-sm opacity-70">{row.reason}</p>
              </article>
            ))}
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b">
                  {[
                    "Date",
                    ...(!token ? ["Employee"] : []),
                    "Late",
                    "Rule",
                    "Deducted days",
                    "Amount",
                    "Reason",
                  ].map((label) => (
                    <th key={label} className="p-3 font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b">
                    <td className="whitespace-nowrap p-3">{row.date}</td>
                    {!token && <td className="p-3">{row.employee_name}</td>}
                    <td className="whitespace-nowrap p-3">{row.late_minutes} min</td>
                    <td className="whitespace-nowrap p-3">
                      ≥ {row.threshold_minutes} min → {row.deduct_days} day
                    </td>
                    <td className="p-3 font-semibold">{row.deduct_days}</td>
                    <td className="whitespace-nowrap p-3">{money(row.amount, row.currency)}</td>
                    <td className="p-3">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && (
            <p className="py-10 text-center opacity-70">
              No deductions in this period{search ? " for this employee search" : ""}.
            </p>
          )}
        </>
      )}
    </section>
  );
}
