import { useAdminText } from "@/i18n/admin-text";
import { reportingMonth } from "@/lib/reporting-period";
import { createFileRoute, Link } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
} from "react";
import {
  AppWindow,
  CalendarCheck2,
  Camera,
  Check,
  ExternalLink,
  Search,
  ShieldAlert,
  Users,
} from "lucide-react";

import { getDailyAttendance, type DailyAttendance } from "@/api/attendance";
import { monitoringDay, monitoringDaySearchValue } from "@/lib/monitoring-day";
import { CorrectAttendanceButton } from "@/components/attendance/attendance-correction-dialog";
import { retryTransientRequest } from "@/api/client";
import { employeeDisplayStatus, listMonitoringEmployees } from "@/api/employees";
import { listMonitoringTeams } from "@/api/teams";
import { WorkdayTimeline } from "@/components/workday-timeline";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/admin/PageHeader";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { StatusBadge } from "@/components/admin/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
import { useAuth } from "@/lib/auth";
import {
  buildAttendanceNotices,
  overtimeReviewExplanation,
  type AttendanceNotice,
} from "@/lib/attendance-presentation";
import { formatAttendanceStart, formatClock, formatSessionStatus } from "@/lib/format";
import { permissions } from "@/lib/permissions";
import {
  monitoringDetailEnabled,
  monitoringDetailPolicy,
  monitoringDetailQueryKey,
  monitoringRosterQueryKey,
  monitoringScopeKey,
} from "@/lib/monitoring-query-policy";
import { cn } from "@/lib/utils";
import type { Employee } from "@/types";

type MonitoringTab = "attendance" | "screenshots" | "applications";
type MonitoringEmployeeStatus =
  | "all"
  | "active"
  | "idle"
  | "locked"
  | "sleeping"
  | "on_break"
  | "break_work"
  | "off_shift"
  | "offline"
  | "invited"
  | "app_pending"
  | "inactive";

const LazyScreenshotsTab = lazy(() => import("@/components/monitoring-screenshots-tab"));
const LazyApplicationHistoryPanel = lazy(() =>
  import("@/components/application-history-panel").then((module) => ({
    default: module.ApplicationHistoryPanel,
  })),
);

export const Route = createFileRoute("/_app/monitoring")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    employeeId?: string;
    day?: string;
    tab?: MonitoringTab;
    q?: string;
    team?: string;
    status?: MonitoringEmployeeStatus;
  } => ({
    employeeId:
      typeof search.employeeId === "string" && search.employeeId ? search.employeeId : undefined,
    day: isIsoDay(search.day) ? search.day : undefined,
    tab: isMonitoringTab(search.tab) ? search.tab : undefined,
    q: typeof search.q === "string" && search.q.trim() ? search.q : undefined,
    team: typeof search.team === "string" && search.team ? search.team : undefined,
    status: isMonitoringEmployeeStatus(search.status) ? search.status : undefined,
  }),
  component: EmployeeMonitoringPage,
});

function EmployeeMonitoringPage() {
  const tx = useAdminText();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { scopedTeamIds, can, user } = useAuth();
  const [currentTime, setCurrentTime] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const scope = scopedTeamIds();
  const queryScopeKey = useMemo(() => monitoringScopeKey(user?.id, scope), [scope, user?.id]);
  const canViewScreenshots = can(permissions.screenshotsView);
  const canViewPayroll = can(permissions.payrollView);
  const employees = useQuery({
    queryKey: monitoringRosterQueryKey("employees", queryScopeKey),
    queryFn: ({ signal }) => listMonitoringEmployees(scope, signal),
    enabled: Boolean(user),
    staleTime: 20_000,
    gcTime: 10 * 60_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    retry: retryTransientRequest,
  });
  const teams = useQuery({
    queryKey: monitoringRosterQueryKey("teams", queryScopeKey),
    queryFn: ({ signal }) => listMonitoringTeams(scope, signal),
    enabled: Boolean(user),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    retry: retryTransientRequest,
  });
  const requestedEmployeeExists =
    Boolean(search.employeeId) &&
    employees.data?.some((employee) => employee.id === search.employeeId);
  const employeeId = employees.data
    ? requestedEmployeeExists
      ? search.employeeId!
      : ""
    : (search.employeeId ?? "");
  const selectedEmployee = employees.data?.find((employee) => employee.id === employeeId);
  const day = monitoringDay(search.day, selectedEmployee?.timezone, currentTime);
  const tab =
    search.tab === "screenshots" && !canViewScreenshots
      ? "attendance"
      : (search.tab ?? "attendance");
  const query = search.q ?? "";
  const deferredQuery = useDeferredValue(query);
  const team = search.team ?? "all";
  const status = search.status ?? "all";
  const teamNames = useMemo(
    () => new Map((teams.data ?? []).map((item) => [item.id, item.name])),
    [teams.data],
  );
  const teamEmployees = useMemo(
    () =>
      (employees.data ?? []).filter(
        (employee) => team === "all" || employee.teamIds.includes(team),
      ),
    [employees.data, team],
  );
  const filteredEmployees = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    return teamEmployees.filter((employee) => {
      if (
        needle &&
        !`${employee.name} ${employee.email} ${employee.code} ${employee.jobTitle}`
          .toLowerCase()
          .includes(needle)
      ) {
        return false;
      }
      if (status !== "all" && employeeDisplayStatus(employee) !== status) return false;
      return true;
    });
  }, [deferredQuery, status, teamEmployees]);

  useEffect(() => {
    if (employees.data && (search.employeeId !== employeeId || search.tab !== tab)) {
      void navigate({
        search: {
          employeeId: employeeId || undefined,
          day: search.day,
          tab,
          q: query || undefined,
          team: team === "all" ? undefined : team,
          status: status === "all" ? undefined : status,
        },
        replace: true,
      });
    }
  }, [
    day,
    employeeId,
    employees.data,
    navigate,
    query,
    search.day,
    search.employeeId,
    search.tab,
    status,
    tab,
    team,
  ]);

  const updateSearch = useCallback(
    (
      next: Partial<{
        employeeId: string;
        day: string;
        tab: MonitoringTab;
        q: string;
        team: string;
        status: MonitoringEmployeeStatus;
      }>,
    ) => {
      const nextQuery = next.q ?? query;
      const nextTeam = next.team ?? team;
      const nextStatus = next.status ?? status;
      void navigate({
        search: {
          employeeId: (next.employeeId ?? employeeId) || undefined,
          day:
            "day" in next
              ? monitoringDaySearchValue(next.day, selectedEmployee?.timezone, currentTime)
              : search.day,
          tab: next.tab ?? tab,
          q: nextQuery || undefined,
          team: nextTeam === "all" ? undefined : nextTeam,
          status: nextStatus === "all" ? undefined : nextStatus,
        },
        replace: true,
      });
    },
    [
      currentTime,
      employeeId,
      navigate,
      query,
      search.day,
      selectedEmployee?.timezone,
      status,
      tab,
      team,
    ],
  );
  const updateTeam = useCallback(
    (nextTeam: string) => {
      const employeeBelongsToTeam =
        nextTeam === "all" || Boolean(selectedEmployee?.teamIds.includes(nextTeam));
      updateSearch({
        team: nextTeam,
        employeeId: employeeBelongsToTeam ? employeeId : "",
      });
    },
    [employeeId, selectedEmployee?.teamIds, updateSearch],
  );
  const selectEmployee = useCallback(
    (nextEmployeeId: string) => updateSearch({ employeeId: nextEmployeeId }),
    [updateSearch],
  );

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("Employee monitoring")}
        description={tx(
          "Daily attendance, screenshots, and application activity in one employee view.",
        )}
        actions={
          selectedEmployee && (
            <Button variant="outline" asChild>
              <Link to="/employees/$employeeId" params={{ employeeId: selectedEmployee.id }}>
                {tx("Employee profile")}
                <ExternalLink className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          )
        }
      />

      <Card className="mb-4 overflow-hidden">
        <CardContent className="p-4">
          <div className="grid gap-4 md:grid-cols-2 md:items-end xl:grid-cols-[240px_minmax(280px,1fr)_220px]">
            <div className="space-y-1.5">
              <Label htmlFor="monitoring-team">{tx("Team")}</Label>
              <Select value={team} onValueChange={updateTeam}>
                <SelectTrigger id="monitoring-team">
                  <SelectValue
                    placeholder={teams.isLoading ? tx("Loading teams...") : tx("All teams")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tx("All teams")}</SelectItem>
                  {(teams.data ?? []).map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {teams.isError && (
                <div className="flex items-center justify-between gap-2 text-xs text-rose-600">
                  <span>{tx("Teams couldn't be refreshed.")}</span>
                  <button
                    type="button"
                    className="font-bold underline"
                    onClick={() => teams.refetch()}
                  >
                    {tx("Retry")}
                  </button>
                </div>
              )}
              {teams.isLoading && <div className="h-3 w-24 animate-pulse rounded bg-muted" />}
              {!teams.isLoading && !teams.isError && teams.data?.length === 0 && (
                <p className="text-xs text-muted-foreground">{tx("No teams are available.")}</p>
              )}
              {teams.isFetching && teams.data && (
                <p className="text-xs font-semibold text-muted-foreground">{tx("Refreshing...")}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="monitoring-employee">{tx("Employee")}</Label>
              <Select
                value={employeeId || undefined}
                onValueChange={(value) => updateSearch({ employeeId: value })}
              >
                <SelectTrigger id="monitoring-employee">
                  <SelectValue
                    placeholder={
                      employees.isLoading ? tx("Loading employees...") : tx("Choose an employee")
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {teamEmployees.map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                      {employee.jobTitle ? ` · ${employee.jobTitle}` : ""}
                    </SelectItem>
                  ))}
                  {!employees.isLoading && teamEmployees.length === 0 && (
                    <SelectItem value="no-employees" disabled>
                      {tx("No employees in this team")}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 md:col-span-2 xl:col-span-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="monitoring-day">{tx("Workday")}</Label>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => updateSearch({ day: undefined })}
                  disabled={!search.day}
                >
                  {tx("Today")}
                </Button>
              </div>
              <DateInput
                id="monitoring-day"
                value={day}
                onChange={(event) => updateSearch({ day: event.target.value })}
              />
            </div>
          </div>

          <div className="mt-4 border-t pt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold">{tx("Employees")}</p>
                  {employees.isFetching && employees.data && (
                    <span className="text-xs font-semibold text-muted-foreground">
                      {tx("Refreshing...")}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {tx("Pick a person to open their attendance, screenshots, and app activity.")}
                </p>
              </div>
              {!employees.isLoading && (
                <span className="rounded-full border bg-background px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                  {filteredEmployees.length}{" "}
                  {filteredEmployees.length === 1 ? tx("employee") : tx("employees")}
                </span>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(240px,1fr)_220px]">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label={tx("Search employees")}
                  placeholder={tx("Search by name, email, code, or job title...")}
                  value={query}
                  onChange={(event) => updateSearch({ q: event.target.value })}
                  className="ps-9"
                />
              </div>
              <Select
                value={status}
                onValueChange={(value) =>
                  updateSearch({ status: value as MonitoringEmployeeStatus })
                }
              >
                <SelectTrigger aria-label={tx("Filter by status")}>
                  <SelectValue placeholder={tx("Status")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tx("All statuses")}</SelectItem>
                  <SelectItem value="active">{tx("Active")}</SelectItem>
                  <SelectItem value="idle">{tx("Idle")}</SelectItem>
                  <SelectItem value="locked">{tx("Locked")}</SelectItem>
                  <SelectItem value="sleeping">{tx("Sleeping")}</SelectItem>
                  <SelectItem value="on_break">{tx("On break")}</SelectItem>
                  <SelectItem value="break_work">{tx("Working during break")}</SelectItem>
                  <SelectItem value="off_shift">{tx("Off shift")}</SelectItem>
                  <SelectItem value="offline">{tx("Offline")}</SelectItem>
                  <SelectItem value="invited">{tx("Invited")}</SelectItem>
                  <SelectItem value="app_pending">{tx("App pending")}</SelectItem>
                  <SelectItem value="inactive">{tx("Inactive")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="mt-3">
              {employees.isError && employees.data && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/60 bg-amber-50/60 p-3 text-sm dark:bg-amber-950/20">
                  <span>
                    {tx("The last status refresh failed. The previous statuses are still shown.")}
                  </span>
                  <Button variant="outline" size="sm" onClick={() => employees.refetch()}>
                    {tx("Retry")}
                  </Button>
                </div>
              )}
              {employees.isLoading ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <div key={index} className="h-[88px] animate-pulse rounded-xl bg-muted" />
                  ))}
                </div>
              ) : employees.isError && !employees.data ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
                  <p className="text-sm text-muted-foreground">
                    {tx("Employees couldn't be loaded. Check the connection and try again.")}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => employees.refetch()}>
                    {tx("Retry")}
                  </Button>
                </div>
              ) : employees.data?.length === 0 ? (
                <div className="flex flex-col items-center rounded-xl border border-dashed px-4 py-6 text-center">
                  <Users className="mb-2 h-5 w-5 text-muted-foreground" />
                  <p className="text-sm font-bold">{tx("No employees available")}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tx("Add an employee before opening daily monitoring.")}
                  </p>
                </div>
              ) : filteredEmployees.length === 0 ? (
                <div className="flex flex-col items-center rounded-xl border border-dashed px-4 py-6 text-center">
                  <Users className="mb-2 h-5 w-5 text-muted-foreground" />
                  <p className="text-sm font-bold">{tx("No employees match these filters")}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tx("Try another search, team, or status.")}
                  </p>
                  {(query || team !== "all" || status !== "all") && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-2"
                      onClick={() => updateSearch({ q: "", team: "all", status: "all" })}
                    >
                      {tx("Clear filters")}
                    </Button>
                  )}
                </div>
              ) : (
                <MonitoringEmployeeStrip
                  employees={filteredEmployees}
                  teamNames={teamNames}
                  selectedEmployeeId={employeeId}
                  onSelect={selectEmployee}
                />
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {employeeId && (
        <Tabs value={tab} onValueChange={(value) => updateSearch({ tab: value as MonitoringTab })}>
          <TabsList className="mb-4 h-auto w-full justify-start overflow-x-auto p-1.5 sm:w-auto">
            <TabsTrigger value="attendance" className="gap-2 py-2">
              <CalendarCheck2 className="h-4 w-4" />
              {tx("Daily attendance")}
            </TabsTrigger>
            {canViewScreenshots && (
              <TabsTrigger value="screenshots" className="gap-2 py-2">
                <Camera className="h-4 w-4" />
                {tx("Screenshots")}
              </TabsTrigger>
            )}
            <TabsTrigger value="applications" className="gap-2 py-2">
              <AppWindow className="h-4 w-4" />
              {tx("Apps & websites")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="attendance" className="mt-0">
            <DailyAttendanceTab
              employeeId={employeeId}
              day={day}
              queryScopeKey={queryScopeKey}
              enabled={tab === "attendance"}
              canViewPayroll={canViewPayroll}
            />
          </TabsContent>
          {canViewScreenshots && (
            <TabsContent value="screenshots" className="mt-0">
              <Suspense fallback={<TabSectionSkeleton cards={8} />}>
                <LazyScreenshotsTab
                  employeeId={employeeId}
                  employeeName={selectedEmployee?.name ?? "Employee"}
                  day={day}
                  scope={scope}
                  queryScopeKey={queryScopeKey}
                  enabled={tab === "screenshots"}
                />
              </Suspense>
            </TabsContent>
          )}
          <TabsContent value="applications" className="mt-0">
            <Suspense fallback={<TabSectionSkeleton cards={3} />}>
              <LazyApplicationHistoryPanel
                employeeId={employeeId}
                day={day}
                onDayChange={(value) => updateSearch({ day: value })}
                showDayPicker={false}
                queryScopeKey={queryScopeKey}
                enabled={tab === "applications"}
              />
            </Suspense>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

const MONITORING_CARD_WIDTH = 176;
const MONITORING_CARD_GAP = 8;
const MONITORING_CARD_STRIDE = MONITORING_CARD_WIDTH + MONITORING_CARD_GAP;
const MONITORING_VIRTUALIZE_AFTER = 60;
const MONITORING_OVERSCAN = 4;

function MonitoringEmployeeStrip({
  employees,
  teamNames,
  selectedEmployeeId,
  onSelect,
}: {
  employees: Employee[];
  teamNames: Map<string, string>;
  selectedEmployeeId: string;
  onSelect: (employeeId: string) => void;
}) {
  const tx = useAdminText();
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const [visibleRange, setVisibleRange] = useState({ start: 0, end: 12 });
  const virtualized = employees.length > MONITORING_VIRTUALIZE_AFTER;

  const updateVisibleRange = useCallback(
    (element: HTMLDivElement) => {
      const start = Math.max(
        0,
        Math.floor(element.scrollLeft / MONITORING_CARD_STRIDE) - MONITORING_OVERSCAN,
      );
      const end = Math.min(
        employees.length,
        Math.ceil((element.scrollLeft + element.clientWidth) / MONITORING_CARD_STRIDE) +
          MONITORING_OVERSCAN,
      );
      setVisibleRange((current) =>
        current.start === start && current.end === end ? current : { start, end },
      );
    },
    [employees.length],
  );

  useEffect(() => {
    if (!virtualized) return;
    const element = containerRef.current;
    if (!element) return;
    updateVisibleRange(element);
    const observer = new ResizeObserver(() => updateVisibleRange(element));
    observer.observe(element);
    return () => observer.disconnect();
  }, [updateVisibleRange, virtualized]);

  useEffect(
    () => () => {
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    },
    [],
  );

  useEffect(() => {
    if (!virtualized || !selectedEmployeeId) return;
    const selectedIndex = employees.findIndex((employee) => employee.id === selectedEmployeeId);
    const element = containerRef.current;
    if (
      selectedIndex >= 0 &&
      element &&
      (selectedIndex < visibleRange.start || selectedIndex >= visibleRange.end)
    ) {
      element.scrollTo({
        left: Math.max(0, selectedIndex * MONITORING_CARD_STRIDE - MONITORING_CARD_STRIDE),
        behavior: "smooth",
      });
    }
  }, [employees, selectedEmployeeId, virtualized, visibleRange.end, visibleRange.start]);

  const handleScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const element = event.currentTarget;
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = requestAnimationFrame(() => {
        updateVisibleRange(element);
        scrollFrame.current = null;
      });
    },
    [updateVisibleRange],
  );

  if (!virtualized) {
    return (
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 pt-1">
        {employees.map((employee) => (
          <MonitoringEmployeeCard
            key={employee.id}
            employee={employee}
            teamNames={teamNames}
            selected={employee.id === selectedEmployeeId}
            onSelect={onSelect}
          />
        ))}
      </div>
    );
  }

  const visibleEmployees = employees.slice(visibleRange.start, visibleRange.end);
  const stripWidth = employees.length * MONITORING_CARD_STRIDE - MONITORING_CARD_GAP;

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="-mx-1 overflow-x-auto px-1 pb-2 pt-1"
      aria-label={tx("Employee status list, {0} employees", employees.length)}
    >
      <div className="relative h-[188px]" style={{ width: stripWidth }}>
        {visibleEmployees.map((employee, offset) => {
          const index = visibleRange.start + offset;
          return (
            <div
              key={employee.id}
              className="absolute top-0"
              style={{ left: index * MONITORING_CARD_STRIDE }}
            >
              <MonitoringEmployeeCard
                employee={employee}
                teamNames={teamNames}
                selected={employee.id === selectedEmployeeId}
                onSelect={onSelect}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const MonitoringEmployeeCard = memo(
  function MonitoringEmployeeCard({
    employee,
    teamNames,
    selected,
    onSelect,
  }: {
    employee: Employee;
    teamNames: Map<string, string>;
    selected: boolean;
    onSelect: (employeeId: string) => void;
  }) {
    const tx = useAdminText();
    const displayStatus = employeeDisplayStatus(employee);
    const employeeTeams = employee.teamIds
      .map((id) => teamNames.get(id))
      .filter(Boolean)
      .join(", ");
    return (
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(employee.id)}
        className={cn(
          "group relative flex w-[176px] shrink-0 flex-col items-center rounded-2xl px-3 py-3 text-center transition duration-200",
          "hover:-translate-y-0.5 hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          selected && "bg-primary/[0.07] shadow-sm ring-2 ring-primary/25",
        )}
      >
        {selected && (
          <span className="absolute right-2.5 top-2.5 grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
            <Check className="h-3 w-3" />
          </span>
        )}
        {employee.inputIntegrity?.state === "suspicious" && (
          <span
            className="absolute left-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full bg-destructive/10 text-destructive"
            title={tx(
              "Repeated software-injected input detected. Review this employee's activity evidence.",
            )}
            aria-label={tx("Suspicious automated input detected")}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
          </span>
        )}
        {employee.inputIntegrity?.state === "unavailable" && (
          <span
            className="absolute left-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300"
            title={tx("The input-integrity sensor is unavailable on this device.")}
            aria-label={tx("Input-integrity sensor unavailable")}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
          </span>
        )}
        <span className="relative">
          <Avatar className="h-14 w-14 border-2 border-background shadow-sm">
            <AvatarFallback className="bg-gradient-to-br from-primary/20 to-violet-500/15 text-base font-extrabold text-primary">
              {initials(employee.name)}
            </AvatarFallback>
          </Avatar>
          <span
            className={cn(
              "absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-background",
              statusDotClass(displayStatus),
            )}
            aria-hidden="true"
          />
        </span>
        <span className="mt-2.5 block w-full truncate text-sm font-extrabold">{employee.name}</span>
        <span className="mt-0.5 block w-full truncate text-xs text-muted-foreground">
          {employee.jobTitle || tx("No job title")}
        </span>
        <span className="mt-2 flex max-w-full items-center gap-1.5">
          <StatusBadge status={displayStatus} />
        </span>
        <span className="mt-1.5 flex w-full items-center justify-center gap-1 text-[11px] text-muted-foreground">
          <Users className="h-3 w-3 shrink-0" />
          <span className="truncate">{employeeTeams || tx("No team")}</span>
        </span>
      </button>
    );
  },
  (previous, next) => {
    const previousEmployee = previous.employee;
    const nextEmployee = next.employee;
    return (
      previous.selected === next.selected &&
      previous.onSelect === next.onSelect &&
      previous.teamNames === next.teamNames &&
      previousEmployee.id === nextEmployee.id &&
      previousEmployee.name === nextEmployee.name &&
      previousEmployee.jobTitle === nextEmployee.jobTitle &&
      previousEmployee.status === nextEmployee.status &&
      previousEmployee.accountStatus === nextEmployee.accountStatus &&
      previousEmployee.inputIntegrity?.state === nextEmployee.inputIntegrity?.state &&
      previousEmployee.inputIntegrity?.confidence === nextEmployee.inputIntegrity?.confidence &&
      previousEmployee.teamIds.length === nextEmployee.teamIds.length &&
      previousEmployee.teamIds.every((teamId, index) => teamId === nextEmployee.teamIds[index])
    );
  },
);

function TabSectionSkeleton({ cards }: { cards: number }) {
  return (
    <div className="space-y-4">
      <div className="h-20 animate-pulse rounded-2xl bg-muted" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: cards }).map((_, index) => (
          <div key={index} className="h-28 animate-pulse rounded-2xl bg-muted" />
        ))}
      </div>
    </div>
  );
}

function DailyAttendanceTab({
  employeeId,
  day,
  queryScopeKey,
  enabled,
  canViewPayroll,
}: {
  employeeId: string;
  day: string;
  queryScopeKey: string;
  enabled: boolean;
  canViewPayroll: boolean;
}) {
  const tx = useAdminText();
  const policy = monitoringDetailPolicy(day);
  const attendance = useQuery({
    queryKey: monitoringDetailQueryKey("attendance", queryScopeKey, employeeId, day),
    queryFn: ({ signal }) => getDailyAttendance(employeeId, day, signal),
    enabled: monitoringDetailEnabled(enabled, employeeId, day),
    staleTime: policy.staleTime,
    gcTime: 30 * 60_000,
    refetchInterval: (query) =>
      enabled
        ? monitoringDetailPolicy(
            day,
            monitoringDay(undefined, query.state.data?.timezone),
            query.state.data?.isRunning,
          ).refetchInterval
        : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
    retry: retryTransientRequest,
  });

  if (attendance.isPending && !attendance.data) {
    return (
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="h-24 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-2xl bg-muted" />
      </div>
    );
  }

  if (attendance.isError && !attendance.data) {
    return (
      <EmptyState
        icon={CalendarCheck2}
        title={tx("Attendance couldn't be loaded")}
        description={tx("Check the connection and try this employee and workday again.")}
        action={<Button onClick={() => attendance.refetch()}>{tx("Retry")}</Button>}
      />
    );
  }

  if (!attendance.data) {
    return (
      <EmptyState
        icon={CalendarCheck2}
        title={tx("No attendance for this day")}
        description={tx("There is no daily attendance record for the selected employee.")}
      />
    );
  }

  const row = attendance.data;
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-bold">{row.employeeName}</p>
              <StatusBadge status={row.status} />
              {attendance.isFetching && (
                <span className="text-xs font-semibold text-muted-foreground">
                  {tx("Refreshing...")}
                </span>
              )}
              {row.isRunning && (
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-700">
                  {tx("Tracking now")}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {row.jobTitle || tx("No job title")} · {row.teamNames.join(", ") || tx("No team")} ·{" "}
              {row.timezone}
            </p>
          </div>
          <p className="text-sm font-semibold text-muted-foreground">{row.date}</p>
        </CardContent>
      </Card>

      {attendance.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/60 bg-amber-50/60 p-3 text-sm dark:bg-amber-950/20">
          <span>{tx("The last refresh failed. The previous attendance is still shown.")}</span>
          <Button variant="outline" size="sm" onClick={() => attendance.refetch()}>
            {tx("Retry")}
          </Button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <AttendanceMetric
          label={tx("Scheduled shift")}
          value={`${tx.time(formatClock(row.scheduledStartAt, row.timezone))} – ${tx.time(formatClock(row.scheduledEndAt, row.timezone))}`}
        />
        <AttendanceMetric
          label={tx("First activity")}
          value={tx.time(
            formatAttendanceStart(
              row.actualFirstActivityAt,
              row.timezone,
              row.continuedFromPreviousDay,
              row.continuedSessionStartedAt,
            ),
          )}
        />
        <AttendanceMetric
          label={tx("Last activity")}
          value={tx.time(formatClock(row.actualLastActivityAt, row.timezone, row.date))}
        />
        <AttendanceMetric
          label={tx("Session")}
          value={tx.time(
            formatSessionStatus(row.isRunning, row.actualSignOutAt, row.timezone, row.date),
          )}
        />
        <AttendanceMetric
          label={tx("Normal worked")}
          value={tx.time(duration(row.normalWorkedSeconds))}
        />
        <AttendanceMetric
          label={tx("Recorded idle")}
          value={tx.time(duration(row.recordedIdleSeconds))}
          tone="warning"
        />
        <AttendanceMetric
          label={tx("Paid idle grace")}
          value={tx.time(duration(row.paidIdleGraceSeconds))}
        />
        <AttendanceMetric
          label={tx("Deductible idle")}
          value={tx.time(duration(row.idleSeconds))}
          tone="warning"
        />
        <AttendanceMetric
          label={tx("Payable")}
          value={tx.time(duration(row.totalPayableSeconds))}
          tone="success"
        />
        <AttendanceMetric
          label={tx("Approved overtime")}
          value={tx.time(duration(row.approvedOvertimeSeconds))}
        />
        <AttendanceMetric label={tx("Screenshots")} value={String(row.screenshotCount)} />
      </div>

      {(row.issues.length > 0 ||
        row.pendingManualSeconds > 0 ||
        row.unapprovedOvertimeSeconds > 0) && (
        <AttendanceNotices attendance={row} canViewPayroll={canViewPayroll} />
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                {tx("Workday timeline")}
                {row.attendanceCorrection && (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                    {tx("Attendance corrected")}
                  </span>
                )}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {tx("Worked, idle, locked, and sleeping periods recorded during this workday.")}
              </p>
            </div>
            <CorrectAttendanceButton
              employeeId={row.employeeId}
              workDate={row.date}
              attendance={row}
              onSaved={async () => {
                await attendance.refetch();
              }}
            />
          </div>
        </CardHeader>
        <CardContent>
          <WorkdayTimeline timeline={row.timeline} />
        </CardContent>
      </Card>
    </div>
  );
}

const attendanceNoticeClass: Record<AttendanceNotice["tone"], string> = {
  warning: "bg-amber-200/60 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  info: "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200",
  extra: "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-200",
};

function AttendanceNotices({
  attendance,
  canViewPayroll,
}: {
  attendance: DailyAttendance;
  canViewPayroll: boolean;
}) {
  const tx = useAdminText();
  const notices = buildAttendanceNotices({
    issues: attendance.issues,
    pendingManualSeconds: attendance.pendingManualSeconds,
    pendingOvertimeSeconds: attendance.unapprovedOvertimeSeconds,
  });
  const overtimeExplanation = overtimeReviewExplanation({
    issues: attendance.issues,
    unapprovedOvertimeSeconds: attendance.unapprovedOvertimeSeconds,
    scheduledStartAt: attendance.scheduledStartAt,
    scheduledEndAt: attendance.scheduledEndAt,
  });

  return (
    <Card className="border-amber-300/60 bg-amber-50/55 dark:bg-amber-950/15">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap gap-2">
          {notices.map((notice) => (
            <span
              key={notice.key}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-bold",
                attendanceNoticeClass[notice.tone],
              )}
            >
              {tx.label(notice.label)}
              {notice.seconds > 0 ? ` · ${tx.time(duration(notice.seconds))}` : ""}
            </span>
          ))}
        </div>
        {overtimeExplanation && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orange-300/60 bg-background/70 px-3 py-2.5">
            <p className="max-w-3xl text-xs font-medium text-muted-foreground">
              {overtimeExplanation}
            </p>
            {canViewPayroll && (
              <Button size="sm" variant="outline" asChild>
                <Link
                  to="/payroll"
                  search={{
                    employeeId: attendance.employeeId,
                    month: reportingMonth(attendance.date),
                  }}
                >
                  {tx("Review in payroll")}
                </Link>
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AttendanceMetric({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "warning" | "success";
}) {
  const valueClass =
    tone === "warning"
      ? "text-amber-700 dark:text-amber-300"
      : tone === "success"
        ? "text-emerald-700 dark:text-emerald-300"
        : "text-foreground";
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className={`mt-2 text-xl font-extrabold ${valueClass}`}>{value}</p>
      </CardContent>
    </Card>
  );
}

function statusDotClass(status: string) {
  if (status === "active") return "bg-emerald-500";
  if (status === "idle") return "bg-amber-400";
  if (status === "locked" || status === "inactive") return "bg-slate-400";
  if (status === "sleeping") return "bg-indigo-400";
  if (status === "on_break") return "bg-violet-500";
  if (status === "break_work") return "bg-fuchsia-500";
  if (status === "off_shift") return "bg-sky-500";
  if (status === "invited") return "bg-sky-500";
  if (status === "app_pending") return "bg-violet-500";
  return "bg-rose-500";
}

function isMonitoringTab(value: unknown): value is MonitoringTab {
  return value === "attendance" || value === "screenshots" || value === "applications";
}

function isMonitoringEmployeeStatus(value: unknown): value is MonitoringEmployeeStatus {
  return (
    value === "all" ||
    value === "active" ||
    value === "idle" ||
    value === "locked" ||
    value === "sleeping" ||
    value === "on_break" ||
    value === "break_work" ||
    value === "off_shift" ||
    value === "offline" ||
    value === "invited" ||
    value === "app_pending" ||
    value === "inactive"
  );
}

function isIsoDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function duration(value: number) {
  const seconds = Math.max(0, Math.round(value || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
