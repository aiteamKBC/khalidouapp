import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Building2,
  Coffee,
  MonitorOff,
  Plane,
  ShieldQuestion,
  UserPlus,
  Users,
} from "lucide-react";

import { EmploymentPill } from "@/components/hc/employment";
import { useHc } from "@/components/hc/store";
import { NO_TRACKER_TEXT, TrackerReadinessPill } from "@/components/hc/tracker";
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
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDate, formatMinutes } from "@/lib/hc/format";
import { pageHead } from "@/lib/hc/head";
import { stringSearch } from "@/lib/hc/search";
import type { Employee } from "@/lib/hc/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/hr")({
  validateSearch: stringSearch(["employee"] as const),
  head: () =>
    pageHead(
      "HR Manager preview",
      "Design preview of a people and work overview with a static, illustrative tracker summary.",
    ),
  component: HrPreview,
});

function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function toMinutes(hhmm: string | undefined): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * A fixed illustrative day laid out from the employee's own sample tracker object and
 * recorded schedule. Returns null when there is no tracker evidence: nothing is invented.
 */
function sampleDay(employee: Employee) {
  if (!employee.tracker) return null;
  const hours = /(\d{2}:\d{2}) to (\d{2}:\d{2})/.exec(employee.schedule);
  const start = toMinutes(hours?.[1]) ?? 9 * 60;
  const end = toMinutes(hours?.[2]) ?? 18 * 60;
  const observed = Math.min(
    Math.max(toMinutes(employee.tracker.lastObservedAt) ?? start, start + 2),
    end,
  );
  const breakFrom = start + 210;
  const breakTo = breakFrom + 35;
  const segments =
    observed <= breakFrom
      ? [{ kind: "work" as const, from: start + 2, to: observed }]
      : observed <= breakTo
        ? [
            { kind: "work" as const, from: start + 2, to: breakFrom },
            { kind: "break" as const, from: breakFrom, to: observed },
          ]
        : [
            { kind: "work" as const, from: start + 2, to: breakFrom },
            { kind: "break" as const, from: breakFrom, to: breakTo },
            { kind: "work" as const, from: breakTo, to: observed },
          ];
  return { start, end, observed, segments };
}

function HrPreview() {
  const { state, openAddEmployee } = useHc();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const active = state.employees.filter((e) => e.employmentStatus === "active").length;
  const onLeave = state.employees.filter((e) => e.employmentStatus === "on_leave").length;
  const current = state.employees.filter((e) => e.employmentStatus !== "former");
  const deptName = (id: string) => state.departments.find((d) => d.id === id)?.name ?? id;

  // The same employee record and ID as in Human Capital; the selection lives in the URL.
  const selected = state.employees.find((e) => e.id === search.employee) ?? current[0];
  const select = (id: string) =>
    navigate({ to: ".", search: { employee: id }, replace: true, resetScroll: false });
  const day = selected ? sampleDay(selected) : null;

  const workToday = day
    ? day.segments.filter((s) => s.kind === "work").reduce((n, s) => n + (s.to - s.from), 0)
    : 0;
  const session = day?.segments[day.segments.length - 1];
  const pos = (m: number) => (day ? `${((m - day.start) / (day.end - day.start)) * 100}%` : "0%");
  const hours = day
    ? Array.from(
        { length: Math.floor((day.end - day.start) / 60) + 1 },
        (_, i) => day.start + i * 60,
      )
    : [];

  // One control per person, shown under the name on phones and in its own column from tablet up.
  const trackerButton = (e: Employee) => (
    <Button
      variant={selected?.id === e.id ? "secondary" : "ghost"}
      size="sm"
      className="h-auto min-h-11 max-w-full whitespace-normal px-[min(0.75rem,3vw)] py-2"
      aria-pressed={selected?.id === e.id}
      aria-label={`Show tracker summary for ${e.name}`}
      onClick={() => {
        void select(e.id);
        document.getElementById("tracker-summary")?.scrollIntoView({ block: "start" });
      }}
    >
      {selected?.id === e.id ? "Shown" : e.tracker ? "Show sample" : "Not verified"}
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <Pill tone="neutral" icon={MonitorOff} className="max-w-full whitespace-normal">
            Static sample · no device connected
          </Pill>
        }
        title="People and work"
        description="The same people as in Human Capital, with one shared profile and photo each. Every tracker value below is a fixed illustration."
        actions={
          <Button onClick={openAddEmployee}>
            <UserPlus aria-hidden="true" />
            Add employee
          </Button>
        }
      />

      <section aria-label="Summary">
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/70 shadow-card">
          {[
            { icon: Users, label: "Active employees", value: active },
            { icon: Plane, label: "On leave", value: onLeave },
            { icon: Building2, label: "Departments", value: state.departments.length },
          ].map((m) => (
            <div key={m.label} className="bg-card px-[min(1.25rem,5vw)] py-4">
              <dt className="flex items-center gap-2 font-semibold text-muted-foreground">
                <m.icon aria-hidden="true" className="size-4" />
                {m.label}
              </dt>
              <dd className="mt-1 text-[1.75rem] font-bold leading-tight tnum">{m.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {selected ? (
        <section
          aria-labelledby="tracker-title"
          id="tracker-summary"
          className="surface scroll-mt-20 p-[min(1.25rem,5vw)] sm:p-6"
          data-testid="tracker-summary"
        >
          <SectionTitle aside={<TrackerReadinessPill employee={selected} />}>
            <span id="tracker-title">Tracker summary</span>
          </SectionTitle>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="flex min-w-0 flex-[1_1_14rem] flex-wrap items-center gap-x-3 gap-y-2">
              <PersonAvatar employee={selected} size={48} />
              <div className="min-w-0 flex-[1_1_7rem]">
                <Link
                  to="/employees/$employeeId"
                  params={{ employeeId: selected.id }}
                  search={{ tab: "snapshot" }}
                  className="font-semibold underline-offset-4 [overflow-wrap:anywhere] hover:underline"
                >
                  {selected.name}
                </Link>
                <p className="text-sm text-muted-foreground">
                  {selected.jobTitle} · {selected.schedule || "Work schedule not recorded"}
                </p>
              </div>
            </div>
            <Select value={selected.id} onValueChange={select}>
              <SelectTrigger
                aria-label="Employee shown in the tracker summary"
                className="h-11 w-auto min-w-0 max-w-full gap-2 rounded-xl border-input bg-card px-3 text-[0.9375rem] shadow-none"
              >
                <span className="min-w-0 text-left">
                  <span className="mr-1.5 text-muted-foreground">Employee</span>
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent className="max-h-80 rounded-xl shadow-raised">
                {state.employees.map((e) => (
                  <SelectItem
                    key={e.id}
                    value={e.id}
                    className="min-h-11 rounded-lg text-[0.9375rem]"
                  >
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!day || !selected.tracker ? (
            <div className="mt-5 flex gap-3 rounded-xl bg-muted p-4" data-testid="tracker-unknown">
              <ShieldQuestion
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-muted-foreground"
              />
              <div>
                <p className="font-semibold">Not verified</p>
                <p className="text-muted-foreground">
                  {NO_TRACKER_TEXT}. Work time, session, sync and last observation are unknown for{" "}
                  {selected.name}, so none are shown.
                </p>
              </div>
            </div>
          ) : (
            <>
              <dl className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-8 gap-y-4 border-t border-border/70 pt-5">
                <Field
                  label="Current session, sample"
                  value={session ? formatMinutes(session.to - session.from) : "—"}
                  hint={
                    session ? `Started ${clock(session.from)}, as of the sample time` : undefined
                  }
                />
                <Field
                  label="Work today, sample"
                  value={formatMinutes(workToday)}
                  hint="Sum of the work blocks below"
                />
                <Field
                  label="Tracked this week, sample"
                  value={formatMinutes(selected.tracker.trackedWeekMinutes)}
                  hint={`Of ${formatMinutes(selected.tracker.scheduledWeekMinutes)} scheduled`}
                />
                <Field
                  label="Sync status"
                  value={`Sample observed at ${selected.tracker.lastObservedAt}`}
                  hint="Fixed value, not a live sync"
                />
              </dl>

              <h3 className="mt-6 font-bold">
                Sample timeline, {clock(day.start)} to {clock(day.end)}
              </h3>
              <div aria-hidden="true" className="mt-3">
                <div className="relative h-9 overflow-hidden rounded-xl bg-muted">
                  {day.segments.map((s) => (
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
                    style={{ left: pos(day.observed) }}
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
                {day.segments.map((s) => (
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
                  <span className="text-muted-foreground tnum">
                    Sample time {clock(day.observed)}
                  </span>
                </li>
              </ol>
            </>
          )}
          <p className="mt-4 max-w-[75ch] border-t border-border/70 pt-3 text-sm text-muted-foreground">
            Tracker readiness is informational. It does not affect assessment eligibility, payroll
            or employment status, and no device is enrolled from this preview.
          </p>
        </section>
      ) : null}

      <section aria-labelledby="people-title" className="surface">
        <div className="px-5 pb-3 pt-5 sm:px-6">
          <SectionTitle>
            <span id="people-title">People</span>
          </SectionTitle>
          <p className="text-muted-foreground">
            Current employees. Open a name for the shared profile, or show a tracker summary above.
          </p>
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
                <th scope="col" className={cn(th, "hidden xl:table-cell")}>
                  Work schedule
                </th>
                <th scope="col" className={cn(th, "hidden lg:table-cell")}>
                  Date of joining
                </th>
                <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                  Status
                </th>
                <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                  Tracker
                </th>
              </tr>
            </thead>
            <tbody>
              {current.map((e) => (
                <tr key={e.id} className={tr} data-employee={e.id}>
                  <th
                    scope="row"
                    className={cn(
                      td,
                      "text-left font-normal max-sm:w-full max-sm:max-w-0 sm:max-w-64",
                    )}
                  >
                    <EmployeeIdentity
                      employee={e}
                      size={36}
                      secondary={e.pilot ? `${e.jobTitle} · Pilot participant` : e.jobTitle}
                    />
                    <div className="mt-1 flex flex-wrap items-center gap-2 sm:hidden">
                      <EmploymentPill status={e.employmentStatus} />
                      {trackerButton(e)}
                    </div>
                  </th>
                  <td className={cn(td, "hidden text-muted-foreground md:table-cell")}>
                    {deptName(e.departmentId)}
                  </td>
                  <td className={cn(td, "hidden text-muted-foreground xl:table-cell")}>
                    {e.schedule || "Not recorded"}
                  </td>
                  <td
                    className={cn(
                      td,
                      "hidden whitespace-nowrap text-muted-foreground tnum lg:table-cell",
                    )}
                  >
                    {formatDate(e.joinedOn)}
                  </td>
                  <td className={cn(td, "hidden sm:table-cell")}>
                    <EmploymentPill status={e.employmentStatus} />
                  </td>
                  <td className={cn(td, "hidden sm:table-cell")}>{trackerButton(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </section>
    </div>
  );
}
