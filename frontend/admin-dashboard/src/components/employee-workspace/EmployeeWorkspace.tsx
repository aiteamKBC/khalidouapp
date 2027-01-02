import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import MotionPage from "@/components/motion/MotionPage";
import AnimatedText from "@/components/motion/AnimatedText";
import HeroRays from "@/components/motion/HeroRays";
import StarButton from "@/components/motion/StarButton";
import { managePortalHouses } from "@/features/auction-houses/api/portal-manager";
import { useAppearance } from "./useAppearance";
import { appearanceVariables } from "../../../../shared/appearance-palettes";
import "./dashboard-skins.css";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createEmployeeTimeRequest,
  createEmployeeLeaveRequest,
  updateEmployeeProfile,
  readEmployeeNotification,
} from "@/api/employee-portal";
import { ApiClientError } from "@/api/client";
import { useEmployeeWorkspaceData } from "@/features/employee-workspace/queries/useEmployeeWorkspaceData";
import { useHouseWorkStatus } from "@/features/employee-workspace/queries/useHouseWorkStatus";
import { useProfileLanguage } from "@/features/profile/components/ProfileLanguage";
import { usePortalProfile } from "@/features/profile/queries/profile";
import { jobDescriptionWaiting } from "@/features/profile/model/profile";
import { entryTab, type WorkspaceDrawer } from "@/features/employee-workspace/model/query-policy";
import Header from "./Header";
import Tabs, { type TabKey } from "./Tabs";
import TimeSummaryCards from "./TimeSummaryCards";
import OverviewHub from "./OverviewHub";
import AttendancePanel from "./AttendancePanel";
import RequestsPanel from "./RequestsPanel";
import type { HolidayPayload, ManualTimePayload } from "./RequestDrawers";
import QuoteReminders from "./QuoteReminders";
import { WorkspaceIcon } from "./WorkspaceIcon";
import {
  mapEmployee,
  mapRequests,
  mapSummaries,
  mapAttendance,
  mapActivity,
  notificationText,
} from "./adapters";
import type { SummaryKey } from "./model";

const HouseWork = lazy(() => import("./HouseWork"));
const DayDetails = lazy(() => import("./DayDetails"));
const EmployeeAssessments = lazy(
  () => import("@/features/assessments/components/employee/EmployeeAssessments"),
);
const EmployeeProfile = lazy(() => import("@/features/profile/components/EmployeeProfile"));
const MyFingerprints = lazy(() => import("@/features/terminal-roster/components/my-fingerprints"));
const DayRibbon = lazy(() => import("@/features/employee-workspace/components/DayRibbon"));
const ActivityCard = lazy(() => import("./ActivityCard"));
const EmployeeTracker = lazy(() => import("./EmployeeTracker"));
const ScreenshotsPanel = lazy(() => import("./ScreenshotsPanel"));
const DeductionReport = lazy(() => import("@/components/deductions/DeductionReport"));
const BreakdownDrawer = lazy(() => import("./BreakdownDrawer"));
const ProfileDrawer = lazy(() => import("./ProfileDrawer"));
const HolidayDrawer = lazy(() =>
  import("./RequestDrawers").then((module) => ({ default: module.HolidayDrawer })),
);
const ManualTimeDrawer = lazy(() =>
  import("./RequestDrawers").then((module) => ({ default: module.ManualTimeDrawer })),
);
const RequestDetailDrawer = lazy(() =>
  import("./RequestDrawers").then((module) => ({ default: module.RequestDetailDrawer })),
);

function SectionLoading() {
  return (
    <div className="k-card my-3 p-4 text-sm text-ew-muted" role="status">
      Loading section…
    </div>
  );
}

export default function EmployeeWorkspace({
  token,
  onLogout,
  initialMode = "dashboard",
}: {
  token: string;
  onLogout: () => void;
  initialMode?: "dashboard" | "tracker";
}) {
  const { appearance, updateAppearance } = useAppearance(token);
  const { mode: theme, skin } = appearance;
  const toggleTheme = () => updateAppearance({ mode: theme === "dark" ? "light" : "dark" });
  // Back in the portal, the manager screens are left (spec 023). Not on the way out: they still need the sign-in.
  useEffect(() => managePortalHouses(false), []);
  const [trackerMode, setTrackerMode] = useState(initialMode === "tracker");
  const client = useQueryClient();
  const [trackerView, setTrackerView] = useState("tracker");
  const openTracker = () => {
    setTrackerView("tracker");
    setTrackerMode(true);
  };
  const entry =
    typeof window === "undefined"
      ? new URLSearchParams()
      : new URLSearchParams(window.location.search);
  const entryView = entry.get("view");
  const entryTask = /^[0-9a-f-]{36}$/i.test(entry.get("task_id") ?? "")
    ? entry.get("task_id")
    : null;
  // The desktop app opens ?view=assessments from an assessment notification;
  // spec 022 links to ?view=profile.
  const [tab, setTab] = useState<TabKey>(() => entryTab(entryView));
  const [drawer, setDrawer] = useState<WorkspaceDrawer>("none");
  const [quotesOpen, setQuotesOpen] = useState(false);
  const [breakdownScope, setBreakdownScope] = useState<SummaryKey>("today");
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const {
    key,
    me,
    summaryQuery,
    workProfile,
    timeRequests,
    leaveRequests,
    notificationsQuery,
    sectionErrors,
  } = useEmployeeWorkspaceData(token, { tab, drawer, trackerMode, trackerView });
  // Spec 022: the Profile tab shows a dot while a job description waits for an answer.
  const profileQuery = usePortalProfile(token);
  // Spec 023: off, missing or unreachable all mean the portal looks exactly as it did before.
  const houseWork = useHouseWorkStatus(token);
  const { language } = useProfileLanguage();
  const [openWork, setOpenWork] = useState<{
    taskId: string | null;
    at: number;
    type?: string;
    title?: string;
  } | null>(null);
  // New work is asked for in a house.
  const askForTask = (title: string) => {
    setDrawer("none");
    setOpenWork({ taskId: null, at: Date.now(), type: "ask", title });
    setTab("house-work");
    setTrackerMode(false);
  };
  // Leaving the tab forgets it, or coming back would open the same task again.
  useEffect(() => {
    if (tab !== "house-work" || trackerMode) setOpenWork(null);
  }, [tab, trackerMode]);
  // A link to a house task: ?view=house-work&task_id=…, or a task_id alone. It waits for the status.
  const entryWork = useRef(
    entryView === "request-task"
      ? { taskId: null, type: "ask" }
      : entryView === "house-work" || (!entryView && (entryTask || entry.has("column")))
        ? {
            taskId: entryTask,
            type:
              entry.get("inbox") === "test"
                ? "house_work_check"
                : entry.get("inbox") === "request"
                  ? "house_work_request"
                  : undefined,
          }
        : null,
  );
  useEffect(() => {
    if (!houseWork.enabled || !entryWork.current) return;
    const { taskId, type } = entryWork.current;
    entryWork.current = null;
    setOpenWork(taskId || type ? { taskId, at: Date.now(), type } : null);
    setTab("house-work");
    setTrackerMode(false);
  }, [houseWork.enabled]);
  const entryNotification = entry.get("notification_id");
  useEffect(() => {
    if (!entryNotification || !/^[0-9a-f-]{36}$/i.test(entryNotification)) return;
    let cancelled = false;
    void readEmployeeNotification(token, entryNotification)
      .then(() => {
        if (!cancelled)
          void client.invalidateQueries({
            queryKey: ["employee-portal", jwtSubjectScopeKey(token), "notifications"],
          });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, entryNotification, client]);
  const write = useMutation({
    mutationFn: (operation: () => Promise<unknown>) => operation(),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const perform = async (operation: () => Promise<unknown>, message: string, close = true) => {
    try {
      await write.mutateAsync(operation);
      if (close) setDrawer("none");
      setToast(message);
      return true;
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "The change could not be saved. Please try again.",
      );
      return false;
    }
  };
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleLogout = () => {
    client.removeQueries({ queryKey: ["employee-portal"] });
    client.removeQueries({ queryKey: ["protected-image", "employee"] });
    onLogout();
  };
  const openRequest = (id: string) => {
    setActiveRequestId(id);
    setDrawer("request-detail");
  };
  const handleManualTime = (payload: ManualTimePayload) =>
    perform(
      () =>
        createEmployeeTimeRequest(token, {
          requestedDate: payload.date,
          requestedMinutes: payload.minutes,
          reason: payload.reason,
        }),
      "Time request sent for review",
    );
  const handleHoliday = (payload: HolidayPayload) =>
    perform(
      () =>
        createEmployeeLeaveRequest(token, {
          startDate: payload.from,
          endDate: payload.to,
          leaveType: "annual",
          reason: payload.reason || undefined,
        }),
      "Holiday request sent for review",
    );
  const handleProfileSave = (values: { name: string; avatar: string }) =>
    perform(
      () => updateEmployeeProfile(token, { name: values.name, avatarUrl: values.avatar || null }),
      "Profile updated",
    );
  const markRead = (id?: string) => {
    const unread = (notificationsQuery.data ?? []).filter(
      (item) => !item.read_at && (!id || item.id === id),
    );
    void perform(
      () => Promise.all(unread.map((item) => readEmployeeNotification(token, item.id))),
      "Notifications updated",
      false,
    );
    const notification = notificationsQuery.data?.find((item) => item.id === id);
    if (houseWork.enabled && notification?.type.startsWith("house_")) {
      // A strike, a ban or a lifted ban may name no task: its kind says what to open.
      setOpenWork({
        taskId: notification.task_id ?? null,
        at: Date.now(),
        type: notification.type,
      });
      setTab("house-work");
      setTrackerMode(false);
    }
  };

  const sessionExpired =
    [me.error, summaryQuery.error].some(
      (error) => error instanceof ApiClientError && error.status === 401,
    ) ||
    (me.error instanceof ApiClientError && me.error.status === 403);
  useEffect(() => {
    if (sessionExpired) onLogout();
  }, [sessionExpired, onLogout]);
  if (sessionExpired) return null;
  if (!me.data || !summaryQuery.data)
    return (
      <div className="employee-workspace grid place-items-center p-8">
        <div
          className={
            me.isError || summaryQuery.isError
              ? "k-card min-w-60 p-8 text-center"
              : "p-8 text-center"
          }
          role={me.isError || summaryQuery.isError ? "alert" : "status"}
        >
          {me.isError || summaryQuery.isError ? (
            <h1 className="text-xl font-semibold">Could not load your workspace</h1>
          ) : (
            <>
              <span
                className="mx-auto block size-10 rounded-full border-[3px] border-ew-line border-t-ew-brand border-r-ew-pink motion-safe:animate-spin"
                aria-hidden="true"
              />
              <span className="sr-only">Loading your workspace</span>
            </>
          )}
          {(me.isError || summaryQuery.isError) && (
            <button
              className="mt-4 rounded-lg bg-ew-solid px-4 py-2 text-white"
              onClick={() => {
                void me.refetch();
                void summaryQuery.refetch();
              }}
            >
              Try again
            </button>
          )}
        </div>
      </div>
    );

  const profile = mapEmployee(me.data);
  const summaries = mapSummaries(summaryQuery.data, workProfile.data);
  const attendance = mapAttendance(summaryQuery.data, workProfile.data);
  const todayActivity = mapActivity(summaryQuery.data, language);
  const requests = mapRequests(timeRequests.data ?? [], leaveRequests.data).sort((a, b) =>
    b.date.localeCompare(a.date),
  );
  const activeRequest = requests.find((item) => item.id === activeRequestId) ?? null;
  const breakdownSummary = summaries.find((item) => item.key === breakdownScope) ?? summaries[0];
  const notifications = (notificationsQuery.data ?? []).map((item) => ({
    id: item.id,
    ...notificationText(item, language),
    at: new Date(item.created_at).toLocaleString(),
    unread: !item.read_at,
    icon: "ri-notification-3-line",
    opensWork: houseWork.enabled && item.type.startsWith("house_"),
  }));
  const unreadCount = notifications.filter((item) => item.unread).length;
  const allowance = {
    annualTotal: leaveRequests.data?.balance.credit_days ?? 0,
    annualRemaining: leaveRequests.data?.balance.remaining_days ?? 0,
  };
  const now = new Date();
  const greeting =
    now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening";
  const dateLabel = now.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  // The view below preserves the selected Readdy design; all data and writes use
  // the application's existing employee APIs and server approval rules.

  return (
    <MotionPage
      className={`employee-workspace ${theme === "dark" ? "dark" : ""}`}
      data-dash-skin={skin}
      style={appearanceVariables(appearance)}
      scrollContainer={trackerMode ? "[data-motion-scroller]" : undefined}
    >
      {trackerMode ? (
        <Suspense fallback={<SectionLoading />}>
          <EmployeeTracker
            onAsk={houseWork.enabled ? askForTask : undefined}
            view={trackerView}
            onViewChange={setTrackerView}
            refreshError={sectionErrors.length > 0}
            token={token}
            profile={profile}
            summary={summaryQuery.data}
            summaries={summaries}
            shiftLabel={`${attendance.shiftStart} – ${attendance.shiftEnd}`}
            theme={theme}
            appearance={appearance}
            onAppearanceChange={updateAppearance}
            onThemeChange={toggleTheme}
            onDashboard={() => setTrackerMode(false)}
            onLogout={handleLogout}
            onProfile={() => setDrawer("profile")}
            onQuotes={() => setQuotesOpen(true)}
            onRequestTime={() => setDrawer("manual")}
            panels={{
              screenshots: (
                <Suspense fallback={<SectionLoading />}>
                  <ScreenshotsPanel
                    key={jwtSubjectScopeKey(token)}
                    token={token}
                    summary={summaryQuery.data}
                  />
                </Suspense>
              ),
              deductions: (
                <Suspense fallback={<SectionLoading />}>
                  <DeductionReport token={token} />
                </Suspense>
              ),
              attendance: (
                <>
                  <Suspense fallback={<SectionLoading />}>
                    <DayDetails
                      token={token}
                      summary={summaryQuery.data}
                      profile={workProfile.data}
                    />
                  </Suspense>
                </>
              ),
              insights: (
                <TimeSummaryCards
                  summaries={summaries}
                  onBreakdown={(key) => {
                    setBreakdownScope(key);
                    setDrawer("breakdown");
                  }}
                />
              ),
              requests: (
                <RequestsPanel
                  requests={requests}
                  allowance={allowance}
                  onRequestTime={() => setDrawer("manual")}
                  onRequestHoliday={() => setDrawer("holiday")}
                  onView={openRequest}
                />
              ),
            }}
          />
        </Suspense>
      ) : (
        <>
          <div
            className="k-wm k-wm-horse"
            aria-hidden="true"
            style={{
              WebkitMaskImage: 'url("/employee-workspace/horse.png")',
              maskImage: 'url("/employee-workspace/horse.png")',
            }}
          />
          <div
            className="k-wm k-wm-bird"
            aria-hidden="true"
            style={{
              WebkitMaskImage: 'url("/employee-workspace/bird.png")',
              maskImage: 'url("/employee-workspace/bird.png")',
            }}
          />

          <Header
            theme={theme}
            skin={skin}
            onTheme={(nextSkin, nextMode) => {
              updateAppearance({ skin: nextSkin, mode: nextMode });
            }}
            onOpenTracker={openTracker}
            employee={profile}
            notifications={notifications}
            unreadCount={unreadCount}
            shiftLabel={`${attendance.shiftStart} – ${attendance.shiftEnd}`}
            trackingActive={attendance.status === "active"}
            onOpenProfile={() => setDrawer("profile")}
            onOpenQuotes={() => setQuotesOpen(true)}
            onDownloadApp={() => {
              window.location.assign("/download");
            }}
            onLogout={handleLogout}
            onMarkAllRead={() => markRead()}
            onOpenNotification={(id) => markRead(id)}
          />

          <main
            id="main"
            className="relative z-10 mx-auto w-full max-w-[1400px] px-4 pb-14 pt-4 md:px-6"
          >
            <div className="motion-hero flex flex-wrap items-end justify-between gap-3">
              <HeroRays />
              <div className="min-w-0">
                <p className="k-label">{dateLabel}</p>
                <h1 className="mt-1 font-ew-heading text-[22px] font-semibold leading-tight text-ew-plum md:text-[26px]">
                  <AnimatedText text={`${greeting}, ${profile.firstName}`} />
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full border border-ew-line bg-ew-card px-2 py-[3px] text-[11px] font-semibold text-ew-ink-2">
                    <span className="flex h-3 w-3 items-center justify-center">
                      <WorkspaceIcon
                        className="ri-time-line text-[11px] text-ew-pink"
                        aria-hidden="true"
                      />
                    </span>
                    {attendance.shiftLabel}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-ew-bg-2 px-2 py-[3px] text-[11px] font-semibold text-ew-ink-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-ew-ok" aria-hidden="true" />
                    {attendance.status === "active" ? "Shift active" : "No active shift"}
                  </span>
                  {tab !== "fingerprints" && Number.isFinite(attendance.lateMinutes) && (
                    <span className="hidden items-center gap-1 rounded-full border border-ew-line bg-ew-card px-2 py-[3px] text-[11px] text-ew-muted sm:inline-flex">
                      Tracker · {attendance.lateMinutes} min late after {attendance.graceMinutes}{" "}
                      min grace
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <StarButton
                  type="button"
                  onClick={() => setDrawer("manual")}
                  className="flex cursor-pointer items-center gap-1.5 rounded-md bg-ew-solid px-3 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-ew-solid-2"
                >
                  <span className="flex h-4 w-4 items-center justify-center">
                    <WorkspaceIcon className="ri-timer-line text-[13px]" aria-hidden="true" />
                  </span>
                  Request time
                </StarButton>
                <button
                  type="button"
                  onClick={() => setDrawer("holiday")}
                  className="flex cursor-pointer items-center gap-1.5 rounded-md border border-ew-plum bg-ew-card px-3 py-2 text-[12.5px] font-semibold text-ew-plum transition-colors hover:bg-ew-bg-2"
                >
                  <span className="flex h-4 w-4 items-center justify-center">
                    <WorkspaceIcon
                      className="ri-calendar-event-line text-[13px]"
                      aria-hidden="true"
                    />
                  </span>
                  Request holiday
                </button>
              </div>
            </div>

            {sectionErrors.length > 0 ? (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-ew-warn-2 bg-ew-warn-2 p-3 text-xs text-ew-warn"
              >
                Some sections could not refresh.{" "}
                <button
                  className="font-semibold underline"
                  onClick={() => void client.invalidateQueries({ queryKey: key })}
                >
                  Retry
                </button>
              </div>
            ) : null}
            <div className="mt-3">
              <Tabs
                value={tab}
                onChange={setTab}
                houseWork={houseWork.enabled}
                counts={{ "house-work": houseWork.count }}
                alerts={{
                  profile: jobDescriptionWaiting(profileQuery.data)
                    ? "job description waiting for your answer"
                    : undefined,
                }}
              />
            </div>

            <Suspense fallback={<SectionLoading />}>
              {tab === "fingerprints" && (
                <div role="tabpanel" id="panel-fingerprints" aria-labelledby="tab-fingerprints">
                  <MyFingerprints
                    key={me.data.id}
                    token={token}
                    employeeId={me.data.id}
                    firstActivity={attendance.firstActivity}
                    onAttendance={() => setTab("attendance")}
                  />
                </div>
              )}
              {tab === "profile" && (
                <div role="tabpanel" id="panel-profile" aria-labelledby="tab-profile">
                  <EmployeeProfile key={me.data.id} token={token} />
                </div>
              )}
              {tab === "house-work" && (
                <div
                  role="tabpanel"
                  id="panel-house-work"
                  aria-labelledby="tab-house-work"
                  className="mt-3"
                >
                  <HouseWork
                    key={me.data.id}
                    token={token}
                    dark={theme === "dark"}
                    open={openWork}
                    manages={houseWork.manages}
                  />
                </div>
              )}
              {tab === "assessments" && (
                <div role="tabpanel" id="panel-assessments" aria-labelledby="tab-assessments">
                  <EmployeeAssessments key={me.data.id} token={token} />
                </div>
              )}
              {tab === "deductions" && (
                <div role="tabpanel" id="panel-deductions" aria-labelledby="tab-deductions">
                  <DeductionReport token={token} />
                </div>
              )}
              {tab === "overview" ? (
                <div
                  role="tabpanel"
                  id="panel-overview"
                  aria-labelledby="tab-overview"
                  className="k-enter mt-3"
                >
                  {summaryQuery.data.features?.day_ribbon && (
                    <DayRibbon
                      token={token}
                      summary={summaryQuery.data}
                      profile={workProfile.data}
                    />
                  )}
                  <DayDetails
                    token={token}
                    summary={summaryQuery.data}
                    profile={workProfile.data}
                  />
                  <OverviewHub
                    token={token}
                    day={summaryQuery.data.todayTimeline.date}
                    requests={requests}
                    attendance={attendance}
                    onOpenTab={setTab}
                    onOpenRequest={openRequest}
                  />
                  <ActivityCard
                    token={token}
                    profile={workProfile.data}
                    summary={summaryQuery.data}
                    summaries={summaries}
                    onBreakdown={(key) => {
                      setBreakdownScope(key);
                      setDrawer("breakdown");
                    }}
                  />

                  <div className="mt-3">
                    <AttendancePanel attendance={attendance} activity={todayActivity} />
                  </div>
                </div>
              ) : null}

              {tab === "attendance" ? (
                <div
                  role="tabpanel"
                  id="panel-attendance"
                  aria-labelledby="tab-attendance"
                  className="k-enter mt-3"
                >
                  <DayDetails
                    token={token}
                    summary={summaryQuery.data}
                    profile={workProfile.data}
                  />
                  <TimeSummaryCards
                    summaries={summaries}
                    onBreakdown={(key) => {
                      setBreakdownScope(key);
                      setDrawer("breakdown");
                    }}
                  />
                  <div className="mt-3 grid grid-cols-1 items-start gap-3 lg:grid-cols-12">
                    <div className="lg:col-span-5">
                      <AttendancePanel attendance={attendance} activity={todayActivity} />
                    </div>
                    <div className="space-y-3 lg:col-span-7">
                      <section className="k-card px-3.5 py-3">
                        <h2 className="font-ew-heading text-[13.5px] font-semibold text-ew-plum">
                          How time is counted
                        </h2>
                        <ul className="mt-2 space-y-1.5 text-[11.5px] leading-snug text-ew-ink-2">
                          <li className="flex gap-2">
                            <span
                              className="mt-1 h-1 w-1 flex-none rounded-full bg-ew-pink"
                              aria-hidden="true"
                            />
                            Worked time, paid breaks and approved manual time are counted. Idle,
                            pending and rejected minutes never enter the total.
                          </li>
                          <li className="flex gap-2">
                            <span
                              className="mt-1 h-1 w-1 flex-none rounded-full bg-ew-pink"
                              aria-hidden="true"
                            />
                            The {attendance.graceMinutes} minute grace period starts at{" "}
                            {attendance.shiftStart}. Anything after that shows as late.
                          </li>
                          <li className="flex gap-2">
                            <span
                              className="mt-1 h-1 w-1 flex-none rounded-full bg-ew-pink"
                              aria-hidden="true"
                            />
                            Overtime only appears once a manager approves the extra time.
                          </li>
                          <li className="flex gap-2">
                            <span
                              className="mt-1 h-1 w-1 flex-none rounded-full bg-ew-pink"
                              aria-hidden="true"
                            />
                            Running status comes from your recorded activity. A missing sign-out
                            alone does not mean absence.
                          </li>
                        </ul>
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDrawer("manual")}
                            className="flex cursor-pointer items-center gap-1 rounded-md border border-ew-line bg-white px-2 py-1 text-[11.5px] font-semibold text-ew-plum transition-colors hover:bg-ew-bg-2"
                          >
                            <WorkspaceIcon
                              className="ri-timer-line text-[12px]"
                              aria-hidden="true"
                            />
                            Request time
                          </button>
                          <button
                            type="button"
                            onClick={() => setDrawer("holiday")}
                            className="flex cursor-pointer items-center gap-1 rounded-md border border-ew-line bg-white px-2 py-1 text-[11.5px] font-semibold text-ew-plum transition-colors hover:bg-ew-bg-2"
                          >
                            <WorkspaceIcon
                              className="ri-calendar-event-line text-[12px]"
                              aria-hidden="true"
                            />
                            Request holiday
                          </button>
                        </div>
                      </section>
                    </div>
                  </div>
                </div>
              ) : null}

              {tab === "requests" ? (
                <div
                  role="tabpanel"
                  id="panel-requests"
                  aria-labelledby="tab-requests"
                  className="k-enter mt-3"
                >
                  <RequestsPanel
                    requests={requests}
                    allowance={allowance}
                    onRequestTime={() => setDrawer("manual")}
                    onRequestHoliday={() => setDrawer("holiday")}
                    onView={openRequest}
                  />
                  <p className="mt-2 px-1 text-[11px] leading-snug text-ew-muted">
                    Request history is kept exactly as submitted. Pending minutes stay out of your
                    counted total until a manager signs them off.
                  </p>
                </div>
              ) : null}
              {tab === "screenshots" ? (
                <div
                  role="tabpanel"
                  id="panel-screenshots"
                  aria-labelledby="tab-screenshots"
                  className="k-enter mt-3"
                >
                  <ScreenshotsPanel
                    key={jwtSubjectScopeKey(token)}
                    token={token}
                    summary={summaryQuery.data}
                  />
                </div>
              ) : null}
            </Suspense>
          </main>
        </>
      )}

      <Suspense fallback={<SectionLoading />}>
        {drawer === "breakdown" && (
          <BreakdownDrawer
            open={drawer === "breakdown"}
            summary={breakdownSummary}
            scopes={summaries}
            onSelectScope={setBreakdownScope}
            onClose={() => setDrawer("none")}
          />
        )}

        {drawer === "manual" && (
          <ManualTimeDrawer
            busy={write.isPending}
            open={drawer === "manual"}
            onClose={() => setDrawer("none")}
            onSubmit={handleManualTime}
            trackingPaused={attendance.status !== "active"}
          />
        )}

        {drawer === "holiday" && (
          <HolidayDrawer
            busy={write.isPending || leaveRequests.isPending}
            workingDays={workProfile.data?.working_days}
            open={drawer === "holiday"}
            onClose={() => setDrawer("none")}
            onSubmit={handleHoliday}
            allowance={allowance}
          />
        )}

        {drawer === "request-detail" && (
          <RequestDetailDrawer
            open={drawer === "request-detail"}
            request={activeRequest}
            onClose={() => setDrawer("none")}
          />
        )}

        {drawer === "profile" && (
          <ProfileDrawer
            busy={write.isPending}
            open={drawer === "profile"}
            employee={profile}
            onClose={() => setDrawer("none")}
            onSave={handleProfileSave}
          />
        )}
      </Suspense>

      <QuoteReminders
        key={me.data.id}
        employeeId={me.data.id}
        open={quotesOpen}
        onClose={() => setQuotesOpen(false)}
      />
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="k-toast fixed bottom-4 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-full border border-ew-line bg-ew-solid px-3.5 py-2 text-[12px] font-medium text-white"
        >
          <span className="flex h-4 w-4 items-center justify-center">
            <WorkspaceIcon className="ri-check-line text-[14px]" aria-hidden="true" />
          </span>
          {toast}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="ml-1 flex h-4 w-4 cursor-pointer items-center justify-center text-white/70 hover:text-white"
          >
            <WorkspaceIcon className="ri-close-line text-[13px]" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </MotionPage>
  );
}
