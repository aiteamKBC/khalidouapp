import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute, Link, Navigate, Outlet, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/admin/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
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
import { useAuth } from "@/lib/auth";
import { permissions } from "@/lib/permissions";
import { employeeDisplayStatus, listEmployees } from "@/api/employees";
import { listTeams } from "@/api/teams";
import { formatMinutes, formatRelative } from "@/lib/format";

export const Route = createFileRoute("/_app/employees")({
  component: EmployeesPage,
});

function EmployeesPage() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return pathname !== "/employees" ? (
    <Outlet />
  ) : (
    <Navigate to="/people" search={{ tab: "live" }} replace />
  );
}

export function EmployeesList({ embedded = false }: { embedded?: boolean }) {
  const tx = useAdminText();
  const { scopedTeamIds, can } = useAuth();
  const canManagePeople = can(permissions.peopleManage);
  const scope = scopedTeamIds();
  const emps = useQuery({
    queryKey: ["employees", scope],
    queryFn: ({ signal }) => listEmployees(scope, signal),
    staleTime: 20_000,
    refetchOnWindowFocus: false,
    placeholderData: (previous) => previous,
  });
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: (previous) => previous,
  });

  const [q, setQ] = useState("");
  const [teamId, setTeamId] = useState("all");
  const [jobTitle, setJobTitle] = useState("all");
  const [status, setStatus] = useState("all");

  const jobTitles = useMemo(
    () =>
      Array.from(new Set((emps.data ?? []).map((employee) => employee.jobTitle).filter(Boolean))),
    [emps.data],
  );

  const rows = useMemo(
    () =>
      (emps.data ?? []).filter((employee) => {
        const needle = q.trim().toLowerCase();
        if (
          needle &&
          !`${employee.name} ${employee.email} ${employee.code}`.toLowerCase().includes(needle)
        )
          return false;
        if (teamId !== "all" && !employee.teamIds.includes(teamId)) return false;
        if (jobTitle !== "all" && employee.jobTitle !== jobTitle) return false;
        const displayStatus = employeeDisplayStatus(employee);
        if (status !== "all" && displayStatus !== status) return false;
        return true;
      }),
    [emps.data, q, teamId, jobTitle, status],
  );

  return (
    <div>
      {!embedded && (
        <PageHeader
          title={tx("Employees")}
          description={tx("Monitor employee activity. Add or manage people from the People page.")}
          actions={
            canManagePeople && (
              <Button asChild>
                <Link to="/people" search={{ tab: "directory" }}>
                  <Plus className="h-4 w-4 mr-2" />
                  {tx("Add person")}
                </Link>
              </Button>
            )
          }
        />
      )}

      <Card className="p-4 mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={tx("Search employees...")}
              value={q}
              onChange={(event) => setQ(event.target.value)}
              className="ps-8"
            />
          </div>
          <Select value={teamId} onValueChange={setTeamId}>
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
          <Select value={jobTitle} onValueChange={setJobTitle}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Job title")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All job titles")}</SelectItem>
              {jobTitles.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Status")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All statuses")}</SelectItem>
              <SelectItem value="invited">{tx("Invited")}</SelectItem>
              <SelectItem value="app_pending">{tx("App pending")}</SelectItem>
              <SelectItem value="active">{tx("Active")}</SelectItem>
              <SelectItem value="idle">{tx("Idle")}</SelectItem>
              <SelectItem value="locked">{tx("Locked")}</SelectItem>
              <SelectItem value="sleeping">{tx("Sleeping")}</SelectItem>
              <SelectItem value="on_break">{tx("On break")}</SelectItem>
              <SelectItem value="break_work">{tx("Working during break")}</SelectItem>
              <SelectItem value="off_shift">{tx("Off shift")}</SelectItem>
              <SelectItem value="offline">{tx("Offline")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Card>

      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Employee")}</TableHead>
              <TableHead>{tx("Code")}</TableHead>
              <TableHead>{tx("Job title")}</TableHead>
              <TableHead>{tx("Status")}</TableHead>
              <TableHead>{tx("Worked today")}</TableHead>
              <TableHead>{tx("Active")}</TableHead>
              <TableHead>{tx("Idle")}</TableHead>
              <TableHead>{tx("Last heartbeat")}</TableHead>
              <TableHead>{tx("Device")}</TableHead>
              <TableHead className="text-right">{tx("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((employee) => (
              <TableRow key={employee.id}>
                <TableCell>
                  <div className="font-medium">{employee.name}</div>
                  <div className="text-xs text-muted-foreground">{employee.email}</div>
                </TableCell>
                <TableCell className="font-mono text-xs">{employee.code}</TableCell>
                <TableCell>{employee.jobTitle || "-"}</TableCell>
                <TableCell>
                  <StatusBadge status={employeeDisplayStatus(employee)} />
                </TableCell>
                <TableCell>{tx.time(formatMinutes(employee.workedTodayMinutes))}</TableCell>
                <TableCell>{tx.time(formatMinutes(employee.activeMinutes))}</TableCell>
                <TableCell>{tx.time(formatMinutes(employee.idleMinutes))}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {tx.time(formatRelative(employee.lastHeartbeat))}
                </TableCell>
                <TableCell className="text-sm">{employee.currentDeviceName ?? "-"}</TableCell>
                <TableCell className="text-right">
                  <Button asChild variant="ghost" size="sm">
                    <Link
                      to="/monitoring"
                      search={{
                        employeeId: employee.id,
                        day: todayIsoDate(),
                        tab: "attendance",
                      }}
                    >
                      {tx("Monitor")}
                    </Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="py-10 text-center text-sm text-muted-foreground">
                  {tx("No employees match your filters.")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

function todayIsoDate() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
