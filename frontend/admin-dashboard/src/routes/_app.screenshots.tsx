import { useAdminText } from "@/i18n/admin-text";
import { reportingPeriod } from "@/lib/reporting-period";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Activity,
  CalendarDays,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Folder,
  FolderOpen,
  ImageOff,
  ListChecks,
  MonitorCheck,
  MonitorX,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card } from "@/components/admin/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogContent, DialogTitle } from "@/components/admin/dialog";
import { Button } from "@/components/admin/button";
import { StatusBadge } from "@/components/admin/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ProtectedImage } from "@/components/ProtectedImage";
import { SCREENSHOT_REFRESH_INTERVAL_MS } from "@/lib/screenshot-display";
import {
  deleteScreenshot,
  downloadScreenshot,
  listScreenshotCaptureEvents,
  listScreenshotFolderPage,
  listScreenshotPage,
} from "@/api/screenshots";
import { listEmployees } from "@/api/employees";
import { listTeams } from "@/api/teams";
import { useAdminLanguage } from "@/features/assessments/i18n/admin";
import { useAuth } from "@/lib/auth";
import { screenshotLabel } from "@/lib/task-label";
import { permissions } from "@/lib/permissions";
import { formatDateTime } from "@/lib/format";
import { toast } from "sonner";
import type { Screenshot } from "@/types";
import { retryTransientRequest } from "@/api/client";

export const Route = createFileRoute("/_app/screenshots")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    employeeId?: string;
    day?: string;
    startDate?: string;
    endDate?: string;
  } => ({
    employeeId:
      typeof search.employeeId === "string" && search.employeeId ? search.employeeId : undefined,
    day: typeof search.day === "string" && search.day ? search.day : undefined,
    startDate:
      typeof search.startDate === "string" && search.startDate ? search.startDate : undefined,
    endDate: typeof search.endDate === "string" && search.endDate ? search.endDate : undefined,
  }),
  component: ScreenshotsPage,
});

function initials(name: string): string {
  return name
    .split(" ")
    .map((part) => part[0])
    .filter(Boolean)
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function todayIsoDate(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function dayIsoDate(offset: number): string {
  const value = new Date();
  value.setDate(value.getDate() + offset);
  const local = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function ScreenshotsPage() {
  const tx = useAdminText();
  const search = Route.useSearch();
  const { scopedTeamIds, can } = useAuth();
  const { language } = useAdminLanguage();
  const canManageScreenshots = can(permissions.screenshotsManage);
  const scope = scopedTeamIds();
  const queryClient = useQueryClient();
  const emps = useQuery({
    queryKey: ["employees", scope],
    queryFn: ({ signal }) => listEmployees(scope, signal),
    staleTime: 30_000,
    retry: retryTransientRequest,
  });
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: retryTransientRequest,
  });
  const initialRangeMode = Boolean(search.startDate && search.endDate);
  const [empId, setEmpId] = useState(search.employeeId ?? "all");
  const [teamId, setTeamId] = useState("all");
  const [date, setDate] = useState(search.day ?? todayIsoDate());
  const [rangeMode, setRangeMode] = useState(initialRangeMode);
  const [rangeStart, setRangeStart] = useState(
    search.startDate ?? reportingPeriod(todayIsoDate()).start,
  );
  const [rangeEnd, setRangeEnd] = useState(search.endDate ?? todayIsoDate());
  const [workCategory, setWorkCategory] = useState("all");
  const [folderStatus, setFolderStatus] = useState("all");
  const [folderPage, setFolderPage] = useState(1);
  const [screenshotPage, setScreenshotPage] = useState(1);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(
    search.employeeId ?? (initialRangeMode ? "all" : null),
  );
  const [auditOpen, setAuditOpen] = useState(false);
  const validRange = !rangeMode || Boolean(rangeStart && rangeEnd && rangeStart <= rangeEnd);
  const isLiveDay = !rangeMode && date === todayIsoDate();
  const folders = useQuery({
    queryKey: [
      "screenshot-folders",
      scope,
      folderPage,
      empId,
      teamId,
      date,
      workCategory,
      folderStatus,
    ],
    queryFn: ({ signal }) =>
      listScreenshotFolderPage(
        {
          scopedTeamIds: scope,
          page: folderPage,
          employeeId: empId,
          teamId,
          day: date,
          workCategory,
          folderStatus,
        },
        signal,
      ),
    enabled: !rangeMode,
    staleTime: isLiveDay ? SCREENSHOT_REFRESH_INTERVAL_MS : 5 * 60_000,
    refetchInterval: isLiveDay ? SCREENSHOT_REFRESH_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
    retry: retryTransientRequest,
  });
  const shots = useQuery({
    queryKey: [
      "screenshots",
      scope,
      screenshotPage,
      selectedFolderId,
      teamId,
      date,
      rangeMode,
      rangeStart,
      rangeEnd,
      workCategory,
    ],
    queryFn: ({ signal }) =>
      listScreenshotPage(
        {
          scopedTeamIds: scope,
          page: screenshotPage,
          pageSize: 24,
          employeeId: selectedFolderId && selectedFolderId !== "all" ? selectedFolderId : undefined,
          teamId,
          day: rangeMode ? undefined : date,
          startDate: rangeMode ? rangeStart : undefined,
          endDate: rangeMode ? rangeEnd : undefined,
          workCategory,
        },
        signal,
      ),
    enabled: selectedFolderId !== null && validRange,
    staleTime: isLiveDay ? SCREENSHOT_REFRESH_INTERVAL_MS : 5 * 60_000,
    refetchInterval:
      selectedFolderId !== null && isLiveDay ? SCREENSHOT_REFRESH_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
    retry: retryTransientRequest,
  });
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set());
  const captureAudit = useQuery({
    queryKey: ["screenshot-capture-audit", scope, empId, date],
    queryFn: ({ signal }) =>
      listScreenshotCaptureEvents(
        {
          employeeId: empId === "all" ? undefined : empId,
          day: date || undefined,
          pageSize: 75,
        },
        signal,
      ),
    enabled: auditOpen,
    staleTime: 5 * 60_000,
    retry: retryTransientRequest,
  });

  const deleteMutation = useMutation({
    mutationFn: deleteScreenshot,
    onSuccess: async (result) => {
      toast.success(
        result.deductedMinutes > 0
          ? tx("Screenshot deleted and {0} tracked minutes deducted", result.deductedMinutes)
          : tx("Screenshot deleted"),
      );
      setOpenIdx(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["screenshots"] }),
        queryClient.invalidateQueries({ queryKey: ["screenshot-folders"] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to delete screenshot")),
  });

  useEffect(() => {
    if (search.startDate && search.endDate) {
      setRangeMode(true);
      setRangeStart(search.startDate);
      setRangeEnd(search.endDate);
      setEmpId(search.employeeId ?? "all");
      setSelectedFolderId(search.employeeId ?? "all");
      return;
    }
    if (search.day) {
      setRangeMode(false);
      setDate(search.day);
      setEmpId(search.employeeId ?? "all");
      setSelectedFolderId(search.employeeId ?? null);
    }
  }, [search.day, search.employeeId, search.endDate, search.startDate]);

  useEffect(() => {
    setFolderPage(1);
    setScreenshotPage(1);
    setOpenIdx(null);
  }, [empId, teamId, date, rangeMode, rangeStart, rangeEnd, workCategory, folderStatus]);

  const filtered = shots.data?.items ?? [];

  const current = openIdx != null ? filtered[openIdx] : null;
  const empOf = (id: string) =>
    (emps.data ?? []).find((employee) => employee.id === id)?.name ?? "-";
  const teamOf = (id: string) => (teams.data ?? []).find((team) => team.id === id)?.name ?? "-";
  const workOf = (screenshot: Screenshot) => screenshotLabel(screenshot, language);
  const selectedFolder = selectedFolderId
    ? folders.data?.items.find((folder) => folder.employeeId === selectedFolderId)
    : null;
  const visibleShots = filtered;
  const periodLabel = rangeMode ? tx("{0} to {1}", rangeStart, rangeEnd) : date;
  const selectedEmployeeName =
    selectedFolderId === "all"
      ? tx("All employees")
      : (selectedFolder?.employeeName ?? (selectedFolderId ? empOf(selectedFolderId) : "-"));

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("Screenshots")}
        description={
          rangeMode
            ? tx("Screenshots captured from {0} through {1}.", rangeStart, rangeEnd)
            : tx(
                "Employee screenshot folders for {0}{1}.",
                date,
                folders.data ? tx(" · {0} employees", folders.data.total) : "",
              )
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => (selectedFolderId ? shots.refetch() : folders.refetch())}
              disabled={selectedFolderId ? shots.isFetching : folders.isFetching}
            >
              <RefreshCw className="mr-2 h-4 w-4" /> {tx("Refresh")}
            </Button>
            <Button variant="outline" onClick={() => setAuditOpen(true)} disabled={rangeMode}>
              <ListChecks className="mr-2 h-4 w-4" /> {tx("Capture audit")}
            </Button>
          </div>
        }
      />

      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-7">
          <Select
            value={empId}
            onValueChange={(value) => {
              setEmpId(value);
              setSelectedFolderId(rangeMode ? value : null);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={tx("Employee")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All employees")}</SelectItem>
              {(emps.data ?? []).map((employee) => (
                <SelectItem key={employee.id} value={employee.id}>
                  {employee.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={rangeMode ? "range" : "day"}
            onValueChange={(value) => {
              const nextRangeMode = value === "range";
              setRangeMode(nextRangeMode);
              setSelectedFolderId(nextRangeMode ? empId : null);
              setFolderStatus("all");
              setScreenshotPage(1);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={tx("Period")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="day">{tx("One day")}</SelectItem>
              <SelectItem value="range">{tx("Date range")}</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={teamId}
            onValueChange={(value) => {
              setTeamId(value);
              if (!rangeMode) setSelectedFolderId(null);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={tx("Team")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All teams")}</SelectItem>
              {(teams.data ?? []).map((team) => (
                <SelectItem key={team.id} value={team.id}>
                  {team.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {rangeMode ? (
            <>
              <DateInput
                aria-label={tx("Range start")}
                value={rangeStart}
                max={rangeEnd}
                onChange={(event) => setRangeStart(event.target.value)}
              />
              <DateInput
                aria-label={tx("Range end")}
                value={rangeEnd}
                min={rangeStart}
                onChange={(event) => setRangeEnd(event.target.value)}
              />
            </>
          ) : (
            <DateInput
              value={date}
              onChange={(event) => {
                const nextDate = event.target.value || todayIsoDate();
                setDate(nextDate);
                setSelectedFolderId(null);
                if (nextDate !== todayIsoDate() && folderStatus === "active_now") {
                  setFolderStatus("all");
                }
              }}
            />
          )}
          <Select value={workCategory} onValueChange={setWorkCategory}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Work category")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All day")}</SelectItem>
              <SelectItem value="scheduled_shift">{tx("Scheduled shift")}</SelectItem>
              <SelectItem value="off_shift">{tx("Overtime / off-shift")}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            onClick={() => {
              setEmpId("all");
              setTeamId("all");
              setDate(todayIsoDate());
              setRangeMode(false);
              setRangeStart(reportingPeriod(todayIsoDate()).start);
              setRangeEnd(todayIsoDate());
              setSelectedFolderId(null);
              setWorkCategory("all");
              setFolderStatus("all");
            }}
          >
            {tx("Reset")}
          </Button>
        </div>
        {rangeMode && !validRange && (
          <p className="mt-3 text-sm font-medium text-destructive">
            {tx("The start date must be on or before the end date.")}
          </p>
        )}
        {!rangeMode && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
            <span className="mr-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {tx("Quick date")}
            </span>
            {[
              { label: tx("Today"), value: dayIsoDate(0) },
              { label: tx("Yesterday"), value: dayIsoDate(-1) },
            ].map((option) => (
              <button
                key={option.label}
                type="button"
                onClick={() => {
                  setDate(option.value);
                  if (option.value !== todayIsoDate() && folderStatus === "active_now") {
                    setFolderStatus("all");
                  }
                }}
                className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                  date === option.value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground"
                }`}
              >
                {tx.label(option.label)}
              </button>
            ))}
            <span className="mx-1 hidden h-6 w-px bg-border sm:block" />
            <span className="mr-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {tx("Show")}
            </span>
            {[
              { label: tx("Everyone"), value: "all", icon: null },
              ...(date === todayIsoDate()
                ? [{ label: tx("Active now"), value: "active_now", icon: Activity }]
                : []),
              { label: tx("Worked"), value: "worked", icon: MonitorCheck },
              { label: tx("No work"), value: "no_work", icon: MonitorX },
              { label: tx("Has screenshots"), value: "with_screenshots", icon: Camera },
              { label: tx("Empty folders"), value: "empty", icon: FolderOpen },
            ].map((option) => {
              const Icon = option.icon;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setFolderStatus(option.value)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                    folderStatus === option.value
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  }`}
                >
                  {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
                  {tx.label(option.label)}
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {!selectedFolderId ? (
        folders.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="h-64 animate-pulse rounded-xl border bg-muted" />
            ))}
          </div>
        ) : folders.isError ? (
          <EmptyState
            icon={ImageOff}
            title={tx("Employee folders couldn't be loaded")}
            description={tx("Check the API connection and try again.")}
            action={<Button onClick={() => folders.refetch()}>{tx("Retry")}</Button>}
          />
        ) : folders.data?.items.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {folders.data.items.map((folder) => (
              <button
                key={folder.employeeId}
                type="button"
                onClick={() => {
                  setSelectedFolderId(folder.employeeId);
                  setScreenshotPage(1);
                  setOpenIdx(null);
                }}
                className="group relative pt-5 text-start outline-none"
              >
                <span className="absolute left-0 top-0 h-7 w-36 rounded-t-xl border border-b-0 bg-card transition group-hover:border-primary/30" />
                <span className="absolute left-8 top-2 h-1 w-12 rounded-full bg-primary/80" />
                <span className="relative block overflow-hidden rounded-b-xl rounded-tr-xl border bg-card p-3 shadow-sm transition group-hover:-translate-y-0.5 group-hover:border-primary/30 group-hover:shadow-md">
                  <span className="mb-3 flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border bg-primary/5 text-primary">
                        <Folder className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-extrabold text-foreground">
                          {folder.employeeName}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {folder.jobTitle || folder.employeeEmail}
                        </span>
                      </span>
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[10px] font-bold ${
                        folder.activeNow
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : folder.worked
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${folder.activeNow || folder.worked ? "bg-emerald-500" : "bg-muted-foreground/50"}`}
                      />
                      {folder.activeNow
                        ? tx("Active now")
                        : folder.worked
                          ? tx("Worked")
                          : tx("No work")}
                    </span>
                  </span>

                  {folder.previews.length ? (
                    <span className="grid grid-cols-3 gap-1.5 rounded-lg border bg-muted/40 p-1.5">
                      {folder.previews.map((shot) => (
                        <span
                          key={shot.id}
                          className="aspect-video overflow-hidden rounded-md border bg-card"
                        >
                          <ProtectedImage
                            src={shot.thumbnailUrl}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        </span>
                      ))}
                      {Array.from({ length: Math.max(0, 3 - folder.previews.length) }).map(
                        (_, index) => (
                          <span
                            key={`empty-${index}`}
                            className="grid aspect-video place-items-center rounded-md border border-dashed bg-card/60 text-muted-foreground/40"
                          >
                            <Camera className="h-4 w-4" />
                          </span>
                        ),
                      )}
                    </span>
                  ) : (
                    <span className="grid h-24 place-items-center rounded-lg border border-dashed bg-muted/30 px-2 text-center">
                      <span>
                        <FolderOpen className="mx-auto mb-1 h-6 w-6 text-muted-foreground/50" />
                        <span className="block text-xs font-semibold text-foreground">
                          {folder.worked
                            ? tx("No screenshots captured")
                            : tx("Did not work on this day")}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {folder.worked
                            ? tx("Work was recorded, but this folder has no images.")
                            : tx("No work session was recorded on {0}.", date)}
                        </span>
                      </span>
                    </span>
                  )}

                  <span className="mt-3 flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-extrabold text-primary">
                        {initials(folder.employeeName)}
                      </span>
                      <span className="min-w-0 text-xs text-muted-foreground">
                        <span className="block font-semibold text-foreground">
                          {folder.screenshotCount}{" "}
                          {folder.screenshotCount === 1 ? tx("screenshot") : tx("screenshots")}
                        </span>
                        <span className="block truncate">
                          {folder.latestCapture
                            ? tx("Latest {0}", tx.time(formatDateTime(folder.latestCapture)))
                            : tx("Folder is empty")}
                        </span>
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-primary">
                      {tx("Open")} <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={FolderOpen}
            title={tx("No employees match these filters")}
            description={tx("Try another employee or team filter.")}
          />
        )
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                if (rangeMode) setRangeMode(false);
                setSelectedFolderId(null);
                setScreenshotPage(1);
                setOpenIdx(null);
              }}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              {rangeMode ? tx("Back to daily folders") : tx("Back to folders")}
            </Button>
            <div className="flex items-center gap-3 text-sm">
              <CalendarDays className="h-4 w-4 text-primary" />
              <span className="font-semibold">{selectedEmployeeName}</span>
              <span className="text-muted-foreground">{periodLabel}</span>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
                {shots.data?.total ?? selectedFolder?.screenshotCount ?? 0} {tx("screenshots")}
              </span>
            </div>
          </div>

          {shots.isLoading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, index) => (
                <div key={index} className="aspect-video animate-pulse rounded-xl bg-muted" />
              ))}
            </div>
          ) : shots.isError ? (
            <EmptyState
              icon={ImageOff}
              title={tx("Screenshots couldn't be loaded")}
              description={tx("Check the API connection and try again.")}
              action={<Button onClick={() => shots.refetch()}>{tx("Retry")}</Button>}
            />
          ) : visibleShots.length ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {visibleShots.map((shot, index) => (
                <button
                  key={shot.id}
                  onClick={() => setOpenIdx(index)}
                  className="group overflow-hidden rounded-2xl border bg-card p-2 text-start transition duration-200 hover:-translate-y-1 hover:border-primary/25 hover:shadow-lg"
                >
                  <div className="aspect-video overflow-hidden rounded-xl bg-muted ring-1 ring-border">
                    {failedIds.has(shot.id) ? (
                      <div className="grid h-full w-full place-items-center text-xs text-muted-foreground">
                        <ImageOff className="h-6 w-6" />
                      </div>
                    ) : (
                      <ProtectedImage
                        src={shot.thumbnailUrl}
                        alt=""
                        onLoadError={() =>
                          setFailedIds((previous) => new Set(previous).add(shot.id))
                        }
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 px-1 pb-1 pt-3 text-xs">
                    <div className="truncate">
                      <div className="truncate font-medium text-foreground">
                        {shot.displayName || tx("Captured screen")}
                      </div>
                      <div className="truncate text-muted-foreground">
                        {tx.time(formatDateTime(shot.capturedAt))}
                      </div>
                    </div>
                    {shot.isIdle && <StatusBadge status="idle" />}
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={FolderOpen}
              title={
                rangeMode
                  ? tx("No screenshots in this period")
                  : selectedFolder?.worked
                    ? tx("No screenshots captured")
                    : tx("Did not work on this day")
              }
              description={
                rangeMode
                  ? tx("No captures matched {0} for {1}.", periodLabel, selectedEmployeeName)
                  : selectedFolder?.worked
                    ? tx(
                        "A work session exists, but no screenshots were captured for the selected filters.",
                      )
                    : tx("No work session or screenshots were recorded on {0}.", date)
              }
            />
          )}
        </div>
      )}

      {((!selectedFolderId && folders.data && folders.data.pages > 1) ||
        (selectedFolderId && shots.data && shots.data.pages > 1)) && (
        <div className="mt-6 flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {tx("Page")} {selectedFolderId ? shots.data?.page : folders.data?.page} {tx("of")}{" "}
            {selectedFolderId ? shots.data?.pages : folders.data?.pages}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={
                (selectedFolderId ? screenshotPage : folderPage) <= 1 ||
                (selectedFolderId ? shots.isFetching : folders.isFetching)
              }
              onClick={() =>
                selectedFolderId
                  ? setScreenshotPage((currentPage) => currentPage - 1)
                  : setFolderPage((currentPage) => currentPage - 1)
              }
            >
              <ChevronLeft className="mr-1 h-4 w-4" /> {tx("Previous")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={
                (selectedFolderId
                  ? screenshotPage >= (shots.data?.pages ?? 1)
                  : folderPage >= (folders.data?.pages ?? 1)) ||
                (selectedFolderId ? shots.isFetching : folders.isFetching)
              }
              onClick={() =>
                selectedFolderId
                  ? setScreenshotPage((currentPage) => currentPage + 1)
                  : setFolderPage((currentPage) => currentPage + 1)
              }
            >
              {tx("Next")} <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <Dialog open={current !== null} onOpenChange={(open) => !open && setOpenIdx(null)}>
        <DialogContent className="max-w-4xl">
          <DialogTitle className="sr-only">{tx("Screenshot preview")}</DialogTitle>
          {current && (
            <div>
              <ProtectedImage
                src={current.fullUrl}
                alt=""
                eager
                className="w-full rounded-md ring-1 ring-border"
              />
              <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
                <div className="text-sm">
                  <div className="font-medium">
                    {empOf(current.employeeId)} - {teamOf(current.teamId)}
                  </div>
                  <div className="text-muted-foreground text-xs">{workOf(current)}</div>
                  <div className="text-muted-foreground text-xs">
                    {tx.time(formatDateTime(current.capturedAt))} -{" "}
                    {current.sessionId
                      ? tx("Session {0}", current.sessionId)
                      : tx("Independent capture")}
                  </div>
                  {current.displayName && (
                    <div className="text-muted-foreground text-xs">
                      {tx("Display:")} {current.displayName}
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setOpenIdx((index) => Math.max(0, (index ?? 0) - 1))}
                    disabled={openIdx === 0}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setOpenIdx((index) => Math.min(visibleShots.length - 1, (index ?? 0) + 1))
                    }
                    disabled={openIdx === visibleShots.length - 1}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      downloadScreenshot(current).catch((error) =>
                        toast.error(error instanceof Error ? error.message : tx("Download failed")),
                      )
                    }
                  >
                    <Download className="h-4 w-4 mr-1" />
                    {tx("Download")}
                  </Button>
                  {canManageScreenshots && (
                    <Button
                      variant="destructive"
                      size="sm"
                      loading={deleteMutation.isPending}
                      disabled={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(current.id)}
                    >
                      <Trash2 className="h-4 w-4 mr-1" />
                      {tx("Delete")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={auditOpen} onOpenChange={setAuditOpen}>
        <DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
          <DialogTitle>{tx("Screenshot capture audit")}</DialogTitle>
          <p className="text-sm text-muted-foreground">
            {tx("Server-recorded capture attempts and the exact reason a screenshot was skipped.")}
          </p>
          <div className="mt-3 overflow-hidden rounded-xl border">
            {captureAudit.isLoading ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                {tx("Loading audit…")}
              </div>
            ) : captureAudit.isError ? (
              <div className="p-8 text-center text-sm text-destructive">
                {tx("Capture audit could not be loaded.")}
              </div>
            ) : captureAudit.data?.length ? (
              <div className="divide-y">
                {captureAudit.data.map((event) => (
                  <div
                    key={event.id}
                    className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-[1.1fr_1fr_1fr_auto] sm:items-center"
                  >
                    <div>
                      <p className="font-semibold">{event.employeeName}</p>
                      <p className="text-xs text-muted-foreground">
                        {tx.time(formatDateTime(event.occurredAt))}
                      </p>
                    </div>
                    <div>
                      <p className="font-medium capitalize">{event.outcome}</p>
                      <p className="text-xs text-muted-foreground">
                        {event.reason?.replaceAll("_", " ") || tx("Screenshot stored")}
                      </p>
                    </div>
                    <div className="text-xs capitalize text-muted-foreground">
                      <p>{event.workCategory.replaceAll("_", " ")}</p>
                      <p>
                        {tx("Power:")} {event.powerSource}
                      </p>
                    </div>
                    <StatusBadge status={event.outcome === "captured" ? "active" : "idle"} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-8 text-center text-sm text-muted-foreground">
                {tx("No capture attempts match the current employee/date filters.")}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
