import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { StatCard } from "@/components/ui/stat-card";
import { buildReport } from "@/features/reports/model/report";
import { useReportPageData } from "@/features/reports/queries/useReportPageData";
import { useAuth } from "@/lib/auth";
import { Clock, Camera, Activity, Coffee } from "lucide-react";
import { downloadCSV, formatDurationSeconds } from "@/lib/format";

export const Route = createFileRoute("/_app/reports")({
  component: ReportsPage,
});

function ReportsPage() {
  const tx = useAdminText();
  const { scopedTeamIds, can } = useAuth();
  const scope = scopedTeamIds();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [teamId, setTeamId] = useState("all");
  const [empId, setEmpId] = useState("all");
  // Every report query carries the same team/employee/date filters — in both the
  // query key (so results refresh) and the request — so the summary cards, the
  // charts, and the export all reflect the current selection consistently (W9).
  const reportFilters = {
    scopedTeamIds: scope,
    selectedTeamId: teamId,
    selectedEmployeeId: empId,
    dateFrom: from || undefined,
    dateTo: to || undefined,
  };
  const { snapshot: totals, teams, employees: emps } = useReportPageData(reportFilters);
  const report = useMemo(
    () =>
      totals.isSuccess && teams.isSuccess
        ? buildReport(
            totals.data,
            teams.data.filter((team) => teamId === "all" || team.id === teamId),
            totals.data.employees,
          )
        : undefined,
    [totals.data, totals.isSuccess, teams.data, teams.isSuccess, teamId],
  );

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("Reports")}
        description={tx("Aggregated productivity insights.")}
        actions={
          can("reports.export") ? (
            <>
              <Button
                variant="outline"
                disabled={!report || totals.isFetching || teams.isFetching}
                onClick={() =>
                  report && downloadCSV("report-hours-by-employee.csv", report.byEmployee)
                }
              >
                <Download className="h-4 w-4 mr-2" />
                {tx("Export CSV")}
              </Button>
            </>
          ) : undefined
        }
      />

      <Card className="p-4 mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <DateInput
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder={tx("From")}
          />
          <DateInput value={to} onChange={(e) => setTo(e.target.value)} placeholder={tx("To")} />
          <Select
            value={teamId}
            onValueChange={(value) => {
              setTeamId(value);
              setEmpId("all");
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={tx("Team")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All teams")}</SelectItem>
              {(teams.data ?? []).map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={empId} onValueChange={setEmpId}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Employee")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All employees")}</SelectItem>
              {(emps.data ?? []).map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            onClick={() => {
              setFrom("");
              setTo("");
              setTeamId("all");
              setEmpId("all");
            }}
          >
            {tx("Reset")}
          </Button>
        </div>
      </Card>

      {(totals.isPending || teams.isPending) && (
        <Card className="mb-4 p-6 text-sm text-muted-foreground" role="status">
          {tx("Loading selected report…")}
        </Card>
      )}
      {(totals.isError || teams.isError) && (
        <Card className="mb-4 flex items-center justify-between gap-4 p-6" role="alert">
          <p className="text-sm font-semibold">{tx("Reports could not be loaded")}</p>
          <Button
            variant="outline"
            onClick={() => {
              if (totals.isError) void totals.refetch();
              if (teams.isError) void teams.refetch();
            }}
          >
            {tx("Retry reports")}
          </Button>
        </Card>
      )}
      {emps.isError && (
        <Card className="mb-4 flex items-center justify-between gap-4 p-4">
          <p className="text-sm text-muted-foreground">
            {tx("Employee filter options could not be loaded.")}
          </p>
          <Button variant="outline" onClick={() => void emps.refetch()}>
            {tx("Retry employee filters")}
          </Button>
        </Card>
      )}

      {report && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-6">
            <StatCard
              label={tx("Tracked time")}
              value={tx.time(formatDurationSeconds(report.totalSeconds))}
              icon={Clock}
              tone="info"
            />
            <StatCard
              label={tx("Active")}
              value={tx.time(formatDurationSeconds(report.activeSeconds))}
              icon={Activity}
              tone="success"
            />
            <StatCard
              label={tx("Idle")}
              value={tx.time(formatDurationSeconds(report.idleSeconds))}
              icon={Coffee}
              tone="warning"
            />
            <StatCard label={tx("Screenshots")} value={report.screenshots} icon={Camera} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{tx("Hours by team")}</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer>
                  <BarChart data={report.byTeam}>
                    <XAxis dataKey="team" stroke="var(--muted-foreground)" fontSize={12} />
                    <YAxis stroke="var(--muted-foreground)" fontSize={12} />
                    <Tooltip
                      formatter={(value) => `${Number(value).toFixed(2)} h`}
                      contentStyle={{
                        background: "var(--popover)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="hours" fill="var(--primary)" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{tx("Active vs idle")}</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={[
                        { name: tx("Active"), value: report.activeVsIdle.active },
                        { name: tx("Idle"), value: report.activeVsIdle.idle },
                      ]}
                      dataKey="value"
                      nameKey="name"
                      outerRadius={80}
                      innerRadius={50}
                    >
                      <Cell fill="var(--success)" />
                      <Cell fill="var(--warning)" />
                    </Pie>
                    <Legend />
                    <Tooltip
                      formatter={(value) => `${Number(value).toFixed(2)} h`}
                      contentStyle={{
                        background: "var(--popover)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>{tx("Hours by employee")}</CardTitle>
              </CardHeader>
              <CardContent className="h-80">
                <ResponsiveContainer>
                  <BarChart data={report.byEmployee}>
                    <XAxis
                      dataKey="employee"
                      stroke="var(--muted-foreground)"
                      fontSize={11}
                      interval={0}
                      angle={-20}
                      textAnchor="end"
                      height={70}
                    />
                    <YAxis stroke="var(--muted-foreground)" fontSize={12} />
                    <Tooltip
                      formatter={(value) => `${Number(value).toFixed(2)} h`}
                      contentStyle={{
                        background: "var(--popover)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="hours" fill="var(--info)" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
