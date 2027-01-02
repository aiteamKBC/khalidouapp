import { useAdminText } from "@/i18n/admin-text";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { History, Images } from "lucide-react";

import {
  getDailyAttendance,
  getEmployeeAttendanceRange,
  getEmployeeAttendanceTimelines,
  type DailyAttendance,
} from "@/api/attendance";
import { AttendanceStatusBadges } from "@/components/attendance/attendance-status-badges";
import { WorkdayActivityBar, WorkdayTimeline } from "@/components/workday-timeline";
import { CorrectAttendanceButton } from "@/components/attendance/attendance-correction-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatAttendanceStart,
  formatClock,
  formatDurationSeconds as formatDuration,
  formatSessionStatus,
  parseIsoDate,
} from "@/lib/format";
import type { WorkdayTimeline as WorkdayTimelineData } from "@/types";

type EmployeeAttendanceHistoryDialogProps = {
  employeeId: string | null;
  employeeName?: string;
  startDate: string;
  endDate: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function localDateKey(date = new Date()) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export function EmployeeAttendanceHistoryDialog({
  employeeId,
  employeeName,
  startDate,
  endDate,
  open,
  onOpenChange,
}: EmployeeAttendanceHistoryDialogProps) {
  const tx = useAdminText();
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const currentDay = localDateKey();
  const history = useQuery({
    queryKey: ["attendance-employee-history", employeeId, startDate, endDate],
    queryFn: ({ signal }) => getEmployeeAttendanceRange(employeeId!, startDate, endDate, signal),
    enabled: open && Boolean(employeeId),
    staleTime: 5 * 60_000,
    placeholderData: (previous) => previous,
  });
  // Bars load after the ledger so the table appears without waiting for them.
  const timelines = useQuery({
    queryKey: ["attendance-employee-history-timelines", employeeId, startDate, endDate],
    queryFn: ({ signal }) =>
      getEmployeeAttendanceTimelines(employeeId!, startDate, endDate, signal),
    enabled: open && Boolean(employeeId) && history.isSuccess,
    staleTime: 5 * 60_000,
    placeholderData: (previous) => previous,
  });
  const dayDetail = useQuery({
    queryKey: ["attendance-employee-history-day", employeeId, selectedDay],
    queryFn: ({ signal }) => getDailyAttendance(employeeId!, selectedDay!, signal),
    enabled: open && Boolean(employeeId) && Boolean(selectedDay),
    staleTime: selectedDay === currentDay ? 30_000 : 5 * 60_000,
    refetchInterval: open && selectedDay === currentDay ? 60_000 : false,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const rows = history.data?.rows ?? [];

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSelectedDay(null);
          onOpenChange(nextOpen);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-7xl overflow-y-auto">
          <DialogHeader>
            <div className="flex flex-wrap items-start justify-between gap-3 pr-7">
              <div>
                <DialogTitle>
                  {employeeName ?? history.data?.employeeName ?? tx("Attendance history")}
                </DialogTitle>
                <DialogDescription>
                  {tx("Daily attendance from")} {startDate} {tx("through")} {endDate}
                  {tx(". Select a date to inspect its full timeline.")}
                </DialogDescription>
              </div>
              {employeeId && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" asChild>
                    <Link to="/screenshots" search={{ employeeId, startDate, endDate }}>
                      <Images className="mr-1 h-4 w-4" />
                      {tx("Period screenshots")}
                    </Link>
                  </Button>
                  <Button type="button" variant="outline" size="sm" asChild>
                    <Link to="/history" search={{ employeeId, day: endDate }}>
                      <History className="mr-1 h-4 w-4" />
                      {tx("End-day app & site history")}
                    </Link>
                  </Button>
                </div>
              )}
            </div>
          </DialogHeader>

          {history.isLoading ? (
            <div className="h-64 animate-pulse rounded-xl bg-muted" />
          ) : history.isError ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive">
              {tx("Attendance history could not be loaded.")}
            </div>
          ) : history.data ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <MiniMetric
                  label={tx("Scheduled days")}
                  value={String(history.data.summary.scheduledDays)}
                />
                <MiniMetric
                  label={tx("Worked days")}
                  value={String(history.data.summary.workedDays)}
                />
                <MiniMetric
                  label={tx("Leave days")}
                  value={String(history.data.summary.leaveDays)}
                />
                <MiniMetric
                  label={tx("Recorded overtime")}
                  value={formatDuration(history.data.summary.approvedOvertimeSeconds)}
                />
                <MiniMetric
                  label={tx("Screenshots")}
                  value={String(history.data.summary.screenshots)}
                />
              </div>

              <div className="overflow-hidden rounded-xl border [&>div]:max-h-[54vh] [&>div]:overflow-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-20 bg-card shadow-sm [&_th]:bg-card">
                    <TableRow>
                      <TableHead>{tx("Date")}</TableHead>
                      <TableHead>{tx("Schedule")}</TableHead>
                      <TableHead>{tx("First / last / sign-out")}</TableHead>
                      <TableHead>{tx("Normal")}</TableHead>
                      <TableHead>{tx("Idle")}</TableHead>
                      <TableHead>{tx("Late")}</TableHead>
                      <TableHead>{tx("Payable")}</TableHead>
                      <TableHead>{tx("Extra / overtime")}</TableHead>
                      <TableHead>{tx("Status")}</TableHead>
                      <TableHead className="text-right">{tx("Evidence")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <AttendanceDayRow
                        key={row.id}
                        row={row}
                        timeline={timelines.data?.[row.date]}
                        timelineLoading={timelines.isLoading}
                        onSelectDay={setSelectedDay}
                      />
                    ))}
                    {rows.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={10} className="py-10 text-center text-muted-foreground">
                          {tx("No attendance days were found in this period.")}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedDay)}
        onOpenChange={(nextOpen) => !nextOpen && setSelectedDay(null)}
      >
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <div className="flex flex-wrap items-start justify-between gap-3 pr-7">
              <div>
                <DialogTitle>
                  {employeeName ?? history.data?.employeeName ?? tx("Attendance detail")} ·{" "}
                  {selectedDay}
                </DialogTitle>
                <DialogDescription>
                  {tx("Full tracked activity, idle, breaks, extra work and overtime for this day.")}
                </DialogDescription>
              </div>
              {employeeId && selectedDay && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" asChild>
                    <Link to="/screenshots" search={{ employeeId, day: selectedDay }}>
                      <Images className="mr-1 h-4 w-4" />
                      {tx("Day screenshots")}
                    </Link>
                  </Button>
                  <Button type="button" variant="outline" size="sm" asChild>
                    <Link to="/history" search={{ employeeId, day: selectedDay }}>
                      <History className="mr-1 h-4 w-4" />
                      {tx("App & site history")}
                    </Link>
                  </Button>
                </div>
              )}
            </div>
          </DialogHeader>

          {dayDetail.isLoading ? (
            <div className="h-64 animate-pulse rounded-xl bg-muted" />
          ) : dayDetail.isError ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive">
              {tx("Attendance detail could not be loaded.")}
            </div>
          ) : dayDetail.data ? (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                <MiniMetric
                  label={tx("Started")}
                  value={tx.time(
                    formatAttendanceStart(
                      dayDetail.data.actualFirstActivityAt,
                      dayDetail.data.timezone,
                      dayDetail.data.continuedFromPreviousDay,
                      dayDetail.data.continuedSessionStartedAt,
                    ),
                  )}
                />
                <MiniMetric
                  label={tx("Last activity")}
                  value={tx.time(
                    formatClock(
                      dayDetail.data.actualLastActivityAt,
                      dayDetail.data.timezone,
                      dayDetail.data.date,
                    ),
                  )}
                />
                <MiniMetric
                  label={tx("Session")}
                  value={tx.time(
                    formatSessionStatus(
                      dayDetail.data.isRunning,
                      dayDetail.data.actualSignOutAt,
                      dayDetail.data.timezone,
                      dayDetail.data.date,
                    ),
                  )}
                />
                <MiniMetric
                  label={tx("Normal")}
                  value={formatDuration(dayDetail.data.normalWorkedSeconds)}
                />
                <MiniMetric
                  label={tx("Recorded idle")}
                  value={formatDuration(dayDetail.data.recordedIdleSeconds)}
                />
                <MiniMetric
                  label={tx("Paid idle grace")}
                  value={formatDuration(dayDetail.data.paidIdleGraceSeconds)}
                />
                <MiniMetric
                  label={tx("Deductible idle")}
                  value={formatDuration(dayDetail.data.idleSeconds)}
                />
                <MiniMetric
                  label={tx("Paid breaks")}
                  value={formatDuration(dayDetail.data.paidBreakSeconds)}
                />
                <MiniMetric
                  label={tx("Unpaid breaks")}
                  value={formatDuration(dayDetail.data.unpaidBreakSeconds)}
                />
                <MiniMetric
                  label={tx("Before shift")}
                  value={formatDuration(dayDetail.data.preShiftExtraSeconds)}
                />
                <MiniMetric
                  label={tx("After shift")}
                  value={formatDuration(dayDetail.data.postShiftExtraSeconds)}
                />
                <MiniMetric
                  label={tx("Overtime")}
                  value={formatDuration(dayDetail.data.recordedOvertimeSeconds)}
                />
                <MiniMetric
                  label={tx("Payable")}
                  value={formatDuration(dayDetail.data.totalPayableSeconds)}
                />
              </div>
              <WorkdayTimeline
                timeline={dayDetail.data.timeline}
                financials={{
                  paidLateAllowanceSeconds: dayDetail.data.paidLateAllowanceSeconds,
                  deductibleLateSeconds: dayDetail.data.deductibleLateSeconds,
                  approvedDelayedBreakSeconds: dayDetail.data.approvedDelayedBreakSeconds,
                  approvedMeetingSeconds: dayDetail.data.approvedMeetingSeconds,
                  pendingMeetingSeconds: dayDetail.data.pendingMeetingSeconds,
                }}
              />
              <div className="flex items-center justify-between gap-2">
                {dayDetail.data.attendanceCorrection ? (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                    {tx("Attendance corrected")}
                  </span>
                ) : (
                  <span />
                )}
                <CorrectAttendanceButton
                  employeeId={dayDetail.data.employeeId}
                  workDate={dayDetail.data.date}
                  attendance={dayDetail.data}
                  onSaved={async () => {
                    await dayDetail.refetch();
                  }}
                />
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function weekdayName(isoDate: string) {
  return parseIsoDate(isoDate)?.toLocaleDateString("en-US", { weekday: "long" }) ?? "";
}

function AttendanceDayRow({
  row,
  timeline,
  timelineLoading,
  onSelectDay,
}: {
  row: DailyAttendance;
  timeline?: WorkdayTimelineData;
  timelineLoading: boolean;
  onSelectDay: (day: string) => void;
}) {
  const tx = useAdminText();
  const hasActivity = Boolean(timeline && timeline.intervals.length > 0);
  const showTimelineRow = hasActivity || (timelineLoading && Boolean(row.actualFirstActivityAt));
  const overtimeNotes = [
    row.status === "worked_off_day" ? "Extra day" : null,
    row.approvedOvertimeSeconds > 0
      ? `${formatDuration(row.approvedOvertimeSeconds)} approved`
      : null,
    row.unapprovedOvertimeSeconds > 0
      ? `${formatDuration(row.unapprovedOvertimeSeconds)} pending`
      : null,
  ].filter(Boolean);

  return (
    <>
      <TableRow className={showTimelineRow ? "border-b-0" : undefined}>
        <TableCell className="whitespace-nowrap font-semibold">
          <button
            type="button"
            className="rounded text-start text-info underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onSelectDay(row.date)}
          >
            {row.date}
          </button>
          <span className="block text-[11px] font-medium text-muted-foreground">
            {weekdayName(row.date)}
          </span>
        </TableCell>
        <TableCell className="whitespace-nowrap text-xs">
          {tx.time(formatClock(row.scheduledStartAt, row.timezone))} –{" "}
          {tx.time(formatClock(row.scheduledEndAt, row.timezone))}
        </TableCell>
        <TableCell className="whitespace-nowrap text-xs">
          {tx("Started")}{" "}
          {tx.time(
            formatAttendanceStart(
              row.actualFirstActivityAt,
              row.timezone,
              row.continuedFromPreviousDay,
              row.continuedSessionStartedAt,
            ),
          )}{" "}
          {tx("· Last activity")}{" "}
          {tx.time(formatClock(row.actualLastActivityAt, row.timezone, row.date))}
          <span
            className={`block text-[10px] ${
              row.isRunning ? "font-semibold text-emerald-700" : "text-muted-foreground"
            }`}
          >
            {tx.time(
              formatSessionStatus(row.isRunning, row.actualSignOutAt, row.timezone, row.date),
            )}
          </span>
        </TableCell>
        <TableCell>{formatDuration(row.normalWorkedSeconds)}</TableCell>
        <TableCell>
          {formatDuration(row.recordedIdleSeconds)}
          <span className="block text-[10px] text-muted-foreground">
            {formatDuration(row.idleSeconds)} {tx("deductible")}
          </span>
        </TableCell>
        <TableCell>
          {formatDuration(row.deductibleLateSeconds)}
          <span className="block text-[10px] text-muted-foreground">
            {formatDuration(row.rawLateSeconds)} {tx("raw")}
          </span>
        </TableCell>
        <TableCell className="font-semibold">{formatDuration(row.totalPayableSeconds)}</TableCell>
        <TableCell className="whitespace-nowrap">
          <span
            className={
              row.recordedOvertimeSeconds > 0 ? "font-semibold text-info" : "text-muted-foreground"
            }
          >
            {formatDuration(row.recordedOvertimeSeconds)}
          </span>
          <span className="block text-[10px] text-muted-foreground">
            {overtimeNotes.length ? overtimeNotes.join(" · ") : tx("No extra time")}
          </span>
        </TableCell>
        <TableCell>
          <AttendanceStatusBadges
            status={row.status}
            deductibleLateSeconds={row.deductibleLateSeconds}
            earlyLeaveSeconds={row.earlyLeaveSeconds}
          />
        </TableCell>
        <TableCell className="text-right">
          <Button type="button" size="sm" variant="outline" asChild>
            <Link to="/screenshots" search={{ employeeId: row.employeeId, day: row.date }}>
              <Images className="mr-1 h-4 w-4" />
              {row.screenshotCount} {tx("screenshots")}
            </Link>
          </Button>
        </TableCell>
      </TableRow>
      {showTimelineRow && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={10} className="pb-3 pt-0">
            {timeline && hasActivity ? (
              <div className="flex items-center gap-3">
                <span className="w-12 shrink-0 font-mono text-[11px] text-muted-foreground">
                  {tx.time(formatClock(timeline.intervals[0].startedAt, timeline.timezone))}
                </span>
                <WorkdayActivityBar timeline={timeline} className="h-3 flex-1" />
                <span className="w-12 shrink-0 text-right font-mono text-[11px] text-muted-foreground">
                  {timeline.intervals.at(-1)?.endedAt
                    ? tx.time(formatClock(timeline.intervals.at(-1)?.endedAt, timeline.timezone))
                    : tx("Now")}
                </span>
              </div>
            ) : (
              <div className="mx-[60px] h-3 animate-pulse rounded-sm bg-muted" />
            )}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-muted/20 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono-numeric text-lg font-extrabold">{value}</p>
    </div>
  );
}
