import { useAdminText } from "@/i18n/admin-text";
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
import { useAdminLanguage } from "@/features/assessments/i18n/admin";
import { useAuth } from "@/lib/auth";
import { linkedWork } from "@/lib/task-label";
import { formatMinutes, formatRelative } from "@/lib/format";

export const Route = createFileRoute("/_app/live-activity")({
  component: () => <Navigate to="/people" search={{ tab: "live" }} replace />,
});

export function LiveActivityPage({ embedded = false }: { embedded?: boolean }) {
  const tx = useAdminText();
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
  return (
    <div>
      {!embedded && (
        <PageHeader
          title={tx("Live Activity")}
          description={tx("Real-time tracking state across your workforce.")}
          actions={
            <span className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
              <RefreshCw className={`h-3 w-3 ${emps.isFetching ? "animate-spin" : ""}`} />
              {emps.isFetching ? tx("Refreshing...") : tx("Auto-refresh 30s")}
            </span>
          }
        />
      )}

      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Employee")}</TableHead>
              <TableHead>{tx("Team")}</TableHead>
              <TableHead>{tx("House")}</TableHead>
              <TableHead>{tx("Task")}</TableHead>
              <TableHead>{tx("Status")}</TableHead>
              <TableHead>{tx("Session")}</TableHead>
              <TableHead>{tx("Idle")}</TableHead>
              <TableHead>{tx("Last heartbeat")}</TableHead>
              <TableHead>{tx("Device")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(emps.data ?? []).map((employee) => {
              const work = linkedWork(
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
                  <TableCell className="text-sm">{work.house ?? "-"}</TableCell>
                  <TableCell className="text-sm">{work.task ?? "-"}</TableCell>
                  <TableCell>
                    <StatusBadge status={employee.status} />
                  </TableCell>
                  <TableCell>
                    {employee.sessionStart ? tx.time(formatMinutes(session)) : "-"}
                  </TableCell>
                  <TableCell>{tx.time(formatMinutes(employee.idleMinutes))}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {tx.time(formatRelative(employee.lastHeartbeat))}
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
