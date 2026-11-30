import { useQuery } from "@tanstack/react-query";
import { getTeamSummary, listTeamOwners, teamStats } from "@/api/teams";
import { listEmployees } from "@/api/employees";
import { listScreenshots } from "@/api/screenshots";
import { listTimesheets } from "@/api/timesheets";
import { listDevices } from "@/api/devices";
import { listProjects, listTaskMetrics, listTasks } from "@/api/projects";
import { listUsers } from "@/api/users";

// A team header is not a second membership cache. Each tab owns its reads.
export function useTeamDetailData(teamId: string, activeTab: string, canManage: boolean) {
  const team = useQuery({
    queryKey: ["team", teamId],
    queryFn: ({ signal }) => getTeamSummary(teamId, signal),
  });
  const stats = useQuery({
    queryKey: ["team-stats", teamId],
    queryFn: ({ signal }) => teamStats(teamId, signal),
    enabled: activeTab === "overview",
  });
  const emps = useQuery({
    queryKey: ["team-emps", teamId],
    queryFn: ({ signal }) => listEmployees([teamId], signal),
    enabled:
      activeTab === "overview" ||
      activeTab === "members" ||
      activeTab === "live" ||
      activeTab === "screenshots" ||
      activeTab === "work" ||
      activeTab === "devices" ||
      activeTab === "timesheets",
  });
  const allEmps = useQuery({
    queryKey: ["employees-all"],
    queryFn: ({ signal }) => listEmployees(undefined, signal),
    enabled: canManage && activeTab === "members",
  });
  const ownerUsers = useQuery({
    queryKey: ["team-owners", teamId],
    queryFn: ({ signal }) => listTeamOwners(teamId, signal),
    enabled: activeTab === "overview" || activeTab === "members",
  });
  const adminUsers = useQuery({
    queryKey: ["users"],
    queryFn: ({ signal }) => listUsers(signal),
    enabled: canManage && (activeTab === "overview" || activeTab === "members"),
  });
  const shots = useQuery({
    queryKey: ["team-shots", teamId],
    queryFn: ({ signal }) => listScreenshots([teamId], {}, signal),
    enabled: activeTab === "screenshots",
  });
  const ts = useQuery({
    queryKey: ["team-ts", teamId],
    queryFn: ({ signal }) => listTimesheets([teamId], "monthly", undefined, undefined, signal),
    enabled: activeTab === "timesheets",
  });
  const devs = useQuery({
    queryKey: ["team-devs", teamId],
    queryFn: ({ signal }) => listDevices([teamId], signal),
    enabled: activeTab === "devices",
  });
  const workTasks = useQuery({
    queryKey: ["tasks", "team", teamId],
    queryFn: ({ signal }) => listTasks({ teamId }, signal),
    enabled: activeTab === "work",
  });
  const workProjects = useQuery({
    queryKey: ["projects", "team", teamId],
    queryFn: ({ signal }) => listProjects([teamId], signal),
    enabled: activeTab === "work",
  });
  const workMetrics = useQuery({
    queryKey: ["task-metrics", teamId],
    queryFn: ({ signal }) => listTaskMetrics(teamId, signal),
    enabled: activeTab === "work",
  });
  return {
    team,
    stats,
    emps,
    allEmps,
    ownerUsers,
    adminUsers,
    shots,
    ts,
    devs,
    workTasks,
    workProjects,
    workMetrics,
  };
}
