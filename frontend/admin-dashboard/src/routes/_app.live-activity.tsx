import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card } from "@/components/admin/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { StatusBadge } from "@/components/admin/status-badge";
import { listMonitoringEmployees } from "@/api/employees";
import { listTeams } from "@/api/teams";
import { listTasks } from "@/api/projects";
import { useAdminLanguage } from "@/features/assessments/i18n/admin";
import { useAuth } from "@/lib/auth";
import { linkedWork } from "@/lib/task-label";
import { formatMinutes, formatRelative } from "@/lib/format";

export const Route = createFileRoute("/_app/live-activity")({
  component: () => <Navigate to="/people" search={{ tab: "live" }} replace />,
});

export function LiveActivityPage({ embedded = false }: { embedded?: boolean }) {
  const { scopedTeamIds } = useAuth();
  const { language } = useAdminLanguage();
  const scope = scopedTeamIds();
  const emps = useQuery({
    queryKey: ["live", scope],
    queryFn: ({ signal }) => listMonitoringEmployees(scope, signal),
    staleTime: 20_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });
  const tasks = useQuery({
    queryKey: ["tasks", scope],
    queryFn: ({ signal }) => listTasks({ scopedTeamIds: scope }, signal),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  return (
    <div>
      {!embedded && (
        <PageHeader
          title="Live Activity"
          description="Real-time tracking state across your workforce."
          actions={
            <span className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
              <RefreshCw className={`h-3 w-3 ${emps.isFetching ? "animate-spin" : ""}`} />
              {emps.isFetching ? "Refreshing..." : "Auto-refresh 30s"}
            </span>
          }
        />
      )}

      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead>Team</TableHead>
              <TableHead>Project</TableHead>
              <TableHead>Task</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Session</TableHead>
              <TableHead>Idle</TableHead>
              <TableHead>Last heartbeat</TableHead>
              <TableHead>Device</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(emps.data ?? []).map((employee) => {
              const work = linkedWork(
                (tasks.data ?? []).find((item) => item.id === employee.currentTaskId),
                {
                  taskId: employee.currentTaskId,
                  taskName: employee.currentTaskName,
                  houseName: employee.currentHouseName,
                },
                language,
              );
              const team = (teams.data ?? []).find(
                (item) => item.id === (employee.currentTeamId ?? employee.teamIds[0]),
              );
              const session = employee.sessionStart
                ? Math.round((Date.now() - new Date(employee.sessionStart).getTime()) / 60000)
                : 0;
              return (
                <TableRow key={employee.id}>
                  <TableCell className="font-medium">{employee.name}</TableCell>
                  <TableCell className="text-sm">{team?.name ?? "-"}</TableCell>
                  <TableCell className="text-sm">{work.project ?? "-"}</TableCell>
                  <TableCell className="text-sm">{work.task ?? "-"}</TableCell>
                  <TableCell>
                    <StatusBadge status={employee.status} />
                  </TableCell>
                  <TableCell>{employee.sessionStart ? formatMinutes(session) : "-"}</TableCell>
                  <TableCell>{formatMinutes(employee.idleMinutes)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {formatRelative(employee.lastHeartbeat)}
                  </TableCell>
                  <TableCell className="text-sm">{employee.currentDeviceName ?? "-"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
