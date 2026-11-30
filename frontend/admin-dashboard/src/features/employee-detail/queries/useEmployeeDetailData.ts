import { useQuery } from "@tanstack/react-query";
import { getEmployee, getEmployeeChangeHistory, getWorkProfile } from "@/api/employees";
import { getDailyAttendance, getEmployeeAttendanceRange } from "@/api/attendance";
import { listEmployeeLeaveRequests } from "@/api/leaveRequests";
import { listTimeAdjustmentRequests } from "@/api/timeAdjustments";
import { getWorkdayTimeline, listSessions, listActivity } from "@/api/sessions";
import { listScreenshotPage } from "@/api/screenshots";
import { listEmployeeTimesheets } from "@/api/timesheets";
import { listDevices } from "@/api/devices";
import { listTeams } from "@/api/teams";
import { retryTransientRequest } from "@/api/client";
import { SCREENSHOT_REFRESH_INTERVAL_MS } from "@/lib/screenshot-display";
import { getEmployeeTaskPreview } from "../api";

type EmployeeDetailInput = {
  employeeId: string;
  scope?: string[];
  activeTab: string;
  timelineDay: string;
  todayKey: string;
  screenshotDay: string | null;
  timesheetStart: string;
  attendanceMonth: string;
  attendanceBounds: { start: string; end: string };
  selectedAttendanceDay: string | null;
};

// Same-key refreshes retain cached data. Changed employees/dates must load their
// own results, especially before displaying images, attendance or editable forms.
export function useEmployeeDetailData({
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
}: EmployeeDetailInput) {
  const emp = useQuery({
    queryKey: ["employee", scope, employeeId],
    queryFn: ({ signal }) => getEmployee(employeeId, signal),
    staleTime: 30_000,
    retry: retryTransientRequest,
  });
  const sessions = useQuery({
    queryKey: ["sessions", scope, employeeId],
    queryFn: ({ signal }) => listSessions(employeeId, undefined, signal),
    enabled: activeTab === "sessions",
    retry: retryTransientRequest,
  });
  const activity = useQuery({
    queryKey: ["activity", scope, employeeId],
    queryFn: ({ signal }) => listActivity(employeeId, undefined, signal),
    enabled: activeTab === "activity",
    retry: retryTransientRequest,
  });
  const timeline = useQuery({
    queryKey: ["workday-timeline", scope, employeeId, timelineDay],
    queryFn: ({ signal }) => getWorkdayTimeline(employeeId, timelineDay, signal),
    enabled: activeTab === "profile" || activeTab === "workday",
    staleTime: timelineDay === todayKey ? 30_000 : 5 * 60_000,
    refetchInterval:
      (activeTab === "profile" || activeTab === "workday") && timelineDay === todayKey
        ? 60_000
        : false,
    refetchIntervalInBackground: false,
    retry: retryTransientRequest,
  });
  const shots = useQuery({
    queryKey: ["emp-shots", scope, employeeId, screenshotDay],
    queryFn: ({ signal }) =>
      listScreenshotPage(
        {
          page: 1,
          pageSize: 24,
          employeeId,
          day: screenshotDay ?? undefined,
        },
        signal,
      ).then((page) => page.items),
    enabled: activeTab === "screenshots",
    staleTime:
      !screenshotDay || screenshotDay === todayKey ? SCREENSHOT_REFRESH_INTERVAL_MS : 5 * 60_000,
    refetchInterval:
      activeTab === "screenshots" && (!screenshotDay || screenshotDay === todayKey)
        ? SCREENSHOT_REFRESH_INTERVAL_MS
        : false,
    refetchIntervalInBackground: false,
    retry: retryTransientRequest,
  });
  const ts = useQuery({
    queryKey: ["emp-ts", scope, employeeId, todayKey],
    queryFn: ({ signal }) => listEmployeeTimesheets(employeeId, timesheetStart, todayKey, signal),
    enabled: activeTab === "profile" || activeTab === "timesheets",
    staleTime: 60_000,
    refetchInterval: activeTab === "profile" ? 60_000 : false,
    refetchIntervalInBackground: false,
    retry: retryTransientRequest,
  });
  const devs = useQuery({
    queryKey: ["devices", scope],
    queryFn: ({ signal }) => listDevices(scope, signal),
    enabled: activeTab === "devices",
    staleTime: 30_000,
    retry: retryTransientRequest,
  });
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
    enabled: activeTab === "profile",
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: retryTransientRequest,
  });
  const tasks = useQuery({
    queryKey: ["employee-detail-tasks", scope, employeeId],
    queryFn: ({ signal }) => getEmployeeTaskPreview(employeeId, scope ?? [], signal),
    enabled: activeTab === "profile",
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: retryTransientRequest,
  });
  const profile = useQuery({
    queryKey: ["employee-work-profile", scope, employeeId],
    queryFn: ({ signal }) => getWorkProfile(employeeId, signal),
    enabled: activeTab === "schedule" || activeTab === "profile",
    staleTime: 5 * 60_000,
    retry: retryTransientRequest,
  });
  const attendance = useQuery({
    queryKey: ["employee-attendance-range", scope, employeeId, attendanceMonth],
    queryFn: ({ signal }) =>
      getEmployeeAttendanceRange(employeeId, attendanceBounds.start, attendanceBounds.end, signal),
    enabled: activeTab === "attendance",
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: retryTransientRequest,
  });
  const attendanceDetail = useQuery({
    queryKey: ["employee-attendance-day", scope, employeeId, selectedAttendanceDay],
    queryFn: ({ signal }) => getDailyAttendance(employeeId, selectedAttendanceDay!, signal),
    enabled: activeTab === "attendance" && Boolean(selectedAttendanceDay),
    staleTime: selectedAttendanceDay === todayKey ? 30_000 : 5 * 60_000,
    retry: retryTransientRequest,
  });
  const leaveRequests = useQuery({
    queryKey: ["employee-leave-requests", scope, employeeId],
    queryFn: ({ signal }) => listEmployeeLeaveRequests(employeeId, signal),
    enabled: activeTab === "requests",
    staleTime: 30_000,
    retry: retryTransientRequest,
  });
  const timeRequests = useQuery({
    queryKey: ["employee-time-requests", scope, employeeId],
    queryFn: ({ signal }) =>
      listTimeAdjustmentRequests(
        {
          scopedTeamIds: scope,
          employeeId,
        },
        signal,
      ),
    enabled: activeTab === "requests",
    staleTime: 30_000,
    retry: retryTransientRequest,
  });
  const history = useQuery({
    queryKey: ["employee-change-history", scope, employeeId],
    queryFn: ({ signal }) => getEmployeeChangeHistory(employeeId, signal),
    enabled: activeTab === "history",
    staleTime: 5 * 60_000,
    retry: retryTransientRequest,
  });

  return {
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
  };
}
