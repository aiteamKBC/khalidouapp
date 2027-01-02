import { useAdminText } from "@/i18n/admin-text";
import { TaskJournal } from "@/features/auction-houses/components/TaskJournal";
import { useTaskBalance } from "@/features/auction-houses/queries/tasks";
import { useAuctionStatus } from "@/features/auction-houses/queries/houses";
import { showsAuctionHouses } from "@/features/auction-houses/model/access";
import { reportingPeriod, reportingMonth, reportingMonthBounds } from "@/lib/reporting-period";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  Activity,
  Archive,
  ArchiveRestore,
  Bell,
  Banknote,
  BriefcaseBusiness,
  CalendarDays,
  Camera,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileClock,
  FileSpreadsheet,
  History,
  MonitorCheck,
  Plus,
  Save,
  Settings2,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { ProtectedImage } from "@/components/ProtectedImage";
import { useEmployeeDetailData } from "@/features/employee-detail/queries/useEmployeeDetailData";
import { BackButton } from "@/components/ui/back-button";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
import { StatusBadge } from "@/components/admin/status-badge";
import { AttendanceStatusBadges } from "@/components/attendance/attendance-status-badges";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { WorkdayTimeline } from "@/components/workday-timeline";
import { ApplicationHistoryPanel } from "@/components/application-history-panel";
import { employeeDisplayStatus, updateWorkProfile, type WorkProfile } from "@/api/employees";
import { type EmployeeAttendanceRange } from "@/api/attendance";
import { CorrectAttendanceButton } from "@/components/attendance/attendance-correction-dialog";
import {
  getPayrollEntry,
  getPayrollSheet,
  updatePayrollEntry,
  type PayrollEntry,
} from "@/api/payroll";
import { downloadScreenshot } from "@/api/screenshots";
import {
  formatAttendanceStart,
  formatClock,
  formatDateTime,
  formatMinutes,
  formatRelative,
  formatSessionStatus,
} from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { archivePerson, restorePerson, type PersonArchiveInput } from "@/api/people";
import { ArchiveEmployeeDialog } from "@/components/people/archive-employee-dialog";
import { ARCHIVE_REASON_LABELS, canArchiveEmployees } from "@/lib/employee-archive";
import { permissions, hasHrAuthority } from "@/lib/permissions";
import { PunchLedger } from "@/features/terminal-roster/components/punch-ledger";
import { retryTransientRequest } from "@/api/client";
import { employeePeriodTotals } from "@/lib/employee-period-summary";
import { EmployeeMetricCard } from "@/features/employee-detail/components/EmployeeMetricCard";
import { ProfessionalProfile } from "@/features/employee-detail/components/ProfessionalProfile";
import { useAssessmentAccess } from "@/features/assessments/queries/access";
import { profileTabVisible } from "@/features/assessments/model/admin-access";

// Spec 013: the Assessments tab loads only when opened and only for HR or the employee's leader.
const EmployeeAssessmentsTab = lazy(() =>
  import("@/features/assessments/components/admin/EmployeeAssessmentsTab").then((module) => ({
    default: module.EmployeeAssessmentsTab,
  })),
);

// Spec 020: ?tab=assessments (or another tab name) opens that tab first.
const PROFILE_TABS = [
  "profile",
  "professional",
  "workday",
  "schedule",
  "attendance",
  "fingerprints",
  "task-history",
  "requests",
  "payroll",
  "sessions",
  "assessments",
] as const;
type ProfileSearch = { tab?: (typeof PROFILE_TABS)[number] };

export const Route = createFileRoute("/_app/employees/$employeeId")({
  validateSearch: (search: Record<string, unknown>): ProfileSearch =>
    PROFILE_TABS.includes(search.tab as (typeof PROFILE_TABS)[number])
      ? { tab: search.tab as (typeof PROFILE_TABS)[number] }
      : {},
  component: EmployeeDetailPage,
});

function EmployeeDetailPage() {
  const tx = useAdminText();
  const { employeeId } = Route.useParams();
  const { can, scopedTeamIds, user: currentUser } = useAuth();
  const canSeeTasks = showsAuctionHouses(useAuctionStatus(Boolean(currentUser)).data);
  const taskBalance = useTaskBalance(employeeId, canSeeTasks);
  const queryClient = useQueryClient();
  const assessmentAccess = useAssessmentAccess();
  const { tab: firstTab } = Route.useSearch();
  const [activeTab, setActiveTab] = useState<string>(firstTab ?? "profile");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [previewScreenshotId, setPreviewScreenshotId] = useState<string | null>(null);
  const [downloadingScreenshotId, setDownloadingScreenshotId] = useState<string | null>(null);
  const [timelineDay, setTimelineDay] = useState(() => {
    return toDateKey(new Date());
  });
  const [attendanceMonth, setAttendanceMonth] = useState(() => reportingMonth());
  const [payrollMonth, setPayrollMonth] = useState(() => reportingMonth());
  const [selectedAttendanceDay, setSelectedAttendanceDay] = useState<string | null>(null);
  const [screenshotDay, setScreenshotDay] = useState<string | null>(null);
  const [applicationHistoryDay, setApplicationHistoryDay] = useState(() => toDateKey(new Date()));
  const [showAmounts, setShowAmounts] = useState(false);
  const canManageSchedule = can(permissions.breaksManage);
  const canSeeTerminal =
    currentUser &&
    hasHrAuthority(currentUser) &&
    currentUser.dataScope === "company" &&
    can(permissions.devicesManage) &&
    can(permissions.peopleView);
  const canViewPayroll = can(permissions.payrollView);
  const canManagePayroll = can(permissions.payrollManage);
  const scope = scopedTeamIds();
  const todayKey = toDateKey(new Date());
  const attendanceBounds = monthBounds(attendanceMonth);
  const timesheetStart = [
    reportingPeriod(todayKey).start,
    toDateKey(startOfWeek(new Date())),
  ].sort()[0];
  const {
    emp,
    sessions,
    activity,
    timeline,
    shots,
    ts,
    devs,
    teams,
    tasks,
    profile,
    attendance,
    attendanceDetail,
    leaveRequests,
    timeRequests,
    history,
  } = useEmployeeDetailData({
    employeeId,
    scope,
    activeTab,
    timelineDay,
    todayKey,
    screenshotDay,
    timesheetStart,
    attendanceMonth,
    attendanceBounds,
    selectedAttendanceDay,
  });
  const archiveMutation = useMutation({
    mutationFn: (details: PersonArchiveInput | null) =>
      details
        ? archivePerson("employee", employeeId, details)
        : restorePerson("employee", employeeId),
    onSuccess: async (result) => {
      toast.success(result.archived ? tx("Employee archived") : tx("Employee restored"));
      setArchiveOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["employee"] }),
        queryClient.invalidateQueries({ queryKey: ["employees"] }),
        queryClient.invalidateQueries({ queryKey: ["archived-employees"] }),
        queryClient.invalidateQueries({ queryKey: ["users"] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to change archive status")),
  });
  const payroll = useQuery({
    queryKey: ["employee-payroll-sheet", scope, employeeId, payrollMonth],
    queryFn: ({ signal }) =>
      getPayrollSheet({ month: payrollMonth, employee_id: employeeId }, signal),
    enabled: activeTab === "payroll" && canViewPayroll,
    staleTime: 5 * 60_000,
    retry: retryTransientRequest,
  });
  const payrollEntryId = payroll.data?.entries[0]?.id;
  const payrollDetail = useQuery({
    queryKey: ["employee-payroll-entry", scope, employeeId, payrollEntryId],
    queryFn: ({ signal }) => getPayrollEntry(payrollEntryId!, signal),
    enabled: activeTab === "payroll" && Boolean(payrollEntryId),
    staleTime: 5 * 60_000,
    retry: retryTransientRequest,
  });
  useEffect(() => {
    if (!showAmounts) return;
    const hide = () => setShowAmounts(false);
    const timer = window.setTimeout(hide, 30_000);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", hide);
    };
  }, [showAmounts]);

  if (emp.isError)
    return (
      <div role="alert" className="space-y-3 rounded-xl border border-border p-5">
        <BackButton fallbackHref="/people?tab=directory" />
        <p className="font-semibold">{tx("Employee profile could not be loaded.")}</p>
        <p className="text-sm text-muted-foreground">
          {emp.error instanceof Error ? emp.error.message : tx("Please try again.")}
        </p>
        <Button variant="outline" onClick={() => void emp.refetch()}>
          {tx("Try again")}
        </Button>
      </div>
    );
  if (!emp.data)
    return (
      <div role="status" className="text-sm text-muted-foreground">
        {tx("Loading employee profile...")}
      </div>
    );

  const e = emp.data;
  const showAssessments = profileTabVisible(assessmentAccess.data, e.teamIds);
  const canArchive = canArchiveEmployees(currentUser);
  const isOwnProfile = currentUser?.employeeId === e.id || currentUser?.trackedEmployeeId === e.id;
  const device = (devs.data ?? []).find((item) => item.id === e.currentDeviceId);
  const empTeams = (teams.data ?? []).filter((team) => e.teamIds.includes(team.id));
  const empShots = (shots.data ?? []).filter((screenshot) => screenshot.employeeId === e.id);
  const previewScreenshot =
    empShots.find((screenshot) => screenshot.id === previewScreenshotId) ?? null;
  const empTs = (ts.data ?? []).filter((timesheet) => timesheet.employeeId === e.id);
  const periodTotals = ts.data
    ? employeePeriodTotals(empTs, e.id, todayKey, toDateKey(startOfWeek(new Date())))
    : undefined;
  const todaySummary = periodTotals?.today;
  const weekSummary = periodTotals?.week;
  const monthSummary = periodTotals?.month;
  const employeeTasks = tasks.data?.items ?? [];

  return (
    <div>
      <BackButton
        fallbackHref="/people?tab=directory"
        variant="ghost"
        size="sm"
        className="mb-2 -ml-2"
      />
      <PageHeader
        title={e.name}
        description={tx("Employee profile · {0} · {1}", e.code, e.jobTitle || "No job title")}
        actions={
          <div className="flex items-center gap-2">
            {canSeeTasks && taskBalance.data && (
              <Button size="sm" variant="outline" onClick={() => setActiveTab("task-history")}>
                {taskBalance.data.balance} {tx("task pts")}
              </Button>
            )}
            <StatusBadge status={e.archived ? "archived" : employeeDisplayStatus(e)} />
            {!e.archived && (
              <Button asChild variant="outline" size="sm">
                <Link
                  to="/monitoring"
                  search={{ employeeId: e.id, day: todayKey, tab: "attendance" }}
                >
                  <MonitorCheck className="mr-2 h-4 w-4" />
                  {tx("Monitor")}
                </Link>
              </Button>
            )}
            {canArchive &&
              !isOwnProfile &&
              (e.archived ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={archiveMutation.isPending}
                  onClick={() => archiveMutation.mutate(null)}
                >
                  <ArchiveRestore className="mr-2 h-4 w-4" />
                  {tx("Restore")}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive"
                  disabled={archiveMutation.isPending}
                  onClick={() => setArchiveOpen(true)}
                >
                  <Archive className="mr-2 h-4 w-4" />
                  {tx("Archive")}
                </Button>
              ))}
          </div>
        }
      />
      {e.archived && (
        <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
          <span className="font-medium">{tx("Archived")}</span>
          {e.archiveReason ? ` · ${tx.label(ARCHIVE_REASON_LABELS[e.archiveReason])}` : ""}
          {e.lastWorkingDay ? " " + tx("· Last working day {0}", e.lastWorkingDay) : ""}
          <span className="text-muted-foreground">
            {" "}
            {tx("— hidden from current views; paid only through the last working day.")}
          </span>
        </div>
      )}
      <ArchiveEmployeeDialog
        open={archiveOpen}
        name={e.name}
        startDate={e.startDate}
        pending={archiveMutation.isPending}
        onOpenChange={setArchiveOpen}
        onConfirm={(details) => archiveMutation.mutate(details)}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="mb-4 flex-wrap">
          <TabsTrigger value="profile">{tx("Overview")}</TabsTrigger>
          <TabsTrigger value="professional">{tx("Professional profile")}</TabsTrigger>
          <TabsTrigger value="workday">{tx("Workday")}</TabsTrigger>
          <TabsTrigger value="schedule">{tx("Schedule & breaks")}</TabsTrigger>
          <TabsTrigger value="attendance">{tx("Attendance ledger")}</TabsTrigger>
          {canSeeTerminal && <TabsTrigger value="fingerprints">{tx("Fingerprints")}</TabsTrigger>}
          <TabsTrigger value="requests">{tx("Requests & leave")}</TabsTrigger>
          {canViewPayroll && <TabsTrigger value="payroll">{tx("Monthly payroll")}</TabsTrigger>}
          <TabsTrigger value="sessions">{tx("Sessions")}</TabsTrigger>
          <TabsTrigger value="screenshots">{tx("Screenshots")}</TabsTrigger>
          <TabsTrigger value="application-history">{tx("App & site history")}</TabsTrigger>
          <TabsTrigger value="timesheets">{tx("Timesheets")}</TabsTrigger>
          <TabsTrigger value="devices">{tx("Devices")}</TabsTrigger>
          {canSeeTasks && <TabsTrigger value="task-history">{tx("Task history")}</TabsTrigger>}
          <TabsTrigger value="activity">{tx("Activity")}</TabsTrigger>
          <TabsTrigger value="history">{tx("Change history")}</TabsTrigger>
          {showAssessments && <TabsTrigger value="assessments">{tx("Assessments")}</TabsTrigger>}
        </TabsList>

        <TabsContent value="professional">
          {activeTab === "professional" && (
            <ProfessionalProfile key={employeeId} employeeId={employeeId} />
          )}
        </TabsContent>
        <TabsContent value="profile">
          <div className="space-y-5">
            {ts.isError && (
              <div
                role="alert"
                className="flex items-center justify-between rounded-lg border p-3 text-sm"
              >
                <span>{tx("Recorded time totals could not be loaded or refreshed.")}</span>
                <Button variant="outline" onClick={() => void ts.refetch()}>
                  {tx("Retry time totals")}
                </Button>
              </div>
            )}
            <div className="grid gap-4 lg:grid-cols-3">
              {(
                [
                  ["Today", Clock3, todaySummary],
                  ["This week", CalendarDays, weekSummary],
                  ["This month", Star, monthSummary],
                ] as const
              ).map(([title, icon, total]) => (
                <EmployeeMetricCard
                  key={title}
                  title={title}
                  icon={icon}
                  totalSeconds={total?.totalSeconds}
                  activeSeconds={total?.activeSeconds}
                  idleSeconds={total?.idleSeconds}
                  points={total?.points}
                  screenshots={total?.screenshots}
                  loading={ts.isPending}
                />
              ))}
            </div>

            <Card>
              <CardHeader>
                <CardTitle>{tx("Today's activity")}</CardTitle>
                <p className="text-sm text-muted-foreground">
                  {tx("A manager-friendly preview of the employee's workday activity.")}
                </p>
              </CardHeader>
              <CardContent>
                <WorkdayTimeline timeline={timeline.data} />
              </CardContent>
            </Card>

            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)]">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <BriefcaseBusiness className="h-5 w-5 text-primary" />
                    {tx("Assigned tasks")}
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">
                    {tx("House tasks currently assigned to this employee.")}
                  </p>
                </CardHeader>
                <CardContent className="space-y-3">
                  {employeeTasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex flex-col gap-2 rounded-xl border border-border bg-card/70 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{task.name}</div>
                        <div className="text-sm text-muted-foreground">
                          {task.houseName || tx("No house")} · {task.teamName || tx("No team")}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold capitalize text-primary">
                          {task.stage.replace(/_/g, " ")}
                        </span>
                        {task.priority && (
                          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold capitalize text-muted-foreground">
                            {task.priority}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  {tasks.isPending && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {tx("Loading assigned tasks...")}
                    </p>
                  )}
                  {tasks.isError && (
                    <p role="alert" className="text-sm text-destructive">
                      {tx("Assigned tasks could not be loaded.")}
                    </p>
                  )}
                  {(tasks.data?.total ?? 0) > employeeTasks.length && (
                    <p className="text-xs text-muted-foreground">
                      {tx("Showing")} {employeeTasks.length} {tx("of")} {tasks.data?.total}{" "}
                      {tx("assigned tasks.")}
                    </p>
                  )}
                  {tasks.isSuccess && employeeTasks.length === 0 && (
                    <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                      {tx("No assigned tasks right now.")}
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Bell className="h-5 w-5 text-primary" />
                    {tx("Admin snapshot")}
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">
                    {tx("Admin-only context kept separate from the employee-facing preview.")}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="rounded-xl border border-border p-3">
                    <div className="mb-2 font-semibold">{tx("Profile")}</div>
                    <div className="space-y-2">
                      <Row k="Email" v={e.email} />
                      <Row k="Employee code" v={e.code} />
                      {e.terminalNumber && <Row k="MB20 terminal ID" v={e.terminalNumber} />}
                      <Row k="Job title" v={e.jobTitle || "-"} />
                      <Row k="Teams" v={empTeams.map((team) => team.name).join(", ") || "-"} />
                    </div>
                  </div>
                  <div className="rounded-xl border border-border p-3">
                    <div className="mb-2 font-semibold">{tx("Current status")}</div>
                    <div className="space-y-2">
                      <Row k="Status" v={<StatusBadge status={employeeDisplayStatus(e)} />} />
                      <Row k="Session start" v={formatDateTime(e.sessionStart)} />
                      <Row k="Last heartbeat" v={formatRelative(e.lastHeartbeat)} />
                      <Row k="Last screenshot" v={formatRelative(e.lastScreenshotAt)} />
                    </div>
                  </div>
                  <div className="rounded-xl border border-border p-3">
                    <div className="mb-2 font-semibold">{tx("Access & device")}</div>
                    <div className="space-y-2">
                      <Row
                        k="Password access"
                        v={e.portalAccessEnabled ? "Enabled" : "Invitation pending"}
                      />
                      <Row k="Portal last login" v={formatDateTime(e.portalLastLoginAt)} />
                      <Row k="Device" v={device?.name || e.currentDeviceName || "-"} />
                      <Row
                        k="Device status"
                        v={
                          device ? (
                            <StatusBadge status={device.status} />
                          ) : e.currentDeviceName ? (
                            "Reported by agent"
                          ) : (
                            "-"
                          )
                        }
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="workday">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
              <CardTitle>{tx("Workday activity")}</CardTitle>
              <DatePicker
                value={timelineDay}
                onChange={(value) => value && setTimelineDay(value)}
                clearable={false}
                className="w-44"
              />
            </CardHeader>
            <CardContent>
              <WorkdayTimeline timeline={timeline.data} />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="schedule">
          <ScheduleEditor
            employeeId={employeeId}
            profile={profile.data}
            canManage={canManageSchedule}
            onSaved={() => {
              void queryClient.invalidateQueries({
                queryKey: ["employee-work-profile", employeeId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["employee-attendance-range", employeeId],
              });
            }}
          />
        </TabsContent>

        {canSeeTasks && activeTab === "task-history" && (
          <TabsContent value="task-history">
            <TaskJournal key={employeeId} employee={employeeId} />
          </TabsContent>
        )}
        {canSeeTerminal && activeTab === "fingerprints" && (
          <TabsContent value="fingerprints">
            <PunchLedger
              key={currentUser.id + employeeId}
              employeeId={employeeId}
              onWorkday={(day) => {
                setTimelineDay(day);
                setActiveTab("workday");
              }}
            />
          </TabsContent>
        )}
        <TabsContent value="attendance">
          <div className="space-y-4">
            <Card>
              <CardContent className="flex flex-wrap items-end justify-between gap-3 p-4">
                <div className="space-y-1">
                  <Label htmlFor="employee-attendance-month">
                    {tx("Attendance cycle ending month")}
                  </Label>
                  <Input
                    id="employee-attendance-month"
                    type="month"
                    className="w-48"
                    value={attendanceMonth}
                    onChange={(event) => setAttendanceMonth(event.target.value)}
                  />
                </div>
                <Button
                  variant="outline"
                  disabled={!attendance.data?.rows.length}
                  onClick={() => attendance.data && downloadAttendanceCsv(attendance.data)}
                >
                  <FileSpreadsheet className="mr-2 h-4 w-4" />
                  {tx("Export monthly attendance")}
                </Button>
              </CardContent>
            </Card>
            {attendance.data && (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
                <CompactMetric
                  label={tx("Worked days")}
                  value={attendance.data.summary.workedDays}
                />
                <CompactMetric label={tx("Leave days")} value={attendance.data.summary.leaveDays} />
                <CompactMetric
                  label={tx("Payable")}
                  value={tx.time(formatSeconds(attendance.data.summary.payableSeconds))}
                />
                <CompactMetric
                  label={tx("Idle")}
                  value={tx.time(formatSeconds(attendance.data.summary.idleSeconds))}
                />
                <CompactMetric
                  label={tx("Approved overtime")}
                  value={tx.time(formatSeconds(attendance.data.summary.approvedOvertimeSeconds))}
                />
                <CompactMetric
                  label={tx("Screenshots")}
                  value={attendance.data.summary.screenshots}
                />
              </div>
            )}
            <Card className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Date")}</TableHead>
                    <TableHead>{tx("Scheduled")}</TableHead>
                    <TableHead>{tx("Started / ended")}</TableHead>
                    <TableHead>{tx("Normal")}</TableHead>
                    <TableHead>{tx("Idle")}</TableHead>
                    <TableHead>{tx("Manual")}</TableHead>
                    <TableHead>{tx("Late")}</TableHead>
                    <TableHead>{tx("Overtime")}</TableHead>
                    <TableHead>{tx("Payable")}</TableHead>
                    <TableHead>{tx("Status")}</TableHead>
                    <TableHead className="text-right">{tx("Actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {attendance.isLoading &&
                    Array.from({ length: 7 }).map((_, index) => (
                      <TableRow key={index}>
                        <TableCell colSpan={11}>
                          <div className="h-9 animate-pulse rounded bg-muted" />
                        </TableCell>
                      </TableRow>
                    ))}
                  {(attendance.data?.rows ?? []).map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-semibold">{row.date}</TableCell>
                      <TableCell>
                        {tx.time(formatClock(row.scheduledStartAt, row.timezone))} –{" "}
                        {tx.time(formatClock(row.scheduledEndAt, row.timezone))}
                      </TableCell>
                      <TableCell>
                        {tx.time(
                          formatAttendanceStart(
                            row.actualFirstActivityAt,
                            row.timezone,
                            row.continuedFromPreviousDay,
                            row.continuedSessionStartedAt,
                          ),
                        )}{" "}
                        – {tx.time(formatClock(row.actualLastActivityAt, row.timezone, row.date))}
                        <span
                          className={`block text-xs ${
                            row.isRunning
                              ? "font-semibold text-emerald-700"
                              : "text-muted-foreground"
                          }`}
                        >
                          {tx.time(
                            formatSessionStatus(
                              row.isRunning,
                              row.actualSignOutAt,
                              row.timezone,
                              row.date,
                            ),
                          )}
                        </span>
                      </TableCell>
                      <TableCell>{tx.time(formatSeconds(row.normalWorkedSeconds))}</TableCell>
                      <TableCell>{tx.time(formatSeconds(row.idleSeconds))}</TableCell>
                      <TableCell>
                        {tx.time(formatSeconds(row.approvedManualSeconds))}
                        {row.pendingManualSeconds > 0 && (
                          <span className="block text-xs text-amber-700">
                            {tx.time(formatSeconds(row.pendingManualSeconds))} {tx("pending")}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>{tx.time(formatSeconds(row.deductibleLateSeconds))}</TableCell>
                      <TableCell>
                        {tx.time(formatSeconds(row.recordedOvertimeSeconds))}
                        <span className="block text-xs text-muted-foreground">
                          {tx.time(formatSeconds(row.approvedOvertimeSeconds))} {tx("approved")}
                        </span>
                      </TableCell>
                      <TableCell className="font-semibold">
                        {tx.time(formatSeconds(row.totalPayableSeconds))}
                      </TableCell>
                      <TableCell>
                        <AttendanceStatusBadges
                          status={row.status}
                          deductibleLateSeconds={row.deductibleLateSeconds}
                          earlyLeaveSeconds={row.earlyLeaveSeconds}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedAttendanceDay(row.date)}
                          >
                            <Eye className="mr-1 h-3.5 w-3.5" />
                            {tx("Day")}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={row.screenshotCount === 0}
                            onClick={() => {
                              setScreenshotDay(row.date);
                              setActiveTab("screenshots");
                            }}
                          >
                            <Camera className="mr-1 h-3.5 w-3.5" />
                            {row.screenshotCount}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setApplicationHistoryDay(row.date);
                              setActiveTab("application-history");
                            }}
                          >
                            <History className="mr-1 h-3.5 w-3.5" />
                            {tx("History")}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="requests">
          <div className="grid gap-4 xl:grid-cols-2">
            <RequestList
              title={tx("Leave requests")}
              items={(leaveRequests.data ?? [])
                .filter((item) => item.employeeId === employeeId)
                .map((item) => ({
                  id: item.id,
                  title: tx("{0} leave", item.leaveType),
                  period: `${item.startDate} → ${item.endDate}`,
                  detail: tx(
                    "{0} working day(s){1}",
                    item.requestedDays,
                    item.reason ? ` · ${item.reason}` : "",
                  ),
                  status: item.status,
                  reviewedBy: item.reviewedByName,
                }))}
            />
            <RequestList
              title={tx("Time requests")}
              items={(timeRequests.data ?? []).map((item) => ({
                id: item.id,
                title: (item.requestType ?? "manual_time").replace(/_/g, " "),
                period: item.requestedDate,
                detail: tx("{0}m · {1}", item.requestedMinutes, item.reason),
                status: item.status,
                reviewedBy: item.reviewedByName,
              }))}
            />
          </div>
        </TabsContent>

        {canViewPayroll && (
          <TabsContent value="payroll">
            <div className="space-y-4">
              <Card>
                <CardContent className="flex flex-wrap items-end justify-between gap-3 p-4">
                  <div className="space-y-1">
                    <Label htmlFor="employee-payroll-month">
                      {tx("Payroll cycle ending month")}
                    </Label>
                    <Input
                      id="employee-payroll-month"
                      type="month"
                      className="w-52"
                      value={payrollMonth}
                      onChange={(event) => setPayrollMonth(event.target.value)}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setShowAmounts((current) => !current)}>
                      {showAmounts ? (
                        <EyeOff className="mr-2 h-4 w-4" />
                      ) : (
                        <Eye className="mr-2 h-4 w-4" />
                      )}
                      {showAmounts ? tx("Hide salary") : tx("Show salary")}
                    </Button>
                    <Button asChild>
                      <Link to="/payroll">
                        <FileSpreadsheet className="mr-2 h-4 w-4" />
                        {tx("Open payroll workspace")}
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
              {payrollDetail.data ? (
                <EmployeePayrollSummary
                  entry={payrollDetail.data}
                  showAmounts={showAmounts}
                  canManage={canManagePayroll}
                  onSaved={() =>
                    Promise.all([
                      queryClient.invalidateQueries({
                        queryKey: ["employee-payroll-entry", payrollEntryId],
                      }),
                      queryClient.invalidateQueries({
                        queryKey: ["employee-payroll-sheet", employeeId],
                      }),
                      queryClient.invalidateQueries({
                        queryKey: ["employee-change-history", employeeId],
                      }),
                    ]).then(() => undefined)
                  }
                />
              ) : (
                <Card>
                  <CardContent className="p-8 text-center text-sm text-muted-foreground">
                    {payroll.isLoading
                      ? tx("Calculating this payroll cycle…")
                      : tx("No payroll entry is available for this cycle.")}
                  </CardContent>
                </Card>
              )}
            </div>
          </TabsContent>
        )}

        <TabsContent value="sessions">
          <Card>
            <CardContent className="p-0">
              <div className="divide-y divide-border text-sm">
                {(sessions.data ?? []).map((session) => (
                  <div key={session.id} className="grid grid-cols-4 gap-2 px-4 py-3">
                    <div>{tx.time(formatDateTime(session.startedAt))}</div>
                    <div className="text-muted-foreground">
                      {session.endedAt
                        ? tx.time(formatDateTime(session.endedAt))
                        : tx("Still running - no sign-out yet")}
                    </div>
                    <div>
                      {tx("Active")} {tx.time(formatMinutes(session.activeMinutes))}
                    </div>
                    <div className="text-right">
                      {session.screenshotCount} {tx("screenshots")}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="screenshots">
          <Card className="mb-4">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <p className="font-semibold">{tx("Screenshot evidence")}</p>
                <p className="text-sm text-muted-foreground">
                  {screenshotDay
                    ? tx("Showing captures for {0}", screenshotDay)
                    : tx("Showing latest captures")}
                </p>
              </div>
              {screenshotDay && (
                <Button variant="outline" onClick={() => setScreenshotDay(null)}>
                  {tx("Show all recent")}
                </Button>
              )}
            </CardContent>
          </Card>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {empShots.slice(0, 12).map((screenshot) => (
              <div
                key={screenshot.id}
                className="overflow-hidden rounded-lg border bg-card shadow-sm"
              >
                <button
                  type="button"
                  className="block w-full"
                  onClick={() => setPreviewScreenshotId(screenshot.id)}
                  aria-label={tx("Preview screenshot")}
                >
                  <ProtectedImage
                    src={screenshot.thumbnailUrl}
                    alt={tx("Screenshot captured at {0}", formatDateTime(screenshot.capturedAt))}
                    className="aspect-video w-full object-cover"
                  />
                </button>
                <div className="space-y-3 p-3">
                  <p className="truncate text-xs text-muted-foreground">
                    {tx.time(formatDateTime(screenshot.capturedAt))}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPreviewScreenshotId(screenshot.id)}
                    >
                      <Eye className="mr-1.5 h-3.5 w-3.5" />
                      {tx("Preview")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={downloadingScreenshotId === screenshot.id}
                      onClick={async () => {
                        setDownloadingScreenshotId(screenshot.id);
                        try {
                          await downloadScreenshot(screenshot);
                        } finally {
                          setDownloadingScreenshotId(null);
                        }
                      }}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      {tx("Download")}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
            {empShots.length === 0 && (
              <p className="text-sm text-muted-foreground col-span-full">{tx("No screenshots.")}</p>
            )}
          </div>
        </TabsContent>

        <TabsContent value="application-history">
          <ApplicationHistoryPanel
            employeeId={employeeId}
            day={applicationHistoryDay}
            onDayChange={setApplicationHistoryDay}
          />
        </TabsContent>

        <TabsContent value="timesheets">
          <Card>
            <CardContent className="p-0">
              <div className="divide-y divide-border text-sm">
                {empTs.map((timesheet) => (
                  <div key={timesheet.id} className="grid grid-cols-4 gap-2 px-4 py-3">
                    <div>{timesheet.date}</div>
                    <div>{tx.time(formatMinutes(timesheet.totalMinutes))}</div>
                    <div className="text-muted-foreground">
                      {tx.time(formatMinutes(timesheet.idleMinutes))} {tx("idle")}
                    </div>
                    <div className="text-right">
                      <StatusBadge status={timesheet.status} />
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="devices">
          <Card>
            <CardContent className="p-4 text-sm">
              {device ? (
                <div>
                  {device.name} - {device.os} - {device.agentVersion}
                </div>
              ) : (
                <p className="text-muted-foreground">{tx("No device.")}</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="activity">
          <Card>
            <CardContent className="p-0">
              <div className="divide-y divide-border text-sm">
                {(activity.data ?? []).map((event) => (
                  <div key={event.id} className="flex justify-between px-4 py-3">
                    <span className="capitalize">{event.type.replace(/_/g, " ")}</span>
                    <span className="text-muted-foreground">
                      {tx.time(formatRelative(event.at))}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="history">
          <Card>
            <CardHeader>
              <CardTitle>{tx("Auditable change history")}</CardTitle>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Who changed this employee, when it changed, and the saved before/after context.",
                )}
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {(history.data ?? []).map((item) => (
                <div
                  key={item.id}
                  className="grid gap-2 rounded-xl border p-3 md:grid-cols-[180px_1fr_auto]"
                >
                  <div>
                    <p className="font-semibold capitalize">{item.action.replace(/_/g, " ")}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.entityType.replace(/_/g, " ")}
                    </p>
                  </div>
                  <div className="min-w-0 text-sm">
                    <p>
                      {tx("Changed by")} <span className="font-semibold">{item.actorName}</span>
                    </p>
                    <p className="break-words text-xs text-muted-foreground">
                      {summarizeAuditDetails(item.details)}
                    </p>
                  </div>
                  <time className="text-xs text-muted-foreground">
                    {tx.time(formatDateTime(item.at))}
                  </time>
                </div>
              ))}
              {!history.isLoading && (history.data ?? []).length === 0 && (
                <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {tx("No saved changes for this employee yet.")}
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        {showAssessments && (
          <TabsContent value="assessments">
            {activeTab === "assessments" && (
              <Suspense
                fallback={
                  <p className="text-sm text-muted-foreground">{tx("Loading assessments…")}</p>
                }
              >
                <EmployeeAssessmentsTab key={employeeId} employeeId={employeeId} />
              </Suspense>
            )}
          </TabsContent>
        )}
      </Tabs>
      <Dialog
        open={Boolean(selectedAttendanceDay)}
        onOpenChange={(open) => !open && setSelectedAttendanceDay(null)}
      >
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {tx("Daily attendance ·")} {selectedAttendanceDay ?? ""}
            </DialogTitle>
            <DialogDescription>
              {tx(
                "Schedule, actual start and end, payable time, requests, and captured evidence for this day.",
              )}
            </DialogDescription>
          </DialogHeader>
          {attendanceDetail.data ? (
            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <CompactMetric
                  label={tx("Scheduled")}
                  value={`${tx.time(
                    formatClock(
                      attendanceDetail.data.scheduledStartAt,
                      attendanceDetail.data.timezone,
                    ),
                  )} – ${tx.time(
                    formatClock(
                      attendanceDetail.data.scheduledEndAt,
                      attendanceDetail.data.timezone,
                    ),
                  )}`}
                />
                <CompactMetric
                  label={tx("Started")}
                  value={tx.time(
                    formatAttendanceStart(
                      attendanceDetail.data.actualFirstActivityAt,
                      attendanceDetail.data.timezone,
                      attendanceDetail.data.continuedFromPreviousDay,
                      attendanceDetail.data.continuedSessionStartedAt,
                    ),
                  )}
                />
                <CompactMetric
                  label={tx("Session")}
                  value={tx.time(
                    formatSessionStatus(
                      attendanceDetail.data.isRunning,
                      attendanceDetail.data.actualSignOutAt,
                      attendanceDetail.data.timezone,
                    ),
                  )}
                />
                <CompactMetric
                  label={tx("Payable")}
                  value={tx.time(formatSeconds(attendanceDetail.data.totalPayableSeconds))}
                />
                <CompactMetric
                  label={tx("Approved overtime")}
                  value={tx.time(formatSeconds(attendanceDetail.data.approvedOvertimeSeconds))}
                />
              </div>
              <WorkdayTimeline timeline={attendanceDetail.data.timeline} />
              <div className="flex justify-end">
                <div className="flex flex-wrap gap-2">
                  {selectedAttendanceDay && (
                    <CorrectAttendanceButton
                      employeeId={employeeId}
                      workDate={selectedAttendanceDay}
                      attendance={attendanceDetail.data}
                      buttonVariant="outline"
                      buttonSize="default"
                      onSaved={async () => {
                        await Promise.all([
                          queryClient.invalidateQueries({
                            queryKey: ["employee-attendance-day", employeeId],
                          }),
                          queryClient.invalidateQueries({
                            queryKey: ["employee-attendance-range", employeeId],
                          }),
                          queryClient.invalidateQueries({
                            queryKey: ["employee-change-history", employeeId],
                          }),
                          queryClient.invalidateQueries({
                            queryKey: ["employee-payroll-sheet", employeeId],
                          }),
                        ]);
                      }}
                    />
                  )}
                  <Button
                    variant="outline"
                    onClick={() => {
                      setScreenshotDay(selectedAttendanceDay);
                      setSelectedAttendanceDay(null);
                      setActiveTab("screenshots");
                    }}
                  >
                    <Camera className="mr-2 h-4 w-4" />
                    {tx("View this day's screenshots")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!selectedAttendanceDay}
                    onClick={() => {
                      if (selectedAttendanceDay) {
                        setApplicationHistoryDay(selectedAttendanceDay);
                      }
                      setSelectedAttendanceDay(null);
                      setActiveTab("application-history");
                    }}
                  >
                    <History className="mr-2 h-4 w-4" />
                    {tx("View app & site history")}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="h-52 animate-pulse rounded bg-muted" />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(previewScreenshot)}
        onOpenChange={(open) => !open && setPreviewScreenshotId(null)}
      >
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle>{tx("Screenshot preview")}</DialogTitle>
            <DialogDescription>
              {previewScreenshot ? tx.time(formatDateTime(previewScreenshot.capturedAt)) : ""}
            </DialogDescription>
          </DialogHeader>
          {previewScreenshot && (
            <div className="space-y-4">
              <ProtectedImage
                src={previewScreenshot.fullUrl}
                alt={tx("Screenshot captured at {0}", formatDateTime(previewScreenshot.capturedAt))}
                className="max-h-[70vh] w-full rounded-lg object-contain"
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  loading={downloadingScreenshotId === previewScreenshot.id}
                  onClick={async () => {
                    setDownloadingScreenshotId(previewScreenshot.id);
                    try {
                      await downloadScreenshot(previewScreenshot);
                    } finally {
                      setDownloadingScreenshotId(null);
                    }
                  }}
                >
                  <Download className="mr-2 h-4 w-4" />
                  {tx("Download")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type EditableBreak = {
  name: string;
  start_time: string;
  end_time: string;
  paid: boolean;
};

function ScheduleEditor({
  employeeId,
  profile,
  canManage,
  onSaved,
}: {
  employeeId: string;
  profile?: WorkProfile;
  canManage: boolean;
  onSaved: () => void;
}) {
  const tx = useAdminText();
  const [scheduleType, setScheduleType] = useState<"fixed" | "flexible">("fixed");
  const [shiftStart, setShiftStart] = useState("");
  const [shiftEnd, setShiftEnd] = useState("");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [dailyHours, setDailyHours] = useState(8);
  const [workingDays, setWorkingDays] = useState<number[]>([]);
  const [lateGrace, setLateGrace] = useState(15);
  const [earlyLeave, setEarlyLeave] = useState(120);
  const [breaks, setBreaks] = useState<EditableBreak[]>([]);

  useEffect(() => {
    if (!profile) return;
    setScheduleType(profile.scheduleType === "flexible" ? "flexible" : "fixed");
    setShiftStart(profile.shiftStart ?? "");
    setShiftEnd(profile.shiftEnd ?? "");
    setWindowStart(profile.flexibleWindowStart?.slice(0, 5) ?? "");
    setWindowEnd(profile.flexibleWindowEnd?.slice(0, 5) ?? "");
    setDailyHours((profile.requiredDailyMinutes ?? 480) / 60);
    setWorkingDays(profile.workingDays ?? []);
    setLateGrace(profile.lateGraceMinutes ?? 15);
    setEarlyLeave(profile.weeklyEarlyLeaveMinutes ?? 120);
    setBreaks(
      (profile.breakRules ?? []).map((item) => ({
        name: item.name,
        start_time: item.start_time?.slice(0, 5) ?? "",
        end_time: item.end_time?.slice(0, 5) ?? "",
        paid: item.paid,
      })),
    );
  }, [profile]);

  const save = useMutation({
    mutationFn: () =>
      updateWorkProfile(employeeId, {
        scheduleType,
        shiftStart,
        shiftEnd,
        workingDays,
        weeklyOffDays: [0, 1, 2, 3, 4, 5, 6].filter((day) => !workingDays.includes(day)),
        ...(flexible
          ? {
              requiredDailyMinutes: Math.round(dailyHours * 60),
              flexibleWindowStart: windowStart || null,
              flexibleWindowEnd: windowEnd || null,
            }
          : { requiredDailyMinutes: minutesBetween(shiftStart, shiftEnd) }),
        lateGraceMinutes: lateGrace,
        weeklyEarlyLeaveMinutes: earlyLeave,
        breakRules: breaks.map((item) => ({
          ...item,
          anchor: "fixed" as const,
          minutes: minutesBetween(item.start_time, item.end_time),
        })),
      }),
    onSuccess: () => {
      toast.success(tx("Schedule and break rules saved"));
      onSaved();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tx("Could not save")),
  });

  const flexible = scheduleType === "flexible";
  const bankMinutes = breaks
    .filter((item) => item.paid)
    .reduce((total, item) => total + minutesBetween(item.start_time, item.end_time), 0);

  if (!profile) {
    return <div className="h-72 animate-pulse rounded-xl bg-muted" />;
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings2 className="h-5 w-5 text-primary" />
            {tx("Work schedule")}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {flexible
              ? tx(
                  "The daily hours can be worked at any time inside the allowed window. Time after the daily hours is extra time, and there is no lateness or early leave.",
                )
              : tx(
                  "These hours define regular time, lateness, early leave, and when overtime starts.",
                )}
          </p>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="md:col-span-2 xl:col-span-4">
            <Label>{tx("Schedule type")}</Label>
            <div
              className="mt-2 inline-flex gap-2"
              role="radiogroup"
              aria-label={tx("Schedule type")}
            >
              {(
                [
                  ["fixed", "Fixed shift"],
                  ["flexible", "Flexible hours"],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={scheduleType === value}
                  variant={scheduleType === value ? "default" : "outline"}
                  disabled={!canManage}
                  onClick={() => setScheduleType(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
          {flexible ? (
            <>
              <FieldInput
                label={tx("Daily hours")}
                type="number"
                value={dailyHours}
                disabled={!canManage}
                onChange={(value) => setDailyHours(Number(value))}
              />
              <FieldInput
                label={tx("Allowed from (optional)")}
                type="time"
                value={windowStart}
                disabled={!canManage}
                onChange={setWindowStart}
              />
              <FieldInput
                label={tx("Allowed until (optional)")}
                type="time"
                value={windowEnd}
                disabled={!canManage}
                onChange={setWindowEnd}
              />
              <p className="self-end pb-2 text-sm text-muted-foreground">
                {windowStart || windowEnd
                  ? tx(
                      "Work between {0} and {1} counts toward the daily hours.",
                      windowStart || "00:00",
                      windowEnd || "24:00",
                    )
                  : tx("Leave both empty so any hour of the day counts.")}
              </p>
            </>
          ) : (
            <>
              <FieldInput
                label={tx("Shift starts")}
                type="time"
                value={shiftStart}
                disabled={!canManage}
                onChange={setShiftStart}
              />
              <FieldInput
                label={tx("Shift ends")}
                type="time"
                value={shiftEnd}
                disabled={!canManage}
                onChange={setShiftEnd}
              />
              <FieldInput
                label={tx("Late grace (minutes)")}
                type="number"
                value={lateGrace}
                disabled={!canManage}
                onChange={(value) => setLateGrace(Number(value))}
              />
              <FieldInput
                label={tx("Weekly early-leave allowance")}
                type="number"
                value={earlyLeave}
                disabled={!canManage}
                onChange={(value) => setEarlyLeave(Number(value))}
              />
            </>
          )}
          <div className="md:col-span-2 xl:col-span-4">
            <Label>{tx("Working days")}</Label>
            <div className="mt-2 flex flex-wrap gap-2">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, day) => (
                <label
                  key={label}
                  className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                >
                  <Checkbox
                    checked={workingDays.includes(day)}
                    disabled={!canManage}
                    onCheckedChange={(checked) =>
                      setWorkingDays((current) =>
                        checked
                          ? [...new Set([...current, day])].sort()
                          : current.filter((item) => item !== day),
                      )
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>{tx("Paid and unpaid breaks")}</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              {flexible
                ? tx(
                    "With flexible hours, paid breaks become a break bank of {0} minutes the employee can take at any time (Pause first, then idle).",
                    bankMinutes,
                  )
                : tx(
                    "Breaks must remain inside the scheduled shift and are used by attendance and payroll.",
                  )}
            </p>
          </div>
          {canManage && (
            <Button
              variant="outline"
              onClick={() =>
                setBreaks((current) => [
                  ...current,
                  {
                    name: "Break",
                    start_time: "",
                    end_time: "",
                    paid: true,
                  },
                ])
              }
            >
              <Plus className="mr-2 h-4 w-4" />
              {tx("Add break")}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {breaks.map((item, index) => (
            <div
              key={`${index}-${item.name}`}
              className="grid gap-3 rounded-xl border p-3 md:grid-cols-[1fr_130px_130px_auto_auto]"
            >
              <Input
                value={item.name}
                disabled={!canManage}
                placeholder={tx("Break name")}
                onChange={(event) =>
                  setBreaks((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, name: event.target.value } : row,
                    ),
                  )
                }
              />
              <Input
                type="time"
                value={item.start_time}
                disabled={!canManage}
                onChange={(event) =>
                  setBreaks((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, start_time: event.target.value } : row,
                    ),
                  )
                }
              />
              <Input
                type="time"
                value={item.end_time}
                disabled={!canManage}
                onChange={(event) =>
                  setBreaks((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index ? { ...row, end_time: event.target.value } : row,
                    ),
                  )
                }
              />
              <label className="flex items-center gap-2 whitespace-nowrap text-sm">
                <Checkbox
                  checked={item.paid}
                  disabled={!canManage}
                  onCheckedChange={(checked) =>
                    setBreaks((current) =>
                      current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, paid: checked === true } : row,
                      ),
                    )
                  }
                />
                {item.paid ? tx("Paid") : tx("Unpaid")}
              </label>
              {canManage && (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() =>
                    setBreaks((current) => current.filter((_, rowIndex) => rowIndex !== index))
                  }
                  aria-label={tx("Remove break")}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
          {breaks.length === 0 && (
            <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
              {tx("No scheduled breaks.")}
            </p>
          )}
        </CardContent>
      </Card>
      {canManage && (
        <div className="flex justify-end">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            <Save className="mr-2 h-4 w-4" />
            {tx("Save schedule")}
          </Button>
        </div>
      )}
    </div>
  );
}

function FieldInput({
  label,
  value,
  onChange,
  type,
  disabled,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  type: "time" | "number";
  disabled: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input
        type={type}
        min={type === "number" ? 0 : undefined}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function RequestList({
  title,
  items,
}: {
  title: string;
  items: Array<{
    id: string;
    title: string;
    period: string;
    detail: string;
    status: string;
    reviewedBy?: string;
  }>;
}) {
  const tx = useAdminText();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.map((item) => (
          <div key={item.id} className="rounded-xl border p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold capitalize">{item.title}</p>
                <p className="text-sm text-muted-foreground">{item.period}</p>
              </div>
              <StatusBadge status={item.status as never} />
            </div>
            <p className="mt-2 text-sm">{item.detail}</p>
            {item.reviewedBy && (
              <p className="mt-2 text-xs text-muted-foreground">
                {tx("Reviewed by")} {item.reviewedBy}
              </p>
            )}
          </div>
        ))}
        {items.length === 0 && (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {tx("No requests in this section.")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function EmployeePayrollSummary({
  entry,
  showAmounts,
  canManage,
  onSaved,
}: {
  entry: PayrollEntry;
  showAmounts: boolean;
  canManage: boolean;
  onSaved: () => Promise<void>;
}) {
  const tx = useAdminText();
  const [deductLateness, setDeductLateness] = useState(entry.deduct_lateness);
  const [latenessAmount, setLatenessAmount] = useState(String(entry.lateness_deduction_amount));
  const [latenessNote, setLatenessNote] = useState(entry.lateness_note ?? "");
  const [deductIdle, setDeductIdle] = useState(entry.deduct_idle);
  const [idleAmount, setIdleAmount] = useState(String(entry.idle_deduction_amount));
  const [idleNote, setIdleNote] = useState(entry.idle_note ?? "");
  const [overtimeDecision, setOvertimeDecision] = useState(entry.overtime_decision);
  const [overtimeMultiplier, setOvertimeMultiplier] = useState(String(entry.overtime_multiplier));
  const [overtimeNote, setOvertimeNote] = useState(entry.overtime_note ?? "");
  const [bonusAmount, setBonusAmount] = useState(String(entry.bonus_amount));
  const [deductionAmount, setDeductionAmount] = useState(String(entry.additional_deduction_amount));
  const [adjustmentNote, setAdjustmentNote] = useState(entry.adjustment_note ?? "");

  useEffect(() => {
    setDeductLateness(entry.deduct_lateness);
    setLatenessAmount(String(entry.lateness_deduction_amount));
    setLatenessNote(entry.lateness_note ?? "");
    setDeductIdle(entry.deduct_idle);
    setIdleAmount(String(entry.idle_deduction_amount));
    setIdleNote(entry.idle_note ?? "");
    setOvertimeDecision(entry.overtime_decision);
    setOvertimeMultiplier(String(entry.overtime_multiplier));
    setOvertimeNote(entry.overtime_note ?? "");
    setBonusAmount(String(entry.bonus_amount));
    setDeductionAmount(String(entry.additional_deduction_amount));
    setAdjustmentNote(entry.adjustment_note ?? "");
  }, [entry]);

  const save = useMutation({
    mutationFn: () =>
      updatePayrollEntry(entry.id, {
        deduct_lateness: deductLateness,
        lateness_deduction_amount: Number(latenessAmount) || 0,
        lateness_note: latenessNote,
        deduct_idle: deductIdle,
        idle_deduction_amount: Number(idleAmount) || 0,
        idle_note: idleNote,
        overtime_decision: overtimeDecision,
        overtime_multiplier: Number(overtimeMultiplier) || 1,
        overtime_note: overtimeNote,
        bonus_amount: Number(bonusAmount) || 0,
        additional_deduction_amount: Number(deductionAmount) || 0,
        adjustment_note: adjustmentNote,
      }),
    onSuccess: async () => {
      toast.success(tx("Payroll decisions recalculated and saved."));
      await onSaved();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Could not save payroll decisions.")),
  });
  const editable = canManage && !["locked", "paid"].includes(entry.status);
  const money = (value: number) =>
    showAmounts
      ? new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: entry.currency,
          maximumFractionDigits: 2,
        }).format(value)
      : `•••••• ${entry.currency}`;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <CompactMetric label={tx("Base salary")} value={money(entry.base_salary)} />
        <CompactMetric label={tx("Overtime pay")} value={money(entry.overtime_amount)} />
        <CompactMetric label={tx("Bonuses")} value={money(entry.total_bonuses)} />
        <CompactMetric label={tx("Deductions")} value={money(entry.total_deductions)} />
        <CompactMetric label={tx("Final salary")} value={money(entry.final_salary)} emphasis />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{tx("Attendance-to-payroll calculation")}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Recorded evidence stays separate from management decisions so pending or rejected time never changes pay silently.",
            )}
          </p>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <CompactMetric
            label={tx("Expected")}
            value={tx.time(formatSeconds(entry.expected_seconds))}
          />
          <CompactMetric
            label={tx("Regular payable")}
            value={tx.time(formatSeconds(entry.normal_seconds))}
          />
          <CompactMetric
            label={tx("Manual approved")}
            value={tx.time(formatSeconds(entry.approved_manual_seconds))}
          />
          <CompactMetric
            label={tx("Manual pending")}
            value={tx.time(formatSeconds(entry.pending_manual_seconds))}
          />
          <CompactMetric
            label={tx("Paid breaks")}
            value={tx.time(formatSeconds(entry.paid_break_seconds))}
          />
          <CompactMetric label={tx("Idle")} value={tx.time(formatSeconds(entry.idle_seconds))} />
          <CompactMetric label={tx("Late")} value={`${entry.late_minutes}m`} />
          <CompactMetric
            label={tx("Overtime")}
            value={tx(
              "{0} recorded · {1} approved",
              tx.time(formatSeconds(entry.recorded_overtime_seconds)),
              tx.time(formatSeconds(entry.approved_overtime_seconds)),
            )}
          />
        </CardContent>
      </Card>
      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>{tx("HR payroll decisions")}</CardTitle>
            <p className="text-sm text-muted-foreground">
              {tx(
                "Evidence is shown above. These explicit decisions determine deductions, overtime payment, and the final salary. Locked and paid runs are immutable.",
              )}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 xl:grid-cols-3">
              <PayrollDecisionBox
                title={tx("Lateness · {0}m", entry.late_minutes)}
                checked={deductLateness}
                onChecked={setDeductLateness}
                amount={latenessAmount}
                onAmount={setLatenessAmount}
                note={latenessNote}
                onNote={setLatenessNote}
                disabled={!editable}
              />
              <PayrollDecisionBox
                title={tx("Idle · {0}", tx.time(formatSeconds(entry.idle_seconds)))}
                checked={deductIdle}
                onChecked={setDeductIdle}
                amount={idleAmount}
                onAmount={setIdleAmount}
                note={idleNote}
                onNote={setIdleNote}
                disabled={!editable}
              />
              <div className="space-y-3 rounded-xl border p-4">
                <p className="font-semibold">
                  {tx("Overtime ·")} {tx.time(formatSeconds(entry.recorded_overtime_seconds))}
                </p>
                <div className="space-y-1.5">
                  <Label>{tx("Decision")}</Label>
                  <select
                    className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                    value={overtimeDecision}
                    disabled={!editable}
                    onChange={(event) =>
                      setOvertimeDecision(event.target.value as "pending" | "paid" | "rejected")
                    }
                  >
                    <option value="pending">{tx("Pending — record only")}</option>
                    <option value="paid">{tx("Approve and pay")}</option>
                    <option value="rejected">{tx("Reject payment")}</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label>{tx("Rate multiplier")}</Label>
                  <Input
                    type="number"
                    min={0}
                    max={10}
                    step={0.25}
                    value={overtimeMultiplier}
                    disabled={!editable}
                    onChange={(event) => setOvertimeMultiplier(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>{tx("Decision note")}</Label>
                  <Input
                    value={overtimeNote}
                    disabled={!editable}
                    placeholder={tx("Required when paying or rejecting")}
                    onChange={(event) => setOvertimeNote(event.target.value)}
                  />
                </div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{tx("Bonus")}</Label>
                <Input
                  type="number"
                  min={0}
                  value={bonusAmount}
                  disabled={!editable}
                  onChange={(event) => setBonusAmount(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>{tx("Additional deduction")}</Label>
                <Input
                  type="number"
                  min={0}
                  value={deductionAmount}
                  disabled={!editable}
                  onChange={(event) => setDeductionAmount(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>{tx("Adjustment reason")}</Label>
                <Input
                  value={adjustmentNote}
                  disabled={!editable}
                  placeholder={tx("Required when adding a deduction")}
                  onChange={(event) => setAdjustmentNote(event.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button loading={save.isPending} disabled={!editable} onClick={() => save.mutate()}>
                <Save className="mr-2 h-4 w-4" />
                {tx("Save and recalculate")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function PayrollDecisionBox({
  title,
  checked,
  onChecked,
  amount,
  onAmount,
  note,
  onNote,
  disabled,
}: {
  title: string;
  checked: boolean;
  onChecked: (value: boolean) => void;
  amount: string;
  onAmount: (value: string) => void;
  note: string;
  onNote: (value: string) => void;
  disabled: boolean;
}) {
  const tx = useAdminText();
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <label className="flex items-center justify-between gap-3 font-semibold">
        <span>{title}</span>
        <Checkbox
          checked={checked}
          disabled={disabled}
          onCheckedChange={(value) => onChecked(value === true)}
        />
      </label>
      <div className="space-y-1.5">
        <Label>{tx("Deduction amount")}</Label>
        <Input
          type="number"
          min={0}
          value={amount}
          disabled={disabled || !checked}
          onChange={(event) => onAmount(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label>{tx("Reason")}</Label>
        <Input
          value={note}
          disabled={disabled || !checked}
          placeholder={tx("Required when amount is greater than zero")}
          onChange={(event) => onNote(event.target.value)}
        />
      </div>
    </div>
  );
}

function CompactMetric({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: React.ReactNode;
  emphasis?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-3 ${emphasis ? "border-primary bg-primary/5" : "bg-card"}`}
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 font-bold">{value}</p>
    </div>
  );
}

function monthBounds(month: string) {
  return reportingMonthBounds(month);
}

function formatSeconds(value: number) {
  const seconds = Math.max(0, Math.round(value || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function minutesBetween(start: string, end: string) {
  if (!start || !end) return 0;
  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  let difference = endHour * 60 + endMinute - (startHour * 60 + startMinute);
  if (difference <= 0) difference += 24 * 60;
  return difference;
}

function downloadAttendanceCsv(data: EmployeeAttendanceRange) {
  const cells = (values: Array<string | number>) =>
    values.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",");
  const header = cells([
    "Date",
    "Status",
    "Scheduled start",
    "Scheduled end",
    "Actual start",
    "Actual end",
    "Normal seconds",
    "Idle seconds",
    "Approved manual seconds",
    "Late seconds",
    "Recorded overtime seconds",
    "Approved overtime seconds",
    "Total payable seconds",
    "Screenshots",
  ]);
  const rows = data.rows.map((row) =>
    cells([
      row.date,
      row.status,
      row.scheduledStartAt ?? "",
      row.scheduledEndAt ?? "",
      row.actualFirstActivityAt ?? "",
      row.actualLastActivityAt ?? "",
      row.normalWorkedSeconds,
      row.idleSeconds,
      row.approvedManualSeconds,
      row.deductibleLateSeconds,
      row.recordedOvertimeSeconds,
      row.approvedOvertimeSeconds,
      row.totalPayableSeconds,
      row.screenshotCount,
    ]),
  );
  const blob = new Blob([`\uFEFF${[header, ...rows].join("\r\n")}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${data.employeeName}-${data.startDate}-${data.endDate}-attendance.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function summarizeAuditDetails(details: Record<string, unknown>) {
  const compact = JSON.stringify(details);
  if (compact === "{}") return "No additional context.";
  return compact.length > 260 ? `${compact.slice(0, 257)}…` : compact;
}

function toDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dateKeyToDate(dateKey: string) {
  return new Date(`${dateKey}T00:00:00`);
}

function startOfWeek(date: Date) {
  const result = new Date(date);
  const day = (result.getDay() + 6) % 7;
  result.setDate(result.getDate() - day);
  result.setHours(0, 0, 0, 0);
  return result;
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}
