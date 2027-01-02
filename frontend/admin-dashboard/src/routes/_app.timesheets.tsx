import { useAdminText } from "@/i18n/admin-text";
import { reportingPeriod } from "@/lib/reporting-period";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Camera,
  Clock3,
  Coffee,
  Download,
  RefreshCw,
  TimerReset,
} from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/admin/tabs";
import { StatusBadge } from "@/components/admin/status-badge";
import { WorkdayTimeline } from "@/components/workday-timeline";
import { getDailyAttendance } from "@/api/attendance";
import { retryTransientRequest } from "@/api/client";
import { useTimesheetPageData } from "@/features/timesheets/queries/useTimesheetPageData";
import {
  summarizeTimesheets,
  timesheetBreakdown,
  timesheetDurations,
} from "@/features/timesheets/model/timesheet-totals";
import { useAuth } from "@/lib/auth";
import {
  downloadCSV,
  formatClock,
  formatMinutes,
  formatRelative,
  formatDurationSeconds,
} from "@/lib/format";
import { paginateRows } from "@/lib/timesheet-pagination";
import type { LucideIcon } from "lucide-react";
import type { Timesheet } from "@/types";

export const Route = createFileRoute("/_app/timesheets")({
  component: TimesheetsPage,
});

function TimesheetsPage() {
  const tx = useAdminText();
  const { scopedTeamIds } = useAuth();
  const scope = scopedTeamIds();
  const [view, setView] = useState<"daily" | "weekly" | "monthly">("daily");
  const [date, setDate] = useState(todayDateValue);
  const [teamId, setTeamId] = useState("all");
  const [empId, setEmpId] = useState("all");
  const [page, setPage] = useState(0);
  const [selectedTimeline, setSelectedTimeline] = useState<Timesheet | null>(null);
  const perPage = 50;
  const isCurrentPeriod = selectedPeriodIncludesToday(view, date);

  const {
    employees: emps,
    teams,
    timesheets: ts,
  } = useTimesheetPageData({
    scope,
    teamId,
    view,
    date,
    currentPeriod: isCurrentPeriod,
  });
  const totalsAvailable = ts.isSuccess;

  const filtered = useMemo(
    () =>
      (ts.data ?? []).filter((t) => {
        if (teamId !== "all" && t.teamId !== teamId) return false;
        if (empId !== "all" && t.employeeId !== empId) return false;
        return true;
      }),
    [ts.data, teamId, empId],
  );

  const pagination = useMemo(() => paginateRows(filtered, page, perPage), [filtered, page]);
  const employeeNameById = useMemo(
    () => new Map((emps.data ?? []).map((employee) => [employee.id, employee.name])),
    [emps.data],
  );
  const teamNameById = useMemo(
    () => new Map((teams.data ?? []).map((team) => [team.id, team.name])),
    [teams.data],
  );
  const totals = useMemo(() => summarizeTimesheets(filtered), [filtered]);
  const empName = (id: string, fallback?: string) => fallback ?? employeeNameById.get(id) ?? id;
  const teamName = (id: string) => (id ? (teamNameById.get(id) ?? id) : "Unassigned");

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("Timesheets")}
        description={tx("Daily and weekly time-tracked records per employee.")}
        actions={
          <Button
            variant="outline"
            disabled={!totalsAvailable || ts.isFetching}
            onClick={() =>
              downloadCSV(
                "timesheets.csv",
                filtered.map((t) => {
                  const duration = timesheetDurations(t);
                  return {
                    date: t.date,
                    employee: empName(t.employeeId, t.employeeName),
                    team: teamName(t.teamId),
                    total_minutes: (t.totalSeconds ?? t.totalMinutes * 60) / 60,
                    regular_work_minutes: duration.regular / 60,
                    overtime_minutes: duration.overtime / 60,
                    observed_span_minutes: duration.observedSpan / 60,
                    untracked_minutes: duration.untracked / 60,
                    active_minutes: duration.active / 60,
                    recorded_idle_minutes: duration.idle / 60,
                    shift_idle_minutes: t.accountableIdleMinutes,
                    manual_adjustment_minutes: t.adjustmentMinutes,
                    deleted_screenshot_minutes: t.deductedMinutes,
                    points: t.points,
                    screenshots: t.screenshotCount,
                    status: t.status,
                    leave_type: t.leaveType ?? "",
                  };
                }),
              )
            }
          >
            <Download className="h-4 w-4 mr-2" />
            {tx("Export CSV")}
          </Button>
        }
      />

      <Card className="p-4 mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Tabs
            value={view}
            onValueChange={(v) => {
              setView(v as "daily" | "weekly" | "monthly");
              setPage(0);
            }}
          >
            <TabsList>
              <TabsTrigger value="daily">{tx("Daily")}</TabsTrigger>
              <TabsTrigger value="weekly">{tx("Weekly")}</TabsTrigger>
              <TabsTrigger value="monthly">{tx("Monthly")}</TabsTrigger>
            </TabsList>
          </Tabs>
          <DateInput
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setPage(0);
            }}
          />
          <Select
            value={teamId}
            onValueChange={(value) => {
              setTeamId(value);
              setEmpId("all");
              setPage(0);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={tx("Team")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All teams")}</SelectItem>
              {(teams.data ?? []).map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={empId}
            onValueChange={(value) => {
              setEmpId(value);
              setPage(0);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={tx("Employee")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All employees")}</SelectItem>
              {(emps.data ?? []).map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            onClick={() => {
              setDate(todayDateValue());
              setTeamId("all");
              setEmpId("all");
              setPage(0);
            }}
          >
            {tx("Reset")}
          </Button>
        </div>
        {(teams.isError || emps.isError) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs">
            <span className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-4 w-4" />
              {tx("Some filter options could not be loaded.")}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                if (teams.isError) void teams.refetch();
                if (emps.isError) void emps.refetch();
              }}
            >
              {tx("Retry filters")}
            </Button>
          </div>
        )}
        {(teams.isFetching || emps.isFetching) && !teams.isPending && !emps.isPending && (
          <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            {tx("Refreshing filter options…")}
          </p>
        )}
      </Card>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <TimesheetMetric
          icon={Clock3}
          label={tx("Regular work")}
          value={totalsAvailable ? tx.time(formatDurationSeconds(totals.regular)) : "—"}
          tone="green"
        />
        <TimesheetMetric
          icon={TimerReset}
          label={tx("Overtime")}
          value={totalsAvailable ? tx.time(formatDurationSeconds(totals.overtime)) : "—"}
          tone="fuchsia"
        />
        <TimesheetMetric
          icon={Coffee}
          label={tx("Recorded idle")}
          value={totalsAvailable ? tx.time(formatDurationSeconds(totals.idle)) : "—"}
          tone="amber"
        />
        <TimesheetMetric
          icon={AlertTriangle}
          label={tx("Untracked gaps")}
          value={totalsAvailable ? tx.time(formatDurationSeconds(totals.untracked)) : "—"}
        />
        <TimesheetMetric
          icon={Camera}
          label={tx("Screenshots")}
          value={totalsAvailable ? totals.screenshots : "—"}
        />
      </div>

      <Card className="mb-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <p className="text-sm font-extrabold">
            {ts.isPending
              ? tx("Loading selected period…")
              : ts.isError && !ts.data
                ? tx("Records unavailable")
                : `${filtered.length} ${filtered.length === 1 ? tx("record") : tx("records")}`}
          </p>
          {ts.isFetching && !ts.isPending && (
            <span className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              {tx("Updating timesheets…")}
            </span>
          )}
        </div>
        {ts.isError && ts.data && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive">
            <span>{tx("Latest refresh failed. Previously loaded records are still shown.")}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void ts.refetch()}>
              {tx("Retry")}
            </Button>
          </div>
        )}
        <div className="divide-y divide-border">
          {ts.isPending ? (
            Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="p-4">
                <div className="h-16 animate-pulse rounded-2xl bg-muted" />
              </div>
            ))
          ) : ts.isError && !ts.data ? (
            <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
              <AlertTriangle className="h-8 w-8 text-destructive" />
              <div>
                <p className="text-sm font-extrabold">{tx("Timesheets could not be loaded")}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {tx("Check the connection and try this section again.")}
                </p>
              </div>
              <Button type="button" variant="outline" onClick={() => void ts.refetch()}>
                {tx("Retry")}
              </Button>
            </div>
          ) : (
            pagination.rows.map((t) => {
              const duration = timesheetDurations(t);
              const breakdown = timesheetBreakdown(t);
              return (
                <div
                  key={t.id}
                  className="grid gap-4 p-4 transition hover:bg-muted/40 lg:grid-cols-[minmax(0,1.25fr)_minmax(260px,1fr)_auto]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold">
                      {empName(t.employeeId, t.employeeName)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {teamName(t.teamId)} · {t.date}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t.status === "approved_leave" ? (
                        t.leaveType ? (
                          tx("Approved {0} leave", t.leaveType.replaceAll("_", " "))
                        ) : (
                          tx("Approved leave")
                        )
                      ) : t.status === "missing" ? (
                        tx("No time recorded")
                      ) : (
                        <>
                          {tx("First start")} {tx.time(formatClock(t.startTime))} ·{" "}
                          {t.endTime
                            ? tx("Last end {0}", tx.time(formatClock(t.endTime)))
                            : t.status === "idle"
                              ? tx("Idle — agent still online")
                              : t.status === "locked"
                                ? tx("Screen locked — agent still online")
                                : t.status === "sleeping"
                                  ? tx("Device sleeping — agent still online")
                                  : tx("Open working session")}
                          {t.sessionCount > 1
                            ? " " + tx("· {0} separate sessions", t.sessionCount)
                            : ""}
                        </>
                      )}
                    </p>
                    {!["complete", "missing", "approved_leave"].includes(t.status) &&
                      t.lastSignalAt && (
                        <p className="mt-1 text-[11px] font-semibold text-muted-foreground">
                          {tx("Last device sync")} {tx.time(formatRelative(t.lastSignalAt))}
                        </p>
                      )}
                  </div>

                  <div>
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="font-bold text-muted-foreground">
                        {tx("Observed span (work + idle)")}
                      </span>
                      <span className="font-mono-numeric font-extrabold">
                        {tx.time(formatDurationSeconds(duration.observedSpan))}
                      </span>
                    </div>
                    <div className="flex h-3 overflow-hidden rounded-full bg-muted">
                      <span className="bg-success" style={{ width: `${breakdown.regular}%` }} />
                      <span
                        className="bg-fuchsia-500 dark:bg-pink-400"
                        style={{ width: `${breakdown.overtime}%` }}
                      />
                      <span className="bg-warning" style={{ width: `${breakdown.idle}%` }} />
                      <span
                        className="bg-destructive/35"
                        style={{ width: `${breakdown.untracked}%` }}
                      />
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground sm:grid-cols-6">
                      <span>
                        {tx("Regular")} {tx.time(formatDurationSeconds(duration.regular))}
                      </span>
                      <span className="font-semibold text-fuchsia-700 dark:text-pink-300">
                        {tx("Overtime")} {tx.time(formatDurationSeconds(duration.overtime))}
                      </span>
                      <span>
                        {tx("Recorded idle")} {tx.time(formatDurationSeconds(duration.idle))}
                      </span>
                      <span>
                        {tx("Untracked")} {tx.time(formatDurationSeconds(duration.untracked))}
                      </span>
                      <span>
                        {tx("Shift idle")} {tx.time(formatMinutes(t.accountableIdleMinutes))}
                      </span>
                      <span>
                        {tx("Manual")} {tx.time(formatMinutes(t.adjustmentMinutes))}
                      </span>
                    </div>
                    {t.financialPolicyActive && (
                      <p className="mt-2 text-[11px] font-semibold text-muted-foreground">
                        {tx("Paid break")} {tx.time(formatMinutes(t.paidBreakMinutes))}{" "}
                        {tx("· Late allowance")}{" "}
                        {tx.time(formatMinutes(t.paidLateAllowanceMinutes))} {tx("· Delayed break")}{" "}
                        {tx.time(formatMinutes(t.delayedBreakMinutes))} {tx("· Approved meeting")}{" "}
                        {tx.time(formatMinutes(t.approvedMeetingMinutes))}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                    {(t.financialPolicyActive || t.payableMinutes > 0) && (
                      <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
                        {tx("Payable")} {tx.time(formatMinutes(t.payableMinutes))}
                      </span>
                    )}
                    {t.pendingMeetingMinutes > 0 && (
                      <span className="rounded-full bg-warning/10 px-2.5 py-1 text-xs font-bold text-warning-foreground">
                        {tx("Meeting pending")} {tx.time(formatMinutes(t.pendingMeetingMinutes))}
                      </span>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedTimeline(t)}
                    >
                      <Activity className="mr-1 h-3.5 w-3.5" />
                      {tx("Timeline")}
                    </Button>
                    <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">
                      {t.screenshotCount} {tx("shots")}
                    </span>
                    <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">
                      {t.points.toFixed(2)} {tx("pts")}
                    </span>
                    <StatusBadge status={t.status} />
                  </div>
                </div>
              );
            })
          )}
          {!ts.isPending && !ts.isError && pagination.rows.length === 0 && (
            <div className="py-12 text-center text-sm text-muted-foreground">
              {tx("No timesheets match these filters.")}
            </div>
          )}
        </div>
        {!ts.isPending && !ts.isError && filtered.length > 0 && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm">
            <span className="text-muted-foreground">
              {tx("Showing")} {pagination.start + 1}–{pagination.end} {tx("of")} {filtered.length}{" "}
              {tx("records · Page")} {pagination.page + 1} {tx("of")} {pagination.totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={pagination.page === 0}
                onClick={() => setPage(pagination.page - 1)}
              >
                {tx("Previous")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={pagination.page + 1 >= pagination.totalPages}
                onClick={() => setPage(pagination.page + 1)}
              >
                {tx("Next")}
              </Button>
            </div>
          </div>
        )}
      </Card>

      <TimesheetTimelineDialog
        timesheet={selectedTimeline}
        employeeName={
          selectedTimeline
            ? empName(selectedTimeline.employeeId, selectedTimeline.employeeName)
            : undefined
        }
        onOpenChange={(open) => {
          if (!open) {
            setSelectedTimeline(null);
            void ts.refetch();
          }
        }}
      />
    </div>
  );
}

function todayDateValue() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function selectedPeriodIncludesToday(view: "daily" | "weekly" | "monthly", selectedDate: string) {
  const selected = parseLocalDate(selectedDate);
  const today = parseLocalDate(todayDateValue());
  if (!selected || !today) return false;

  if (view === "monthly") {
    return reportingPeriod(selectedDate).start === reportingPeriod(todayDateValue()).start;
  }
  if (view === "weekly") {
    return startOfLocalWeek(selected).getTime() === startOfLocalWeek(today).getTime();
  }
  return selected.getTime() === today.getTime();
}

function parseLocalDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function startOfLocalWeek(value: Date) {
  const start = new Date(value);
  const mondayOffset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - mondayOffset);
  start.setHours(0, 0, 0, 0);
  return start;
}

function TimesheetMetric({
  icon: Icon,
  label,
  value,
  tone = "default",
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  tone?: "default" | "green" | "amber" | "fuchsia";
}) {
  const toneClass = {
    default: "bg-primary/10 text-primary",
    green: "bg-success/10 text-success",
    amber: "bg-warning/20 text-warning-foreground",
    fuchsia: "bg-fuchsia-500/15 text-fuchsia-700 dark:text-pink-300",
  }[tone];

  return (
    <Card className="p-5">
      <div className="flex min-h-[96px] flex-col items-center justify-center gap-3 text-center">
        <span className={`grid h-11 w-11 place-items-center rounded-2xl ${toneClass}`}>
          <Icon className="h-5 w-5" />
        </span>
        <div>
          <p className="font-mono-numeric text-3xl font-extrabold leading-none">{value}</p>
          <p className="mt-2 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
        </div>
      </div>
    </Card>
  );
}

function TimesheetTimelineDialog({
  timesheet,
  employeeName,
  onOpenChange,
}: {
  timesheet: Timesheet | null;
  employeeName?: string;
  onOpenChange: (open: boolean) => void;
}) {
  const tx = useAdminText();
  const isCurrentDay = timesheet?.date === todayDateValue();
  const detail = useQuery({
    queryKey: ["timesheet-timeline", timesheet?.employeeId, timesheet?.date],
    queryFn: ({ signal }) => getDailyAttendance(timesheet!.employeeId, timesheet!.date, signal),
    enabled: Boolean(timesheet),
    staleTime: isCurrentDay ? 30_000 : 5 * 60_000,
    refetchInterval: timesheet && isCurrentDay ? 60_000 : false,
    refetchIntervalInBackground: false,
  });

  return (
    <Dialog open={Boolean(timesheet)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {employeeName ?? tx("Employee")} · {timesheet?.date}
          </DialogTitle>
          <DialogDescription>
            {tx("Workday timeline with regular work and overtime shown as separate totals.")}
          </DialogDescription>
        </DialogHeader>

        {detail.isLoading ? (
          <div className="h-64 animate-pulse rounded-xl bg-muted" />
        ) : detail.isError ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive">
            {tx("This workday timeline could not be loaded.")}
          </div>
        ) : (
          <WorkdayTimeline timeline={detail.data?.timeline} />
        )}
      </DialogContent>
    </Dialog>
  );
}
