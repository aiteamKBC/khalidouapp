import { createFileRoute } from "@tanstack/react-router";
import { Building2, Coffee, MonitorOff, Plane, Users } from "lucide-react";

import { EmploymentPill } from "@/components/hc/employment";
import { useHc } from "@/components/hc/store";
import {
  EmployeeIdentity,
  Field,
  PageHeader,
  PersonAvatar,
  Pill,
  SectionTitle,
  TableScroll,
  td,
  th,
  tr,
} from "@/components/hc/ui";
import { formatDate, formatMinutes } from "@/lib/hc/format";
import { pageHead } from "@/lib/hc/head";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/hr")({
  head: () =>
    pageHead(
      "HR Manager preview",
      "Design preview of a people and work overview with a static, illustrative tracker summary.",
    ),
  component: HrPreview,
});

/** Static illustrative day. Minutes from midnight; no device is connected to this preview. */
const DAY_START = 9 * 60;
const DAY_END = 18 * 60;
const OBSERVED_AT = 14 * 60 + 42;
const SEGMENTS = [
  { kind: "work", from: 9 * 60 + 2, to: 12 * 60 + 30 },
  { kind: "break", from: 12 * 60 + 30, to: 13 * 60 + 5 },
  { kind: "work", from: 13 * 60 + 5, to: OBSERVED_AT },
] as const;

function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function HrPreview() {
  const { state } = useHc();
  const sample = state.employees[0];
  const active = state.employees.filter((e) => e.employmentStatus === "active").length;
  const onLeave = state.employees.filter((e) => e.employmentStatus === "on_leave").length;
  const current = state.employees.filter((e) => e.employmentStatus !== "former");
  const deptName = (id: string) => state.departments.find((d) => d.id === id)?.name ?? id;

  const workToday = SEGMENTS.filter((s) => s.kind === "work").reduce(
    (n, s) => n + (s.to - s.from),
    0,
  );
  const session = SEGMENTS[SEGMENTS.length - 1];
  const pos = (m: number) => `${((m - DAY_START) / (DAY_END - DAY_START)) * 100}%`;
  const hours = Array.from(
    { length: (DAY_END - DAY_START) / 60 + 1 },
    (_, i) => DAY_START + i * 60,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <Pill tone="neutral" icon={MonitorOff}>
            Static sample · no device connected
          </Pill>
        }
        title="People and work"
        description="The same visual family applied to the HR Manager workspace. Every value below is a fixed illustration."
      />

      <section aria-label="Summary">
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/70 shadow-card">
          {[
            { icon: Users, label: "Active employees", value: active },
            { icon: Plane, label: "On leave", value: onLeave },
            { icon: Building2, label: "Departments", value: state.departments.length },
          ].map((m) => (
            <div key={m.label} className="bg-card px-5 py-4">
              <dt className="flex items-center gap-2 font-semibold text-muted-foreground">
                <m.icon aria-hidden="true" className="size-4" />
                {m.label}
              </dt>
              <dd className="mt-1 text-[1.75rem] font-bold leading-tight tnum">{m.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {sample ? (
        <section aria-labelledby="tracker-title" className="surface p-5 sm:p-6">
          <SectionTitle aside={<Pill tone="warning">Illustrative</Pill>}>
            <span id="tracker-title">Tracker summary</span>
          </SectionTitle>
          <div className="mt-3 flex items-center gap-3">
            <PersonAvatar employee={sample} size={44} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{sample.name}</p>
              <p className="truncate text-sm text-muted-foreground">
                {sample.jobTitle} · {sample.schedule}
              </p>
            </div>
          </div>

          <dl className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-x-8 gap-y-4 border-t border-border/70 pt-5">
            <Field
              label="Current session"
              value={session ? formatMinutes(session.to - session.from) : "—"}
              hint={session ? `Started ${clock(session.from)}, as of the sample time` : undefined}
            />
            <Field
              label="Work today"
              value={formatMinutes(workToday)}
              hint="Sum of the work blocks below"
            />
            <Field
              label="Sync status"
              value={`Sample observed at ${clock(OBSERVED_AT)}`}
              hint="Fixed value, not a live sync"
            />
          </dl>

          <h3 className="mt-6 font-bold">
            Timeline, {clock(DAY_START)} to {clock(DAY_END)}
          </h3>
          <div aria-hidden="true" className="mt-3">
            <div className="relative h-9 overflow-hidden rounded-xl bg-muted">
              {SEGMENTS.map((s) => (
                <span
                  key={s.from}
                  className={cn(
                    "absolute inset-y-0",
                    s.kind === "work" ? "bg-primary" : "bg-warning",
                  )}
                  style={{ left: pos(s.from), width: `calc(${pos(s.to)} - ${pos(s.from)})` }}
                />
              ))}
              <span
                className="absolute inset-y-0 w-0.5 bg-rose"
                style={{ left: pos(OBSERVED_AT) }}
              />
            </div>
            <div className="relative mt-1 h-5 text-sm text-muted-foreground tnum">
              {hours.map((h, i) => (
                <span
                  key={h}
                  className={cn(
                    "absolute -translate-x-1/2 whitespace-nowrap",
                    i === 0 && "translate-x-0",
                    i === hours.length - 1 && "-translate-x-full",
                    i % 3 !== 0 && "hidden sm:inline",
                  )}
                  style={{ left: pos(h) }}
                >
                  {clock(h)}
                </span>
              ))}
            </div>
          </div>
          <ol className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            {SEGMENTS.map((s) => (
              <li key={s.from} className="flex items-center gap-2">
                {s.kind === "work" ? (
                  <span aria-hidden="true" className="size-3 rounded-sm bg-primary" />
                ) : (
                  <Coffee aria-hidden="true" className="size-4 text-warning" />
                )}
                <span className="shrink-0 whitespace-nowrap font-semibold">
                  {s.kind === "work" ? "Work" : "Break"}
                </span>
                <span className="text-muted-foreground tnum">
                  {clock(s.from)} to {clock(s.to)} · {formatMinutes(s.to - s.from)}
                </span>
              </li>
            ))}
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="h-4 w-0.5 bg-rose" />
              <span className="text-muted-foreground tnum">Sample time {clock(OBSERVED_AT)}</span>
            </li>
          </ol>
        </section>
      ) : null}

      <section aria-labelledby="people-title" className="surface">
        <div className="px-5 pb-3 pt-5 sm:px-6">
          <SectionTitle>
            <span id="people-title">People</span>
          </SectionTitle>
          <p className="text-muted-foreground">Current employees from the fictional sample</p>
        </div>
        <TableScroll label="People">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th scope="col" className={th}>
                  Employee
                </th>
                <th scope="col" className={cn(th, "hidden md:table-cell")}>
                  Department
                </th>
                <th scope="col" className={cn(th, "hidden lg:table-cell")}>
                  Work schedule
                </th>
                <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                  Date of joining
                </th>
                <th scope="col" className={th}>
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {current.map((e) => (
                <tr key={e.id} className={tr}>
                  <th scope="row" className={cn(td, "max-w-64 text-left font-normal")}>
                    <EmployeeIdentity employee={e} size={36} />
                  </th>
                  <td className={cn(td, "hidden text-muted-foreground md:table-cell")}>
                    {deptName(e.departmentId)}
                  </td>
                  <td className={cn(td, "hidden text-muted-foreground lg:table-cell")}>
                    {e.schedule}
                  </td>
                  <td
                    className={cn(
                      td,
                      "hidden whitespace-nowrap text-muted-foreground tnum sm:table-cell",
                    )}
                  >
                    {formatDate(e.joinedOn)}
                  </td>
                  <td className={td}>
                    <EmploymentPill status={e.employmentStatus} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </section>
    </div>
  );
}
