import { useAdminText } from "@/i18n/admin-text";
import { reportingMonth, reportingMonthBounds } from "@/lib/reporting-period";
import { validRange } from "@/features/cycle-review/model/ledger";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  CalendarDays,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Filter,
  Lock,
  MoreHorizontal,
  Images,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import {
  listEmployees,
  getWorkProfile,
  updateWorkProfile,
  type WorkProfileInput,
} from "@/api/employees";
import {
  addPayrollAdjustment,
  createScheduleOverride,
  downloadPayroll,
  getPayrollEntry,
  getPayrollExceptions,
  getPayrollSheet,
  getPayrollSettings,
  removePayrollAdjustment,
  updatePayrollEntry,
  updatePayrollRunStatus,
  updatePayrollSettings,
  type PayrollFilters,
  type PayrollSettings,
  type PayrollEntry,
  type PayrollEntryUpdate,
} from "@/api/payroll";
import {
  getDailyAttendance,
  getEmployeeAttendanceRange,
  type DailyAttendance,
} from "@/api/attendance";
import { useAuth } from "@/lib/auth";
import { useCompanyBreaks } from "@/features/breaks/queries/company-breaks";
import { BreakDefaultsStatus } from "@/features/breaks/components/BreakDefaultsStatus";
import type { FixedBreak } from "@/lib/break-rules";
import {
  formatAttendanceStart,
  formatClock as attendanceClock,
  formatMinutes,
  formatSessionStatus,
} from "@/lib/format";
import { WorkdayTimeline } from "@/components/workday-timeline";
import { AttendanceStatusBadges } from "@/components/attendance/attendance-status-badges";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/admin/status-badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/admin/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";

export const Route = createFileRoute("/_app/payroll")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { employeeId?: string; month?: string; start?: string; end?: string } => ({
    start:
      typeof search.start === "string" && /^\d{4}-\d\d-\d\d$/.test(search.start)
        ? search.start
        : undefined,
    end:
      typeof search.end === "string" && /^\d{4}-\d\d-\d\d$/.test(search.end)
        ? search.end
        : undefined,
    employeeId:
      typeof search.employeeId === "string" && search.employeeId ? search.employeeId : undefined,
    month:
      typeof search.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month)
        ? search.month
        : undefined,
  }),
  component: PayrollPage,
});

const currentMonth = reportingMonth();

function PayrollPage() {
  const tx = useAdminText();
  const search = Route.useSearch();
  const { scopedTeamIds, can } = useAuth();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(search.month ?? currentMonth);
  const [tab, setTab] = useState<"sheet" | "exceptions">("sheet");
  const [team, setTeam] = useState("all");
  const [status, setStatus] = useState("all");
  const [signal, setSignal] = useState("all");
  const [employeeId, setEmployeeId] = useState(search.employeeId ?? "all");
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [attendanceEmployeeId, setAttendanceEmployeeId] = useState<string | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customRange, setCustomRange] = useState(
    Boolean(search.start && search.end && validRange({ start: search.start, end: search.end })),
  );
  const [customStart, setCustomStart] = useState(search.start ?? "");
  const [customEnd, setCustomEnd] = useState(search.end ?? "");
  const [showAmounts, setShowAmounts] = useState(false);

  useEffect(() => {
    if (!showAmounts) return;
    const hide = () => setShowAmounts(false);
    const timeout = window.setTimeout(hide, 30_000);
    const onVisibilityChange = () => document.hidden && hide();
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [showAmounts]);

  const scope = scopedTeamIds();
  const employees = useQuery({
    queryKey: ["employees", scope],
    queryFn: ({ signal }) => listEmployees(scope, signal),
  });
  const filters = useMemo(
    () => ({
      month,
      start_date: customRange && customStart && customEnd ? customStart : undefined,
      end_date: customRange && customStart && customEnd ? customEnd : undefined,
      team: team === "all" ? undefined : team,
      employee_id: employeeId === "all" ? undefined : employeeId,
      status: status === "all" ? undefined : status,
      overtime_eligible: signal === "overtime" ? true : undefined,
      has_lateness: signal === "late" ? true : undefined,
      has_idle: signal === "idle" ? true : undefined,
      has_deductions: signal === "deductions" ? true : undefined,
      has_manual_adjustments: signal === "adjustments" ? true : undefined,
    }),
    [month, team, employeeId, status, signal, customRange, customStart, customEnd],
  );
  const sheet = useQuery({
    queryKey: ["payroll-sheet", scope, filters],
    queryFn: ({ signal }) => getPayrollSheet(filters, signal),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const exceptions = useQuery({
    queryKey: ["payroll-exceptions", month, filters.start_date, filters.end_date],
    queryFn: ({ signal }) =>
      getPayrollExceptions(
        month,
        {
          start_date: filters.start_date,
          end_date: filters.end_date,
        },
        signal,
      ),
    enabled: tab === "exceptions",
  });

  const statusMutation = useMutation({
    mutationFn: (next: "draft" | "approved" | "locked" | "paid") =>
      updatePayrollRunStatus(sheet.data!.run.id, next),
    onSuccess: () => {
      toast.success(tx("Payroll status updated"));
      void queryClient.invalidateQueries({ queryKey: ["payroll-sheet"] });
    },
    onError: showError,
  });
  const canManage = can("payroll.manage");
  const locked = ["locked", "paid"].includes(sheet.data?.run.status ?? "");
  const currencyTotals = Object.entries(sheet.data?.summary.currencies ?? {});
  const sheetUnavailable = sheet.isError && !sheet.data;
  const hasActiveEntryFilters =
    employeeId !== "all" || team !== "all" || status !== "all" || signal !== "all";
  const periodStart =
    sheet.data?.run.period_start ?? filters.start_date ?? reportingMonthBounds(month).start;
  const periodEnd =
    sheet.data?.run.period_end ?? filters.end_date ?? reportingMonthBounds(month).end;
  const attendanceEntry = (sheet.data?.entries ?? []).find(
    (entry) => entry.employee_id === attendanceEmployeeId,
  );

  return (
    <div className="studio-page-wide space-y-5">
      <PageHeader
        title={tx("Payroll & attendance control")}
        description={tx(
          "Review attendance signals, make payroll decisions, then approve and lock the monthly sheet.",
        )}
        actions={
          <>
            <Button
              variant={showAmounts ? "secondary" : "outline"}
              onClick={() => setShowAmounts((current) => !current)}
              aria-pressed={showAmounts}
              title={
                showAmounts ? tx("Hide all salary amounts") : tx("Reveal amounts for 30 seconds")
              }
            >
              {showAmounts ? <EyeOff className="mr-2 h-4 w-4" /> : <Eye className="mr-2 h-4 w-4" />}
              {showAmounts ? tx("Hide amounts") : tx("Show amounts")}
            </Button>
            <Button variant="outline" onClick={() => setOverrideOpen(true)} disabled={!canManage}>
              <CalendarClock className="mr-2 h-4 w-4" />
              {tx("Schedule override")}
            </Button>
            <Button variant="outline" onClick={() => setSettingsOpen(true)} disabled={!canManage}>
              <Settings2 className="mr-2 h-4 w-4" />
              {tx("Cycle settings")}
            </Button>
            <Button variant="outline" asChild>
              <Link to="/khaliduo-monitoring" search={{ start: periodStart, end: periodEnd }}>
                {tx("Attendance Overview")}
              </Link>
            </Button>
            <ExportMenu filters={filters} />
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label={tx("Employees")}
          value={sheetUnavailable ? "—" : (sheet.data?.summary.employees ?? 0)}
          icon={Users}
          hint={tx("In this payroll")}
        />
        <StatCard
          label={tx("Needs review")}
          value={sheetUnavailable ? "—" : (sheet.data?.summary.needs_review ?? 0)}
          icon={AlertTriangle}
          tone="warning"
          hint={tx("Open decisions")}
        />
        <StatCard
          label={tx("Late")}
          value={sheetUnavailable ? "—" : (sheet.data?.summary.late_employees ?? 0)}
          icon={Clock3}
          tone="destructive"
          hint={tx("After grace period")}
        />
        <StatCard
          label={tx("Overtime")}
          value={sheetUnavailable ? "—" : (sheet.data?.summary.overtime_employees ?? 0)}
          icon={CalendarClock}
          tone="info"
          hint={tx("Recorded, not auto-paid")}
        />
        <StatCard
          label={tx("Net payroll")}
          value={
            currencyTotals.length === 1
              ? privateMoney(showAmounts, currencyTotals[0][1].final, currencyTotals[0][0])
              : tx("{0} currencies", currencyTotals.length)
          }
          icon={Banknote}
          tone="success"
          hint={
            currencyTotals.length > 1
              ? currencyTotals
                  .map(([code, totals]) => privateMoney(showAmounts, totals.final, code))
                  .join(" · ")
              : tx("After decisions")
          }
        />
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/20 px-3 py-2 text-sm">
            <span className="font-semibold">
              {tx("Effective payroll period:")} {sheet.data?.run.period_start ?? "—"} →{" "}
              {sheet.data?.run.period_end ?? "—"}
            </span>
            <span className="text-muted-foreground">
              {sheet.data?.run.cycle_timezone ?? tx("Africa/Cairo")}
            </span>
          </div>
          <div className="grid gap-3 lg:grid-cols-[180px_minmax(180px,1fr)_180px_180px_auto]">
            <Field label={tx("Cycle ending month")}>
              <Input
                type="month"
                value={month}
                onChange={(event) => setMonth(event.target.value)}
              />
            </Field>
            <Field label={tx("Employee")}>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tx("All employees")}</SelectItem>
                  {(employees.data ?? []).map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={tx("Team")}>
              <Select value={team} onValueChange={setTeam}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tx("All teams")}</SelectItem>
                  {(sheet.data?.teams ?? []).map((item) => (
                    <SelectItem key={item} value={item}>
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={tx("Status")}>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tx("All statuses")}</SelectItem>
                  <SelectItem value="draft">{tx("Draft")}</SelectItem>
                  <SelectItem value="needs_review">{tx("Needs review")}</SelectItem>
                  <SelectItem value="approved">{tx("Approved")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <div className="flex items-end">
              <Button
                variant="outline"
                className="w-full"
                onClick={() => void sheet.refetch()}
                disabled={sheet.isFetching}
              >
                <RefreshCw className={`mr-2 h-4 w-4 ${sheet.isFetching ? "animate-spin" : ""}`} />
                {tx("Refresh")}
              </Button>
            </div>
          </div>
          <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-[auto_180px_180px_1fr] sm:items-end">
            <label className="flex h-10 items-center gap-2 text-sm font-semibold">
              <Checkbox
                checked={customRange}
                onCheckedChange={(value) => setCustomRange(value === true)}
              />
              {tx("Custom range")}
            </label>
            <Field label={tx("Custom start")}>
              <DateInput
                disabled={!customRange}
                value={customStart}
                onChange={(event) => setCustomStart(event.target.value)}
              />
            </Field>
            <Field label={tx("Custom end")}>
              <DateInput
                disabled={!customRange}
                value={customEnd}
                onChange={(event) => setCustomEnd(event.target.value)}
              />
            </Field>
            <p className="pb-2 text-xs text-muted-foreground">
              {tx("Leave custom range off to use the configured company cycle.")}
            </p>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
            <Filter className="h-4 w-4 text-muted-foreground" />
            {[
              ["all", "All signals"],
              ["late", "Has lateness"],
              ["idle", "Has idle"],
              ["overtime", "Overtime eligible"],
              ["deductions", "Has deductions"],
              ["adjustments", "Manual adjustments"],
            ].map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={signal === value ? "default" : "outline"}
                onClick={() => setSignal(value)}
              >
                {tx.label(label)}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      {sheet.isError && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex min-w-0 items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
              <div>
                <p className="font-semibold text-destructive">
                  {sheet.data
                    ? tx("Payroll refresh failed")
                    : tx("Payroll sheet could not be loaded")}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {sheet.error instanceof Error
                    ? sheet.error.message
                    : tx("The server did not return payroll data.")}
                  {sheet.data ? " " + tx("Previously loaded rows are still shown.") : ""}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              onClick={() => void sheet.refetch()}
              disabled={sheet.isFetching}
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${sheet.isFetching ? "animate-spin" : ""}`} />
              {tx("Retry payroll")}
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border bg-card p-1 shadow-sm">
          <Button
            size="sm"
            variant={tab === "sheet" ? "default" : "ghost"}
            onClick={() => setTab("sheet")}
          >
            <FileSpreadsheet className="mr-2 h-4 w-4" />
            {tx("Payroll sheet")}
          </Button>
          <Button
            size="sm"
            variant={tab === "exceptions" ? "default" : "ghost"}
            onClick={() => setTab("exceptions")}
          >
            <AlertTriangle className="mr-2 h-4 w-4" />
            {tx("Attendance exceptions")}
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">{tx("Run:")}</span>
          {sheet.data?.run.status && <StatusBadge status={sheet.data.run.status as never} />}
          {canManage && sheet.data && (
            <RunActions
              status={sheet.data.run.status}
              pending={statusMutation.isPending}
              onChange={(value) => statusMutation.mutate(value)}
            />
          )}
        </div>
      </div>

      {tab === "sheet" ? (
        <PayrollTable
          entries={sheet.data?.entries ?? []}
          loading={sheet.isLoading}
          error={sheetUnavailable}
          hasActiveFilters={hasActiveEntryFilters}
          onOpen={setSelectedEntryId}
          onOpenAttendance={setAttendanceEmployeeId}
          periodStart={periodStart}
          periodEnd={periodEnd}
          showAmounts={showAmounts}
        />
      ) : (
        <ExceptionsView
          data={exceptions.data ?? {}}
          loading={exceptions.isLoading}
          onOpen={setSelectedEntryId}
        />
      )}

      <PayrollReviewSheet
        entryId={selectedEntryId}
        open={Boolean(selectedEntryId)}
        onOpenChange={(open) => !open && setSelectedEntryId(null)}
        canManage={canManage && !locked}
        month={month}
        showAmounts={showAmounts}
        onToggleAmounts={() => setShowAmounts((current) => !current)}
      />
      <MonthlyAttendanceDialog
        employeeId={attendanceEmployeeId}
        employeeName={attendanceEntry?.employee_name}
        startDate={periodStart}
        endDate={periodEnd}
        open={Boolean(attendanceEmployeeId)}
        onOpenChange={(open) => !open && setAttendanceEmployeeId(null)}
      />
      <ScheduleOverrideDialog
        open={overrideOpen}
        onOpenChange={setOverrideOpen}
        employees={employees.data ?? []}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: ["payroll-sheet"] })}
      />
      <PayrollCycleDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        current={sheet.data?.settings}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: ["payroll-sheet"] })}
      />
    </div>
  );
}

function PayrollTable({
  entries,
  loading,
  error,
  hasActiveFilters,
  onOpen,
  onOpenAttendance,
  periodStart,
  periodEnd,
  showAmounts,
}: {
  entries: PayrollEntry[];
  loading: boolean;
  error: boolean;
  hasActiveFilters: boolean;
  onOpen: (id: string) => void;
  onOpenAttendance: (employeeId: string) => void;
  periodStart: string;
  periodEnd: string;
  showAmounts: boolean;
}) {
  const tx = useAdminText();
  return (
    <Card className="overflow-hidden">
      <CardHeader className="border-b bg-muted/20 py-4">
        <CardTitle className="text-base">{tx("Monthly payroll sheet")}</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="sticky start-0 z-10 min-w-[210px] bg-card">
                {tx("Employee")}
              </TableHead>
              <TableHead>{tx("Expected")}</TableHead>
              <TableHead>{tx("Worked")}</TableHead>
              <TableHead>{tx("Leave / absent")}</TableHead>
              <TableHead>{tx("Normal")}</TableHead>
              <TableHead>{tx("Payable")}</TableHead>
              <TableHead>{tx("Manual")}</TableHead>
              <TableHead>{tx("Breaks")}</TableHead>
              <TableHead>{tx("Idle")}</TableHead>
              <TableHead>{tx("Late")}</TableHead>
              <TableHead>{tx("Early leave")}</TableHead>
              <TableHead>{tx("Overtime")}</TableHead>
              <TableHead>{tx("Base")}</TableHead>
              <TableHead>{tx("Deductions")}</TableHead>
              <TableHead>{tx("Bonuses")}</TableHead>
              <TableHead>{tx("Final")}</TableHead>
              <TableHead>{tx("Status")}</TableHead>
              <TableHead className="text-right">{tx("Action")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={18} className="h-40 text-center text-muted-foreground">
                  {tx("Calculating payroll…")}
                </TableCell>
              </TableRow>
            ) : error ? (
              <TableRow>
                <TableCell colSpan={18} className="h-40 text-center text-destructive">
                  {tx("Payroll data is unavailable. Review the error above and retry.")}
                </TableCell>
              </TableRow>
            ) : entries.length === 0 ? (
              <TableRow>
                <TableCell colSpan={18} className="h-40 text-center text-muted-foreground">
                  {hasActiveFilters
                    ? tx(
                        "No employees match the current employee, team, status, or signal filters.",
                      )
                    : tx(
                        "No payroll employees are available for this period. Verify employee start dates and your access scope.",
                      )}
                </TableCell>
              </TableRow>
            ) : (
              entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="sticky start-0 z-10 bg-card">
                    <div className="font-semibold">{entry.employee_name}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {entry.team || tx("No team")} · {entry.job_title || tx("No job title")}
                    </div>
                  </TableCell>
                  <TimeCell
                    seconds={entry.expected_seconds}
                    note={tx("{0} scheduled days", entry.expected_work_days)}
                  />
                  <TimeCell
                    seconds={entry.worked_seconds}
                    note={tx("{0} worked days", entry.worked_days)}
                  />
                  <TableCell className="whitespace-nowrap">
                    <div className="font-semibold">
                      {entry.leave_days} {tx("leave")}
                    </div>
                    <div
                      className={
                        entry.absence_days
                          ? "text-xs text-destructive"
                          : "text-xs text-muted-foreground"
                      }
                    >
                      {entry.absence_days} {tx("absent")}
                    </div>
                  </TableCell>
                  <TimeCell seconds={entry.normal_seconds} />
                  <TimeCell seconds={entry.total_payable_seconds} />
                  <TimeCell
                    seconds={entry.approved_manual_seconds}
                    note={
                      entry.pending_manual_seconds
                        ? tx("{0} pending", tx.time(shortTime(entry.pending_manual_seconds)))
                        : undefined
                    }
                    warning={entry.pending_manual_seconds > 0}
                  />
                  <TimeCell
                    seconds={entry.paid_break_seconds}
                    note={tx("{0} unpaid", tx.time(shortTime(entry.unpaid_break_seconds)))}
                  />
                  <TimeCell seconds={entry.idle_seconds} warning={entry.idle_seconds > 0} />
                  <TableCell
                    className={
                      entry.late_minutes
                        ? "font-semibold text-destructive"
                        : "text-muted-foreground"
                    }
                  >
                    <div>
                      {entry.late_minutes}
                      {tx("m deductible")}
                    </div>
                    <div className="text-xs font-normal text-muted-foreground">
                      {entry.raw_late_minutes}
                      {tx("m raw")}
                    </div>
                  </TableCell>
                  <TableCell
                    className={
                      entry.early_leave_minutes
                        ? "font-semibold text-destructive"
                        : "text-muted-foreground"
                    }
                  >
                    {entry.early_leave_minutes}
                    {tx("m")}
                  </TableCell>
                  <TimeCell
                    seconds={entry.recorded_overtime_seconds}
                    note={entry.overtime_eligible ? tx("Eligible") : tx("Recorded only")}
                    warning={
                      entry.recorded_overtime_seconds > 0 && entry.overtime_decision === "pending"
                    }
                  />
                  <TableCell className="whitespace-nowrap font-medium">
                    {privateMoney(showAmounts, entry.base_salary, entry.currency)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-semibold text-destructive">
                    {showAmounts ? "-" : ""}
                    {privateMoney(showAmounts, entry.total_deductions, entry.currency)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-semibold text-success">
                    {showAmounts ? "+" : ""}
                    {privateMoney(
                      showAmounts,
                      entry.total_bonuses + entry.overtime_amount,
                      entry.currency,
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-base font-extrabold">
                    {privateMoney(showAmounts, entry.final_salary, entry.currency)}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={entry.status as never} />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenAttendance(entry.employee_id)}
                      >
                        <CalendarDays className="mr-1 h-4 w-4" />
                        {tx("Attendance")}
                      </Button>
                      <Button size="sm" variant="outline" asChild>
                        <Link
                          to="/screenshots"
                          search={{
                            employeeId: entry.employee_id,
                            startDate: periodStart,
                            endDate: periodEnd,
                          }}
                        >
                          <Images className="mr-1 h-4 w-4" />
                          {tx("Screenshots")}
                        </Link>
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => onOpen(entry.id)}>
                        {tx("Review")}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function MonthlyAttendanceDialog({
  employeeId,
  employeeName,
  startDate,
  endDate,
  open,
  onOpenChange,
}: {
  employeeId: string | null;
  employeeName?: string;
  startDate: string;
  endDate: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const tx = useAdminText();
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const history = useQuery({
    queryKey: ["employee-attendance-range", employeeId, startDate, endDate],
    queryFn: ({ signal }) => getEmployeeAttendanceRange(employeeId!, startDate, endDate, signal),
    enabled: open && Boolean(employeeId),
    staleTime: 5 * 60_000,
    placeholderData: (previous) => previous,
  });
  const dayDetail = useQuery({
    queryKey: ["employee-attendance-day", employeeId, selectedDay],
    queryFn: ({ signal }) => getDailyAttendance(employeeId!, selectedDay!, signal),
    enabled: open && Boolean(employeeId) && Boolean(selectedDay),
    staleTime: 5 * 60_000,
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
                  {tx(". Select a date to inspect its full activity timeline.")}
                </DialogDescription>
              </div>
              {employeeId && (
                <Button type="button" variant="outline" size="sm" asChild>
                  <Link to="/screenshots" search={{ employeeId, startDate, endDate }}>
                    <Images className="mr-1 h-4 w-4" />
                    {tx("View period screenshots")}
                  </Link>
                </Button>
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
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MiniMetric
                  label={tx("Scheduled days")}
                  value={String(history.data.summary.scheduledDays)}
                />
                <MiniMetric
                  label={tx("Worked days")}
                  value={String(history.data.summary.workedDays)}
                />
                <MiniMetric
                  label={tx("Total late")}
                  value={tx.time(shortTime(history.data.summary.lateSeconds))}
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
                      <MonthlyAttendanceRow key={row.id} row={row} onSelectDay={setSelectedDay} />
                    ))}
                    {rows.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={10} className="py-10 text-center text-muted-foreground">
                          {tx("No attendance days were found in this payroll period.")}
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
                  {tx("Full tracked activity, idle, breaks and overtime for this day.")}
                </DialogDescription>
              </div>
              {employeeId && selectedDay && (
                <Button type="button" variant="outline" size="sm" asChild>
                  <Link to="/screenshots" search={{ employeeId, day: selectedDay }}>
                    <Images className="mr-1 h-4 w-4" />
                    {tx("View day screenshots")}
                  </Link>
                </Button>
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
                  value={attendanceClock(
                    dayDetail.data.actualLastActivityAt,
                    dayDetail.data.timezone,
                  )}
                />
                <MiniMetric
                  label={tx("Session")}
                  value={tx.time(
                    formatSessionStatus(
                      dayDetail.data.isRunning,
                      dayDetail.data.actualSignOutAt,
                      dayDetail.data.timezone,
                    ),
                  )}
                />
                <MiniMetric
                  label={tx("Normal")}
                  value={tx.time(shortTime(dayDetail.data.normalWorkedSeconds))}
                />
                <MiniMetric
                  label={tx("Idle")}
                  value={tx.time(shortTime(dayDetail.data.idleSeconds))}
                />
                <MiniMetric
                  label={tx("Paid breaks")}
                  value={tx.time(shortTime(dayDetail.data.paidBreakSeconds))}
                />
                <MiniMetric
                  label={tx("Unpaid breaks")}
                  value={tx.time(shortTime(dayDetail.data.unpaidBreakSeconds))}
                />
                <MiniMetric
                  label={tx("Before shift")}
                  value={tx.time(shortTime(dayDetail.data.preShiftExtraSeconds))}
                />
                <MiniMetric
                  label={tx("After shift")}
                  value={tx.time(shortTime(dayDetail.data.postShiftExtraSeconds))}
                />
                <MiniMetric
                  label={tx("Overtime")}
                  value={tx.time(shortTime(dayDetail.data.recordedOvertimeSeconds))}
                />
                <MiniMetric
                  label={tx("Payable")}
                  value={tx.time(shortTime(dayDetail.data.totalPayableSeconds))}
                />
              </div>
              <WorkdayTimeline timeline={dayDetail.data.timeline} />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MonthlyAttendanceRow({
  row,
  onSelectDay,
}: {
  row: DailyAttendance;
  onSelectDay: (day: string) => void;
}) {
  const tx = useAdminText();
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap font-semibold">
        <button
          type="button"
          className="rounded text-start text-info underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => onSelectDay(row.date)}
        >
          {row.date}
        </button>
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs">
        {attendanceClock(row.scheduledStartAt, row.timezone)} –{" "}
        {attendanceClock(row.scheduledEndAt, row.timezone)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs">
        {tx.time(
          formatAttendanceStart(
            row.actualFirstActivityAt,
            row.timezone,
            row.continuedFromPreviousDay,
            row.continuedSessionStartedAt,
          ),
        )}{" "}
        – {attendanceClock(row.actualLastActivityAt, row.timezone)}
        <span
          className={`block text-[10px] ${
            row.isRunning ? "font-semibold text-emerald-700" : "text-muted-foreground"
          }`}
        >
          {tx.time(formatSessionStatus(row.isRunning, row.actualSignOutAt, row.timezone))}
        </span>
      </TableCell>
      <TableCell>{tx.time(shortTime(row.normalWorkedSeconds))}</TableCell>
      <TableCell>{tx.time(shortTime(row.idleSeconds))}</TableCell>
      <TableCell>
        {tx.time(shortTime(row.deductibleLateSeconds))}
        <span className="block text-[10px] text-muted-foreground">
          {tx.time(shortTime(row.rawLateSeconds))} {tx("raw")}
        </span>
      </TableCell>
      <TableCell className="font-semibold">{tx.time(shortTime(row.totalPayableSeconds))}</TableCell>
      <AttendanceOvertimeCell row={row} />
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
  );
}

function AttendanceOvertimeCell({ row }: { row: DailyAttendance }) {
  const tx = useAdminText();
  const notes = [
    row.status === "worked_off_day" ? tx("Extra day") : null,
    row.approvedOvertimeSeconds > 0
      ? tx("{0} approved", tx.time(shortTime(row.approvedOvertimeSeconds)))
      : null,
    row.unapprovedOvertimeSeconds > 0
      ? tx("{0} pending", tx.time(shortTime(row.unapprovedOvertimeSeconds)))
      : null,
  ].filter(Boolean);

  return (
    <TableCell className="whitespace-nowrap">
      <span
        className={
          row.recordedOvertimeSeconds > 0 ? "font-semibold text-info" : "text-muted-foreground"
        }
      >
        {tx.time(shortTime(row.recordedOvertimeSeconds))}
      </span>
      <span className="block text-[10px] text-muted-foreground">
        {notes.length ? notes.join(" · ") : tx("No extra time")}
      </span>
    </TableCell>
  );
}

function PayrollReviewSheet({
  entryId,
  open,
  onOpenChange,
  canManage,
  month,
  showAmounts,
  onToggleAmounts,
}: {
  entryId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canManage: boolean;
  month: string;
  showAmounts: boolean;
  onToggleAmounts: () => void;
}) {
  const tx = useAdminText();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PayrollEntryUpdate>({});
  const [profileOpen, setProfileOpen] = useState(false);
  const [adjustmentOpen, setAdjustmentOpen] = useState(false);
  const detail = useQuery({
    queryKey: ["payroll-entry", entryId],
    queryFn: ({ signal }) => getPayrollEntry(entryId!, signal),
    enabled: Boolean(entryId),
  });
  useEffect(() => {
    if (!detail.data) return;
    const entry = detail.data;
    setForm({
      deduct_lateness: entry.deduct_lateness,
      lateness_deduction_amount: entry.lateness_deduction_amount,
      lateness_note: entry.lateness_note,
      deduct_idle: entry.deduct_idle,
      idle_deduction_amount: entry.idle_deduction_amount,
      idle_note: entry.idle_note,
      deduct_unpaid_breaks: entry.deduct_unpaid_breaks,
      unpaid_break_deduction_amount: entry.unpaid_break_deduction_amount,
      unpaid_break_note: entry.unpaid_break_note,
      overtime_decision: entry.overtime_decision,
      overtime_multiplier: entry.overtime_multiplier,
      custom_overtime_amount: entry.custom_overtime_amount,
      overtime_note: entry.overtime_note,
      bonus_amount: entry.bonus_amount,
      additional_deduction_amount: entry.additional_deduction_amount,
      adjustment_note: entry.adjustment_note,
      status: entry.status === "locked" || entry.status === "paid" ? "approved" : entry.status,
    });
  }, [detail.data]);
  const save = useMutation({
    mutationFn: () => updatePayrollEntry(entryId!, form),
    onSuccess: () => {
      toast.success(tx("Payroll decision saved"));
      void queryClient.invalidateQueries({ queryKey: ["payroll-sheet"] });
      void queryClient.invalidateQueries({ queryKey: ["payroll-entry", entryId] });
    },
    onError: showError,
  });
  const entry = detail.data;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader className="border-b pb-4">
          <div className="flex items-center justify-between gap-3 pr-8">
            <SheetTitle>{entry?.employee_name ?? tx("Payroll review")}</SheetTitle>
            <Button type="button" size="sm" variant="outline" onClick={onToggleAmounts}>
              {showAmounts ? <EyeOff className="mr-2 h-4 w-4" /> : <Eye className="mr-2 h-4 w-4" />}
              {showAmounts ? tx("Hide amounts") : tx("Show amounts")}
            </Button>
          </div>
          <SheetDescription>
            {entry
              ? `${entry.team || "No team"} · ${entry.job_title || "No job title"} · ${month}`
              : tx("Loading calculation…")}
          </SheetDescription>
        </SheetHeader>
        {entry && (
          <div className="space-y-5 py-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MiniMetric
                label={tx("Base salary")}
                value={privateMoney(showAmounts, entry.base_salary, entry.currency)}
              />
              <MiniMetric label={tx("Worked")} value={tx.time(shortTime(entry.worked_seconds))} />
              <MiniMetric
                label={tx("Deductions")}
                value={privateMoney(showAmounts, entry.total_deductions, entry.currency)}
                tone="danger"
              />
              <MiniMetric
                label={tx("Final salary")}
                value={privateMoney(showAmounts, entry.final_salary, entry.currency)}
                tone="success"
              />
            </div>
            <Section
              title={tx("Attendance evidence")}
              description={tx(
                "Lateness rules are applied automatically ({0}). Manual deductions below are additional.",
                privateMoney(
                  showAmounts,
                  entry.automatic_lateness_deduction_amount ?? 0,
                  entry.currency,
                ),
              )}
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <MiniMetric
                  label={tx("Expected")}
                  value={tx.time(shortTime(entry.expected_seconds))}
                />
                <MiniMetric label={tx("Idle")} value={tx.time(shortTime(entry.idle_seconds))} />
                <MiniMetric label={tx("Late")} value={`${entry.late_minutes}m`} />
                <MiniMetric label={tx("Absent")} value={`${entry.absence_days} days`} />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <MiniMetric
                  label={tx("Manual approved")}
                  value={tx.time(shortTime(entry.approved_manual_seconds))}
                />
                <MiniMetric
                  label={tx("Manual pending")}
                  value={tx.time(shortTime(entry.pending_manual_seconds))}
                />
                <MiniMetric
                  label={tx("Paid breaks")}
                  value={tx.time(shortTime(entry.paid_break_seconds))}
                />
                <MiniMetric
                  label={tx("Unpaid breaks")}
                  value={tx.time(shortTime(entry.unpaid_break_seconds))}
                />
              </div>
            </Section>
            <DecisionBlock
              title={tx("Lateness decision")}
              checked={form.deduct_lateness === true}
              disabled={!canManage}
              onChecked={(checked) => setForm({ ...form, deduct_lateness: checked })}
              amount={Number(form.lateness_deduction_amount ?? 0)}
              onAmount={(value) => setForm({ ...form, lateness_deduction_amount: value })}
              note={form.lateness_note ?? ""}
              onNote={(value) => setForm({ ...form, lateness_note: value })}
              currency={entry.currency}
              showAmount={showAmounts}
            />
            <DecisionBlock
              title={tx("Idle decision")}
              checked={form.deduct_idle === true}
              disabled={!canManage}
              onChecked={(checked) => setForm({ ...form, deduct_idle: checked })}
              amount={Number(form.idle_deduction_amount ?? 0)}
              onAmount={(value) => setForm({ ...form, idle_deduction_amount: value })}
              note={form.idle_note ?? ""}
              onNote={(value) => setForm({ ...form, idle_note: value })}
              currency={entry.currency}
              showAmount={showAmounts}
            />
            <DecisionBlock
              title={tx("Unpaid break decision")}
              checked={form.deduct_unpaid_breaks === true}
              disabled={!canManage}
              onChecked={(checked) => setForm({ ...form, deduct_unpaid_breaks: checked })}
              amount={Number(form.unpaid_break_deduction_amount ?? 0)}
              onAmount={(value) => setForm({ ...form, unpaid_break_deduction_amount: value })}
              note={form.unpaid_break_note ?? ""}
              onNote={(value) => setForm({ ...form, unpaid_break_note: value })}
              currency={entry.currency}
              showAmount={showAmounts}
            />
            <Section
              title={tx("Overtime decision")}
              description={tx(
                "{0} recorded · {1}",
                tx.time(shortTime(entry.recorded_overtime_seconds)),
                entry.overtime_eligible
                  ? "Employee is eligible"
                  : "Employee is not eligible by default",
              )}
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={tx("Decision")}>
                  <Select
                    value={form.overtime_decision ?? "pending"}
                    disabled={!canManage}
                    onValueChange={(value) =>
                      setForm({
                        ...form,
                        overtime_decision: value as PayrollEntry["overtime_decision"],
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pending">{tx("Pending review")}</SelectItem>
                      <SelectItem value="paid">{tx("Pay overtime")}</SelectItem>
                      <SelectItem value="rejected">{tx("Reject overtime")}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={tx("Multiplier")}>
                  <Select
                    value={String(form.overtime_multiplier ?? 1)}
                    disabled={!canManage || form.overtime_decision !== "paid"}
                    onValueChange={(value) =>
                      setForm({ ...form, overtime_multiplier: Number(value) })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[1, 1.25, 1.5, 2].map((value) => (
                        <SelectItem key={value} value={String(value)}>
                          {value}
                          {tx("x")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={tx("Custom amount ({0})", entry.currency)}>
                  <Input
                    type={showAmounts ? "number" : "password"}
                    min="0"
                    step="0.01"
                    disabled={!showAmounts || !canManage || form.overtime_decision !== "paid"}
                    value={form.custom_overtime_amount ?? ""}
                    placeholder={tx("Auto calculate")}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        custom_overtime_amount:
                          event.target.value === "" ? null : Number(event.target.value),
                      })
                    }
                  />
                </Field>
              </div>
              <Field label={tx("Decision note (required when paid or rejected)")}>
                <Textarea
                  disabled={!canManage}
                  value={form.overtime_note ?? ""}
                  onChange={(event) => setForm({ ...form, overtime_note: event.target.value })}
                />
              </Field>
            </Section>
            <Section
              title={tx("Bonus & manual deduction")}
              description={tx("Direct monthly corrections. Any deduction requires a reason.")}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tx("Bonus ({0})", entry.currency)}>
                  <Input
                    type={showAmounts ? "number" : "password"}
                    min="0"
                    step="0.01"
                    disabled={!showAmounts || !canManage}
                    value={form.bonus_amount ?? 0}
                    onChange={(event) =>
                      setForm({ ...form, bonus_amount: Number(event.target.value) })
                    }
                  />
                </Field>
                <Field label={tx("Manual deduction ({0})", entry.currency)}>
                  <Input
                    type={showAmounts ? "number" : "password"}
                    min="0"
                    step="0.01"
                    disabled={!showAmounts || !canManage}
                    value={form.additional_deduction_amount ?? 0}
                    onChange={(event) =>
                      setForm({ ...form, additional_deduction_amount: Number(event.target.value) })
                    }
                  />
                </Field>
              </div>
              <Field label={tx("Reason / payroll note")}>
                <Textarea
                  disabled={!canManage}
                  value={form.adjustment_note ?? ""}
                  onChange={(event) => setForm({ ...form, adjustment_note: event.target.value })}
                />
              </Field>
            </Section>
            <Section
              title={tx("Row review status")}
              description={tx(
                "Mark this employee reviewed after all attendance and payroll decisions are complete.",
              )}
            >
              <Field label={tx("Status")}>
                <Select
                  value={form.status ?? "draft"}
                  disabled={!canManage}
                  onValueChange={(value) =>
                    setForm({ ...form, status: value as "draft" | "needs_review" | "approved" })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="needs_review">{tx("Needs review")}</SelectItem>
                    <SelectItem value="approved">{tx("Reviewed & approved")}</SelectItem>
                    <SelectItem value="draft">{tx("Draft")}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </Section>
            <Section
              title={tx("Calculation breakdown")}
              description={tx("The exact components behind the final salary.")}
            >
              <CalculationGrid entry={entry} showAmounts={showAmounts} />
            </Section>
            <Section
              title={tx("Manual adjustments")}
              description={tx(
                "Audited bonus, deduction, correction, unpaid leave, or exception entries.",
              )}
            >
              <div className="space-y-2">
                {(entry.adjustments ?? []).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3"
                  >
                    <div>
                      <div className="text-sm font-semibold capitalize">
                        {item.type.replaceAll("_", " ")} ·{" "}
                        {privateMoney(showAmounts, item.amount, entry.currency)}
                      </div>
                      <div className="text-xs text-muted-foreground">{item.reason}</div>
                    </div>
                    {canManage && <RemoveAdjustmentButton id={item.id} entryId={entry.id} />}
                  </div>
                ))}
                {(entry.adjustments ?? []).length === 0 && (
                  <p className="text-sm text-muted-foreground">{tx("No extra adjustments.")}</p>
                )}
              </div>
              {canManage && (
                <Button variant="outline" onClick={() => setAdjustmentOpen(true)}>
                  <Plus className="mr-2 h-4 w-4" />
                  {tx("Add adjustment")}
                </Button>
              )}
            </Section>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setProfileOpen(true)}>
                <Settings2 className="mr-2 h-4 w-4" />
                {tx("Employee payroll profile")}
              </Button>
            </div>
          </div>
        )}
        <SheetFooter className="sticky bottom-0 border-t bg-card py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tx("Close")}
          </Button>
          {canManage && (
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? tx("Saving…") : tx("Save decisions")}
            </Button>
          )}
        </SheetFooter>
        {entry && (
          <EmployeeProfileDialog
            employeeId={entry.employee_id}
            open={profileOpen}
            onOpenChange={setProfileOpen}
            showAmounts={showAmounts}
            onToggleAmounts={onToggleAmounts}
          />
        )}
        {entry && (
          <AdjustmentDialog
            entry={entry}
            open={adjustmentOpen}
            onOpenChange={setAdjustmentOpen}
            showAmounts={showAmounts}
            onToggleAmounts={onToggleAmounts}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function DecisionBlock({
  title,
  checked,
  disabled,
  onChecked,
  amount,
  onAmount,
  note,
  onNote,
  currency,
  showAmount,
}: {
  title: string;
  checked: boolean;
  disabled: boolean;
  onChecked: (value: boolean) => void;
  amount: number;
  onAmount: (value: number) => void;
  note: string;
  onNote: (value: string) => void;
  currency: string;
  showAmount: boolean;
}) {
  const tx = useAdminText();
  return (
    <Section
      title={title}
      description={tx("Shown for review. Enable only if it should reduce this payroll.")}
    >
      <label className="flex items-center gap-3 rounded-lg border bg-muted/20 p-3 text-sm font-semibold">
        <Checkbox
          checked={checked}
          disabled={disabled}
          onCheckedChange={(value) => onChecked(value === true)}
        />
        {tx("Apply deduction")}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx("Deduction amount ({0})", currency)}>
          <Input
            type={showAmount ? "number" : "password"}
            min="0"
            step="0.01"
            disabled={!showAmount || disabled || !checked}
            value={amount}
            onChange={(event) => onAmount(Number(event.target.value))}
          />
        </Field>
        <Field label={tx("Reason (required when deducted)")}>
          <Input
            disabled={disabled || !checked}
            value={note}
            onChange={(event) => onNote(event.target.value)}
          />
        </Field>
      </div>
    </Section>
  );
}

function EmployeeProfileDialog({
  employeeId,
  open,
  onOpenChange,
  showAmounts,
  onToggleAmounts,
}: {
  employeeId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  showAmounts: boolean;
  onToggleAmounts: () => void;
}) {
  const tx = useAdminText();
  const queryClient = useQueryClient();
  const profile = useQuery({
    queryKey: ["employee-work-profile", employeeId],
    queryFn: ({ signal }) => getWorkProfile(employeeId, signal),
    enabled: open,
  });
  const [form, setForm] = useState<WorkProfileInput>({});
  useEffect(() => {
    if (profile.data)
      setForm({
        shiftStart: profile.data.shiftStart ?? "10:00",
        shiftEnd: profile.data.shiftEnd ?? "18:00",
        workingDays: profile.data.workingDays ?? undefined,
        weeklyOffDays: profile.data.weeklyOffDays ?? undefined,
        requiredDailyMinutes: profile.data.requiredDailyMinutes ?? undefined,
        breakRules: profile.data.breakRules,
        lateGraceMinutes: profile.data.lateGraceMinutes ?? undefined,
        deductionPolicy: profile.data.deductionPolicy,
        overtimeEnabled: profile.data.overtimeEnabled,
        overtimeBasis: profile.data.overtimeBasis ?? "outside_shift",
        overtimeRateMultiplier: profile.data.overtimeRateMultiplier ?? 1.5,
        salaryAmount: profile.data.salaryAmount ?? 0,
        salaryCurrency: profile.data.salaryCurrency ?? "EGP",
        salaryType: profile.data.salaryType,
        bankAccountNumber: profile.data.bankAccountNumber ?? "",
        bankEmployeeId: profile.data.bankEmployeeId ?? "",
      });
  }, [profile.data]);
  const save = useMutation({
    mutationFn: () => updateWorkProfile(employeeId, form),
    onSuccess: () => {
      toast.success(tx("Employee payroll profile saved"));
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: ["payroll-sheet"] });
    },
    onError: showError,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3 pr-8">
            <DialogTitle>{tx("Employee payroll profile")}</DialogTitle>
            <Button type="button" size="sm" variant="outline" onClick={onToggleAmounts}>
              {showAmounts ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              <span className="sr-only">{showAmounts ? tx("Hide salary") : tx("Show salary")}</span>
            </Button>
          </div>
          <DialogDescription>
            {tx(
              "Salary, shift, lateness grace, and overtime eligibility used for future calculations.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tx("Salary type")}>
            <Select
              value={form.salaryType ?? "monthly"}
              onValueChange={(value) =>
                setForm({ ...form, salaryType: value as "monthly" | "hourly" })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly">{tx("Monthly")}</SelectItem>
                <SelectItem value="hourly">{tx("Hourly")}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={tx("Salary / hourly rate")}>
            <Input
              type={showAmounts ? "number" : "password"}
              min="0"
              step="0.01"
              value={form.salaryAmount ?? 0}
              disabled={!showAmounts}
              onFocus={(event) => {
                if (Number(event.currentTarget.value) === 0) {
                  const input = event.currentTarget;
                  requestAnimationFrame(() => input.select());
                }
              }}
              onChange={(event) => setForm({ ...form, salaryAmount: Number(event.target.value) })}
            />
          </Field>
          <Field label={tx("Currency")}>
            <Select
              value={form.salaryCurrency ?? "EGP"}
              onValueChange={(value) =>
                setForm({ ...form, salaryCurrency: value as WorkProfileInput["salaryCurrency"] })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["EGP", "GBP", "USD", "EUR", "SAR", "AED"].map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={tx("Bank account number (11 or 13 digits)")}>
            <Input
              type="text"
              inputMode="numeric"
              maxLength={13}
              placeholder={tx("Required for Visa export")}
              value={form.bankAccountNumber ?? ""}
              onChange={(event) =>
                setForm({ ...form, bankAccountNumber: event.target.value.replace(/\D/g, "") })
              }
            />
          </Field>
          <Field label={tx("Bank employee ID (10 digits)")}>
            <Input
              type="text"
              inputMode="numeric"
              maxLength={10}
              placeholder={tx("Required for Visa export")}
              value={form.bankEmployeeId ?? ""}
              onChange={(event) =>
                setForm({ ...form, bankEmployeeId: event.target.value.replace(/\D/g, "") })
              }
            />
          </Field>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {tx(
              "These two protected fields are used only for the Visa bank payroll upload. They are encrypted at rest and visible to payroll-authorized administrators.",
            )}
          </p>
          <Field label={tx("Late grace minutes")}>
            <Input
              type="number"
              min="0"
              value={form.lateGraceMinutes ?? 15}
              onChange={(event) =>
                setForm({ ...form, lateGraceMinutes: Number(event.target.value) })
              }
            />
          </Field>
          <Field label={tx("Shift start")}>
            <Input
              type="time"
              value={form.shiftStart ?? ""}
              onChange={(event) => setForm({ ...form, shiftStart: event.target.value })}
            />
          </Field>
          <Field label={tx("Shift end")}>
            <Input
              type="time"
              value={form.shiftEnd ?? ""}
              onChange={(event) => setForm({ ...form, shiftEnd: event.target.value })}
            />
          </Field>
          <label className="flex items-center gap-3 rounded-xl border p-4 sm:col-span-2">
            <Checkbox
              checked={form.overtimeEnabled === true}
              onCheckedChange={(value) => setForm({ ...form, overtimeEnabled: value === true })}
            />
            <span>
              <span className="block text-sm font-semibold">{tx("Overtime eligible")}</span>
              <span className="text-xs text-muted-foreground">
                {tx("Overtime is always recorded; this sets the employee default eligibility.")}
              </span>
            </span>
          </label>
          <Field label={tx("Default multiplier")}>
            <Input
              type="number"
              min="0"
              step="0.25"
              disabled={!form.overtimeEnabled}
              value={form.overtimeRateMultiplier ?? 1.5}
              onChange={(event) =>
                setForm({ ...form, overtimeRateMultiplier: Number(event.target.value) })
              }
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tx("Cancel")}
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? tx("Saving…") : tx("Save profile")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ScheduleOverrideDialog({
  open,
  onOpenChange,
  employees,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employees: Awaited<ReturnType<typeof listEmployees>>;
  onSaved: () => void;
}) {
  const tx = useAdminText();
  const [scope, setScope] = useState<"employee" | "employees" | "company">("employee");
  const [employeeId, setEmployeeId] = useState("");
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [type, setType] = useState<"shift" | "breaks" | "both">("shift");
  const [permanent, setPermanent] = useState(false);
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("18:00");
  const defaults = useCompanyBreaks(open && type !== "shift");
  const [draft, setBreaks] = useState<FixedBreak[] | null>(null);
  const breaks = draft ?? defaults.rules ?? [];
  const awaitingDefaults = draft === null && !defaults.rules;
  useEffect(() => {
    if (!open) setBreaks(null);
  }, [open]);
  const [reason, setReason] = useState("");
  const breakRules = breaks.map((item) => ({
    ...item,
    minutes: minutesBetween(item.start_time, item.end_time),
  }));
  const invalidBreak =
    awaitingDefaults ||
    !breakRules.length ||
    breakRules.some(
      (item) => !item.name.trim() || !Number.isFinite(item.minutes) || item.minutes <= 0,
    );
  const save = useMutation({
    mutationFn: () =>
      createScheduleOverride({
        scope,
        employee_id: scope === "employee" ? employeeId : undefined,
        employee_ids: scope === "employees" ? employeeIds : undefined,
        override_type: type,
        permanent,
        effective_date: permanent ? undefined : effectiveDate,
        shift_start: type !== "breaks" ? start : undefined,
        shift_end: type !== "breaks" ? end : undefined,
        break_rules: type !== "shift" ? breakRules : undefined,
        reason,
      }),
    onSuccess: (data) => {
      toast.success(tx("Override saved for {0} employee(s)", data.affected_employees));
      onOpenChange(false);
      onSaved();
    },
    onError: showError,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Shift & break override")}</DialogTitle>
          <DialogDescription>
            {tx("Apply a one-day exception or update the permanent employee/company schedule.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tx("Scope")}>
            <Select value={scope} onValueChange={(value) => setScope(value as typeof scope)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="employee">{tx("One employee")}</SelectItem>
                <SelectItem value="employees">{tx("Selected employees")}</SelectItem>
                <SelectItem value="company">{tx("All employees")}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={tx("What changes")}>
            <Select value={type} onValueChange={(value) => setType(value as typeof type)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="shift">{tx("Shift only")}</SelectItem>
                <SelectItem value="breaks">{tx("Breaks only")}</SelectItem>
                <SelectItem value="both">{tx("Shift and breaks")}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {scope === "employee" && (
            <Field label={tx("Employee")}>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger>
                  <SelectValue placeholder={tx("Choose employee")} />
                </SelectTrigger>
                <SelectContent>
                  {employees.map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {scope === "employees" && (
            <div className="space-y-2 sm:col-span-2">
              <Label>{tx("Employees")}</Label>
              <div className="grid max-h-48 gap-2 overflow-y-auto rounded-xl border p-3 sm:grid-cols-2">
                {employees.map((employee) => (
                  <label
                    key={employee.id}
                    className="flex items-center gap-2 rounded-lg p-2 hover:bg-muted/50"
                  >
                    <Checkbox
                      checked={employeeIds.includes(employee.id)}
                      onCheckedChange={(checked) =>
                        setEmployeeIds((current) =>
                          checked === true
                            ? [...new Set([...current, employee.id])]
                            : current.filter((id) => id !== employee.id),
                        )
                      }
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{employee.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {employee.email}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {employeeIds.length} {tx("selected")}
              </p>
            </div>
          )}
          <label className="flex items-center gap-3 rounded-lg border p-3">
            <Checkbox
              checked={permanent}
              onCheckedChange={(value) => setPermanent(value === true)}
            />
            <span>
              <span className="block text-sm font-semibold">{tx("Permanent change")}</span>
              <span className="text-xs text-muted-foreground">
                {tx("Otherwise this applies to one day only.")}
              </span>
            </span>
          </label>
          {!permanent && (
            <Field label={tx("Date")}>
              <DateInput
                value={effectiveDate}
                onChange={(event) => setEffectiveDate(event.target.value)}
              />
            </Field>
          )}
          {type !== "breaks" && (
            <>
              <Field label={tx("Shift start")}>
                <Input
                  type="time"
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                />
              </Field>
              <Field label={tx("Shift end")}>
                <Input type="time" value={end} onChange={(event) => setEnd(event.target.value)} />
              </Field>
            </>
          )}
          {type !== "shift" && (
            <div className="space-y-3 sm:col-span-2">
              <Label>{tx("Breaks")}</Label>
              {awaitingDefaults && <BreakDefaultsStatus {...defaults} />}
              {breaks.map((item, index) => (
                <div
                  key={index}
                  className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_115px_115px_auto_auto]"
                >
                  <Input
                    value={item.name}
                    onChange={(event) =>
                      setBreaks(
                        breaks.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, name: event.target.value } : row,
                        ),
                      )
                    }
                  />
                  <Input
                    type="time"
                    value={item.start_time}
                    onChange={(event) =>
                      setBreaks(
                        breaks.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, start_time: event.target.value } : row,
                        ),
                      )
                    }
                  />
                  <Input
                    type="time"
                    value={item.end_time}
                    onChange={(event) =>
                      setBreaks(
                        breaks.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, end_time: event.target.value } : row,
                        ),
                      )
                    }
                  />
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={item.paid}
                      onCheckedChange={(value) =>
                        setBreaks(
                          breaks.map((row, rowIndex) =>
                            rowIndex === index ? { ...row, paid: value === true } : row,
                          ),
                        )
                      }
                    />
                    {tx("Paid")}
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setBreaks(breaks.filter((_, i) => i !== index))}
                  >
                    {tx("Remove")}
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                disabled={awaitingDefaults}
                onClick={() =>
                  setBreaks([
                    ...breaks,
                    { name: "New break", start_time: "", end_time: "", minutes: 0, paid: true },
                  ])
                }
              >
                <Plus /> {tx("Add break")}
              </Button>
            </div>
          )}
          <div className="sm:col-span-2">
            <Field label={tx("Reason (required)")}>
              <Textarea value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tx("Cancel")}
          </Button>
          <Button
            onClick={() => save.mutate()}
            disabled={
              save.isPending ||
              !reason.trim() ||
              (scope === "employee" && !employeeId) ||
              (scope === "employees" && employeeIds.length === 0) ||
              (type !== "shift" && invalidBreak)
            }
          >
            {save.isPending ? tx("Saving…") : tx("Apply override")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AdjustmentDialog({
  entry,
  open,
  onOpenChange,
  showAmounts,
  onToggleAmounts,
}: {
  entry: PayrollEntry;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  showAmounts: boolean;
  onToggleAmounts: () => void;
}) {
  const tx = useAdminText();
  const queryClient = useQueryClient();
  const [type, setType] = useState("bonus");
  const [amount, setAmount] = useState(0);
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => addPayrollAdjustment(entry.id, { adjustment_type: type, amount, reason }),
    onSuccess: () => {
      toast.success(tx("Adjustment added"));
      onOpenChange(false);
      setAmount(0);
      setReason("");
      void queryClient.invalidateQueries({ queryKey: ["payroll-entry", entry.id] });
      void queryClient.invalidateQueries({ queryKey: ["payroll-sheet"] });
    },
    onError: showError,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center justify-between gap-3 pr-8">
            <DialogTitle>{tx("Add manual adjustment")}</DialogTitle>
            <Button type="button" size="sm" variant="outline" onClick={onToggleAmounts}>
              {showAmounts ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              <span className="sr-only">{showAmounts ? tx("Hide amount") : tx("Show amount")}</span>
            </Button>
          </div>
          <DialogDescription>
            {tx("Every adjustment is saved with its author, time, amount, and reason.")}
          </DialogDescription>
        </DialogHeader>
        <Field label={tx("Type")}>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[
                "bonus",
                "deduction",
                "late_deduction",
                "idle_deduction",
                "overtime_exception",
                "salary_correction",
                "unpaid_leave",
                "other",
              ].map((item) => (
                <SelectItem key={item} value={item}>
                  {item.replaceAll("_", " ")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={tx("Amount ({0})", entry.currency)}>
          <Input
            type={showAmounts ? "number" : "password"}
            min="0.01"
            step="0.01"
            value={amount}
            disabled={!showAmounts}
            onChange={(event) => setAmount(Number(event.target.value))}
          />
        </Field>
        <Field label={tx("Reason")}>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tx("Cancel")}
          </Button>
          <Button
            disabled={!showAmounts || save.isPending || amount <= 0 || reason.trim().length < 3}
            onClick={() => save.mutate()}
          >
            {tx("Add adjustment")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveAdjustmentButton({ id, entryId }: { id: string; entryId: string }) {
  const tx = useAdminText();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => removePayrollAdjustment(id),
    onSuccess: () => {
      toast.success(tx("Adjustment removed"));
      void queryClient.invalidateQueries({ queryKey: ["payroll-entry", entryId] });
      void queryClient.invalidateQueries({ queryKey: ["payroll-sheet"] });
    },
    onError: showError,
  });
  return (
    <Button
      size="sm"
      variant="ghost"
      className="text-destructive"
      disabled={remove.isPending}
      onClick={() => remove.mutate()}
    >
      {tx("Remove")}
    </Button>
  );
}

function ExceptionsView({
  data,
  loading,
  onOpen,
}: {
  data: Record<string, PayrollEntry[]>;
  loading: boolean;
  onOpen: (id: string) => void;
}) {
  const tx = useAdminText();
  const labels: Record<string, string> = {
    late: "Late employees",
    high_idle: "High idle time",
    missing_work: "Missing work",
    missing_breaks: "Missing breaks",
    overtime: "Overtime recorded",
    pending_manual: "Pending manual time",
    pending_holiday: "Pending holiday requests",
    pending_permission: "Pending permission requests",
  };
  if (loading)
    return (
      <Card>
        <CardContent className="p-12 text-center text-muted-foreground">
          {tx("Loading attendance exceptions…")}
        </CardContent>
      </Card>
    );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {Object.entries(labels).map(([key, label]) => (
        <Card key={key}>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className="text-base">{tx.label(label)}</CardTitle>
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-bold">
              {data[key]?.length ?? 0}
            </span>
          </CardHeader>
          <CardContent className="space-y-2">
            {(data[key] ?? []).slice(0, 8).map((entry) => (
              <button
                key={entry.id}
                className="flex w-full items-center justify-between rounded-lg border p-3 text-start transition hover:bg-muted/50"
                onClick={() => onOpen(entry.id)}
              >
                <div>
                  <div className="text-sm font-semibold">{entry.employee_name}</div>
                  <div className="text-xs text-muted-foreground">{entry.team || tx("No team")}</div>
                </div>
                <MoreHorizontal className="h-4 w-4" />
              </button>
            ))}
            {(data[key]?.length ?? 0) === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {tx("No exceptions")}
              </p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function RunActions({
  status,
  pending,
  onChange,
}: {
  status: string;
  pending: boolean;
  onChange: (value: "draft" | "approved" | "locked" | "paid") => void;
}) {
  const tx = useAdminText();
  if (status === "paid")
    return <span className="text-sm font-semibold text-success">{tx("Paid and closed")}</span>;
  if (status === "locked")
    return (
      <>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => onChange("draft")}>
          <Lock className="mr-2 h-4 w-4" />
          {tx("Unlock")}
        </Button>
        <Button size="sm" disabled={pending} onClick={() => onChange("paid")}>
          <Banknote className="mr-2 h-4 w-4" />
          {tx("Mark paid")}
        </Button>
      </>
    );
  if (status === "approved")
    return (
      <Button size="sm" disabled={pending} onClick={() => onChange("locked")}>
        <Lock className="mr-2 h-4 w-4" />
        {tx("Lock payroll")}
      </Button>
    );
  return (
    <Button size="sm" disabled={pending} onClick={() => onChange("approved")}>
      <ShieldCheck className="mr-2 h-4 w-4" />
      {tx("Approve payroll")}
    </Button>
  );
}

function PayrollCycleDialog({
  open,
  onOpenChange,
  current,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current?: PayrollSettings;
  onSaved: () => void;
}) {
  const tx = useAdminText();
  const settings = useQuery({
    queryKey: ["payroll-settings"],
    queryFn: ({ signal }) => getPayrollSettings(signal),
    enabled: open,
  });
  const [form, setForm] = useState<PayrollSettings>({
    cycle_start_day: 26,
    cycle_end_day: 25,
    timezone: "Africa/Cairo",
  });
  useEffect(() => {
    const source = settings.data ?? current;
    if (source) setForm(source);
  }, [settings.data, current]);
  const save = useMutation({
    mutationFn: () => updatePayrollSettings(form),
    onSuccess: () => {
      toast.success(tx("Payroll cycle settings saved"));
      onOpenChange(false);
      onSaved();
    },
    onError: showError,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{tx("Payroll cycle settings")}</DialogTitle>
          <DialogDescription>
            {tx(
              "The reporting month is fixed from day 26 to day 25. Salary conversion always uses a fixed 30-day month. A 31-day calendar period does not add another paid day. Custom ranges remain available in the payroll filters.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tx("Cycle starts on day")}>
            <Input type="number" min="1" max="31" value={26} readOnly />
          </Field>
          <Field label={tx("Cycle ends on day")}>
            <Input type="number" min="1" max="31" value={25} readOnly />
          </Field>
          <div className="sm:col-span-2">
            <Field label={tx("Company timezone")}>
              <Input
                value={form.timezone}
                onChange={(event) => setForm({ ...form, timezone: event.target.value })}
                placeholder={tx("Africa/Cairo")}
              />
            </Field>
          </div>
          <div className="rounded-xl border bg-muted/20 p-3 text-sm sm:col-span-2">
            {tx("Reporting period: day")} {form.cycle_start_day} {tx("of the previous month → day")}{" "}
            {form.cycle_end_day} {tx("of the selected ending month.")}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tx("Cancel")}
          </Button>
          <Button loading={save.isPending} disabled={save.isPending} onClick={() => save.mutate()}>
            {tx("Save cycle")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExportMenu({ filters }: { filters: PayrollFilters }) {
  const tx = useAdminText();
  const [pending, setPending] = useState(false);
  const run = async (format: "csv" | "excel" | "pdf" | "visa") => {
    setPending(true);
    try {
      await downloadPayroll(filters, format);
      toast.success(
        format === "visa"
          ? tx("Visa bank file downloaded")
          : tx("{0} export downloaded", format.toUpperCase()),
      );
    } catch (error) {
      showError(error);
    } finally {
      setPending(false);
    }
  };
  return (
    <Select
      disabled={pending}
      onValueChange={(value) => void run(value as "csv" | "excel" | "pdf" | "visa")}
    >
      <SelectTrigger className="w-[190px]">
        <Download className="mr-2 h-4 w-4" />
        <SelectValue placeholder={pending ? tx("Exporting…") : tx("Export")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="excel">Excel</SelectItem>
        <SelectItem value="csv">CSV</SelectItem>
        <SelectItem value="pdf">PDF</SelectItem>
        <SelectItem value="visa">{tx("Visa bank file")}</SelectItem>
      </SelectContent>
    </Select>
  );
}

function CalculationGrid({ entry, showAmounts }: { entry: PayrollEntry; showAmounts: boolean }) {
  const tx = useAdminText();
  const rows = [
    ["Base salary", privateMoney(showAmounts, entry.base_salary, entry.currency)],
    ["Hourly rate", privateMoney(showAmounts, entry.hourly_rate, entry.currency)],
    ["Expected hours", shortTime(entry.expected_seconds)],
    ["Worked hours", shortTime(entry.worked_seconds)],
    ["Normal payable hours", shortTime(entry.normal_seconds)],
    ["Total payable hours", shortTime(entry.total_payable_seconds)],
    ["Scheduled / worked days", `${entry.expected_work_days} / ${entry.worked_days}`],
    ["Leave / absence days", `${entry.leave_days} / ${entry.absence_days}`],
    ["Paid breaks", shortTime(entry.paid_break_seconds)],
    ["Unpaid breaks", shortTime(entry.unpaid_break_seconds)],
    ["Lateness raw / deductible", `${entry.raw_late_minutes}m / ${entry.late_minutes}m`],
    ["Early leave", `${entry.early_leave_minutes}m`],
    ["Idle time", shortTime(entry.idle_seconds)],
    ["Manual approved", shortTime(entry.approved_manual_seconds)],
    ["Overtime recorded", shortTime(entry.recorded_overtime_seconds)],
    ["Overtime approved", shortTime(entry.approved_overtime_seconds)],
    ["Overtime paid", privateMoney(showAmounts, entry.overtime_amount, entry.currency)],
    ["Deductions", privateMoney(showAmounts, entry.total_deductions, entry.currency)],
    ["Bonuses", privateMoney(showAmounts, entry.total_bonuses, entry.currency)],
    ["Final salary", privateMoney(showAmounts, entry.final_salary, entry.currency)],
  ];
  return (
    <div className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between bg-card px-3 py-2.5 text-sm">
          <span className="text-muted-foreground">{tx.label(label)}</span>
          <span className="font-semibold">{tx.time(value)}</span>
        </div>
      ))}
    </div>
  );
}
function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div>
        <h3 className="text-sm font-extrabold">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}
function MiniMetric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "danger" | "success";
}) {
  return (
    <div className="rounded-xl border bg-muted/20 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={`mt-1 font-mono-numeric text-lg font-extrabold ${tone === "danger" ? "text-destructive" : tone === "success" ? "text-success" : ""}`}
      >
        {value}
      </p>
    </div>
  );
}
function TimeCell({
  seconds,
  note,
  warning,
}: {
  seconds: number;
  note?: string;
  warning?: boolean;
}) {
  const tx = useAdminText();
  return (
    <TableCell className={warning ? "text-warning-foreground" : ""}>
      <div className="whitespace-nowrap font-mono-numeric font-semibold">
        {tx.time(shortTime(seconds))}
      </div>
      {note && (
        <div className="mt-0.5 whitespace-nowrap text-[10px] text-muted-foreground">{note}</div>
      )}
    </TableCell>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
function shortTime(seconds: number) {
  return formatMinutes(Math.round(seconds / 60));
}
function minutesBetween(start: string, end: string) {
  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  return endHour * 60 + endMinute - startHour * 60 - startMinute;
}
function money(value: number, currency: string) {
  return new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value) + ` ${currency}`;
}
function privateMoney(visible: boolean, value: number, currency: string) {
  return visible ? money(value, currency) : `•••••• ${currency}`;
}
function showError(error: unknown) {
  toast.error(error instanceof Error ? error.message : "Something went wrong");
}
