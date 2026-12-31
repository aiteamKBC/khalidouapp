import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { employeeScreenshots, type PortalSummary } from "@/api/employee-portal";
import { ProtectedImage } from "@/components/ProtectedImage";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { retryTransientRequest } from "@/api/client";
import { useProfileLanguage } from "@/features/profile/components/ProfileLanguage";
import { currentWork, rowLabel } from "@/lib/task-label";
import { TrackerFrame, TrackerStage } from "../tracker-ui/TrackerWorkspace";
import type { Employee, TimeSummary } from "./model";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { countedSeconds } from "./model";
import type { Appearance, AppearancePatch } from "../../../../shared/appearance-store";

export default function EmployeeTracker({
  token,
  profile,
  summary,
  summaries,
  shiftLabel,
  theme,
  onThemeChange,
  appearance,
  onAppearanceChange,
  onDashboard,
  onLogout,
  onProfile,
  onQuotes,
  onRequestTime,
  panels,
  refreshError,
  view,
  onViewChange,
  onAsk,
}: {
  /** With auction houses on: a new task is asked for in a house. */
  onAsk?: (title: string) => void;
  token: string;
  profile: Employee;
  summary: PortalSummary;
  summaries: TimeSummary[];
  shiftLabel: string;
  theme: "light" | "dark";
  onThemeChange: () => void;
  appearance: Appearance;
  onAppearanceChange: (patch: AppearancePatch) => void;
  onDashboard: () => void;
  onLogout: () => void;
  onProfile: () => void;
  onQuotes: () => void;
  onRequestTime: () => void;
  panels: Record<"screenshots" | "attendance" | "insights" | "requests" | "deductions", ReactNode>;
  refreshError: boolean;
  view: string;
  onViewChange: (view: string) => void;
}) {
  const client = useQueryClient();
  const { language } = useProfileLanguage();
  const scope = ["employee-portal", jwtSubjectScopeKey(token)];
  const setView = onViewChange;
  const [request, setRequest] = useState("");
  const day = summary.todayTimeline.date;
  const shots = useQuery({
    queryKey: [...scope, "screenshots", day],
    queryFn: ({ signal }) => employeeScreenshots(token, day, signal),
    enabled: view === "tracker",
    staleTime: 30_000,
    refetchInterval: view === "tracker" ? 30_000 : false,
    retry: retryTransientRequest,
  });
  const today = summary.today;
  const running = summary.todayTimeline.isRunning;
  const stateLabel = running
    ? "Paid shift active"
    : summary.todayTimeline.lastEndedAt
      ? "Shift ended"
      : "Not started";
  const time = (value?: string | null) =>
    value && Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleTimeString([], {
          timeZone: summary.todayTimeline.timezone,
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;
  const active = summary.todayTimeline.intervals.find((item) => item.isCurrent);
  const sessionSeconds = active?.sessionId
    ? summary.todayTimeline.intervals
        .filter((item) => item.sessionId === active.sessionId && item.type === "worked")
        .reduce((sum, item) => sum + item.durationSeconds, 0)
    : 0;
  const activityBase = today.tracked_active_seconds + today.idle_seconds;
  const screenshot = shots.data?.[0];
  return (
    <TrackerFrame
      name={profile.name}
      email={profile.email}
      avatar={profile.avatar}
      logo="/khaliduo-icon.png"
      theme={theme}
      onThemeChange={onThemeChange}
      appearance={appearance}
      onAppearanceChange={onAppearanceChange}
      sections={[
        { id: "tracker", label: "Tracker", icon: "ri-timer-line" },
        { id: "screenshots", label: "Screenshots", icon: "ri-image-line" },
        { id: "attendance", label: "Attendance", icon: "ri-focus-line" },
        { id: "deductions", label: "Deductions", icon: "ri-file-list-3-line" },
        { id: "insights", label: "Insights", icon: "ri-bar-chart-line" },
        { id: "requests", label: "Requests", icon: "ri-inbox-line" },
      ]}
      view={view}
      onViewChange={setView}
      seconds={countedSeconds(summaries[0].breakdown)}
      running={running}
      stateLabel={stateLabel}
      shiftLabel={shiftLabel}
      shotsLabel="Workplace captures"
      synced={!refreshError && !shots.isError}
      onSync={() => void client.invalidateQueries({ queryKey: scope })}
      onDashboard={onDashboard}
      headerControls={
        <>
          <button
            className="app-nav-btn"
            type="button"
            onClick={onQuotes}
            aria-label="Quote reminders"
            title="Quote reminders"
          >
            <WorkspaceIcon className="ri-notification-3-line" aria-hidden="true" />
          </button>
          <button
            className="app-nav-btn"
            type="button"
            onClick={onProfile}
            aria-label="Edit profile"
          >
            Profile
          </button>
          <button className="app-nav-btn" type="button" onClick={onLogout} aria-label="Log out">
            ↪
          </button>
        </>
      }
    >
      {view === "tracker" ? (
        <TrackerStage
          name={profile.name}
          avatar={profile.avatar}
          work={currentWork(summary.todayTimeline.intervals, language)}
          request={request}
          onRequestChange={setRequest}
          onRequestSubmit={onAsk && (() => onAsk(request.trim()))}
          running={running}
          stateLabel={stateLabel}
          seconds={countedSeconds(summaries[0].breakdown)}
          targetSeconds={summaries[0].breakdown.targetSeconds}
          sessionSeconds={sessionSeconds}
          weekSeconds={countedSeconds(summaries[1].breakdown)}
          activityPct={activityBase ? (today.tracked_active_seconds / activityBase) * 100 : null}
          idleSeconds={today.idle_seconds}
          overtimeSeconds={summary.daily_attendance.recorded_overtime_seconds}
          approvedSeconds={today.manual_approved_seconds}
          pendingSeconds={today.manual_pending_seconds}
          rejectedSeconds={today.manual_rejected_seconds}
          shiftLabel={shiftLabel}
          startedAt={time(summary.todayTimeline.firstStartedAt)}
          lastActivityAt={time(summary.todayTimeline.lastActivityAt)}
          onExplainIdle={onRequestTime}
          screenshot={
            screenshot ? (
              <ProtectedImage
                src={screenshot.thumbnailUrl}
                authToken={token}
                alt="Latest workplace capture"
              />
            ) : shots.isPending ? (
              <p role="status">Loading capture…</p>
            ) : null
          }
          screenshotTime={time(screenshot?.captured_at)}
          onOpenShots={() => setView("screenshots")}
          onOpenAttendance={() => setView("attendance")}
          synced={!refreshError}
          timeline={summary.todayTimeline.intervals.map((item, index) => ({
            id: `${item.sessionId}-${index}`,
            label: (item.taskName ? rowLabel(item, language) : undefined) ?? item.type,
            time: `${time(item.startedAt) ?? "—"} – ${item.isCurrent ? "Until now" : (time(item.endedAt) ?? "—")}`,
            seconds: item.durationSeconds,
            kind: item.type,
            current: item.isCurrent,
            category: item.workCategory,
          }))}
        >
          {shots.isError && (
            <p role="alert">Could not refresh the latest capture. Use Retry sync to try again.</p>
          )}
        </TrackerStage>
      ) : (
        panels[view as keyof typeof panels]
      )}
    </TrackerFrame>
  );
}
