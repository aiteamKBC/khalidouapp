import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  Archive,
  BriefcaseBusiness,
  CheckCircle2,
  Clock3,
  Copy,
  Edit3,
  ListTodo,
  RotateCcw,
  Users,
} from "lucide-react";
import { duplicateProject, updateProject } from "@/api/projects";
import { BackButton } from "@/components/ui/back-button";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { StatusBadge } from "@/components/admin/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime, formatMinutes } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import {
  useProjectDetailData,
  type ProjectDetailTab,
} from "@/features/projects/queries/useProjectDetailData";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/projects/$projectId")({
  component: ProjectDetailPage,
});

function ProjectDetailPage() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canManageWork = can("projects.manage");
  const canViewPeople = can("people.view");
  const [tab, setTab] = useState<ProjectDetailTab>("overview");
  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [teamId, setTeamId] = useState("");
  useEffect(() => {
    setTab("overview");
    setEditOpen(false);
  }, [projectId]);
  useEffect(() => {
    if (!canViewPeople && tab === "members") setTab("overview");
  }, [canViewPeople, tab]);
  const { project, summary, tasks, teams, employees, metrics } = useProjectDetailData(
    projectId,
    tab,
    editOpen && canManageWork,
    canViewPeople,
  );
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project", projectId] }),
      queryClient.invalidateQueries({ queryKey: ["projects"] }),
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      queryClient.invalidateQueries({ queryKey: ["project-summaries"] }),
      queryClient.invalidateQueries({ queryKey: ["task-metrics"] }),
    ]);
  };
  const editMutation = useMutation({
    mutationFn: () => updateProject(projectId, { name, description, teamId }),
    onSuccess: async () => {
      setEditOpen(false);
      await refresh();
      toast.success("Project updated");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Update failed"),
  });
  const statusMutation = useMutation({
    mutationFn: (status: "active" | "archived") => updateProject(projectId, { status }),
    onSuccess: refresh,
  });
  const duplicateMutation = useMutation({
    mutationFn: () => duplicateProject(projectId),
    onSuccess: (copy) => {
      toast.success("Project duplicated with its tasks");
      void navigate({ to: "/projects/$projectId", params: { projectId: copy.id } });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Duplicate failed"),
  });
  const projectTasks = useMemo(() => tasks.data ?? [], [tasks.data]);
  const progress = summary.data?.progress;
  const tracked = summary.data ? Math.floor(summary.data.trackedSeconds / 60) : undefined;
  const lastActivity = summary.data?.lastActiveAt;
  const memberIds = new Set(
    projectTasks.flatMap((task) => [task.assigneeEmployeeId, ...task.collaboratorEmployeeIds]),
  );
  const projectMembers = (employees.data ?? []).filter((employee) => memberIds.has(employee.id));
  const needsPeople = canViewPeople && (tab === "members" || tab === "tasks");
  const detailError =
    tasks.isError || (needsPeople && employees.isError) || (tab === "members" && metrics.isError);
  const detailPending =
    tasks.isPending ||
    (needsPeople && employees.isPending) ||
    (tab === "members" && metrics.isPending);
  const retryDetails = () => {
    void tasks.refetch();
    if (needsPeople) void employees.refetch();
    if (tab === "members") void metrics.refetch();
  };

  if (project.isLoading)
    return <p className="p-6 text-sm text-muted-foreground">Loading project...</p>;
  if (!project.data)
    return (
      <div role="alert" className="space-y-3 p-6 text-sm">
        <p>Project could not be loaded.</p>
        <Button variant="outline" onClick={() => void project.refetch()}>
          Retry project
        </Button>
      </div>
    );

  function openEdit() {
    setName(project.data?.name ?? "");
    setDescription(project.data?.description ?? "");
    setTeamId(project.data?.teamId ?? "");
    setEditOpen(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <BackButton fallbackHref="/projects" variant="ghost" size="sm" className="mb-2 -ml-3" />
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-lg font-semibold text-primary">
              {project.data.name[0]?.toUpperCase()}
            </div>
            <div>
              <h1 className="text-2xl font-semibold">{project.data.name}</h1>
              <p className="text-sm text-muted-foreground">
                {project.data.teamName ?? "Team"} · Created{" "}
                {new Date(project.data.createdAt).toLocaleDateString()}
              </p>
            </div>
          </div>
        </div>
        {canManageWork && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={openEdit}>
              <Edit3 className="mr-2 h-4 w-4" /> Edit
            </Button>
            <Button
              variant="outline"
              loading={duplicateMutation.isPending}
              disabled={duplicateMutation.isPending}
              onClick={() => duplicateMutation.mutate()}
            >
              <Copy className="mr-2 h-4 w-4" /> Duplicate
            </Button>
            {project.data.status === "active" ? (
              <Button variant="outline" onClick={() => statusMutation.mutate("archived")}>
                <Archive className="mr-2 h-4 w-4" /> Archive
              </Button>
            ) : (
              <Button variant="outline" onClick={() => statusMutation.mutate("active")}>
                <RotateCcw className="mr-2 h-4 w-4" /> Restore
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <MetricCard icon={BriefcaseBusiness} label="Status">
          <StatusBadge status={project.data.status} />
        </MetricCard>
        <MetricCard icon={Users} label="Members" value={summary.data?.memberCount ?? "—"} />
        <MetricCard icon={ListTodo} label="Tasks" value={summary.data?.taskCount ?? "—"} />
        <MetricCard
          icon={CheckCircle2}
          label="Progress"
          value={progress === undefined ? "—" : `${progress}%`}
        />
        <MetricCard
          icon={Clock3}
          label="Tracked"
          value={tracked === undefined ? "—" : formatMinutes(tracked)}
        />
      </div>

      {summary.isError && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-lg border p-3 text-sm"
        >
          <span>Project summary could not be loaded.</span>
          <Button variant="outline" onClick={() => void summary.refetch()}>
            Retry summary
          </Button>
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto border-b">
        {(
          [
            ["overview", "Overview"],
            ["members", "Members"],
            ["tasks", "Tasks"],
            ["activity", "Activity"],
          ] as const
        )
          .filter(([value]) => value !== "members" || canViewPeople)
          .map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={`border-b-2 px-4 py-3 text-sm font-medium ${tab === value ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </button>
          ))}
      </div>

      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
          <Card>
            <CardHeader>
              <CardTitle>Project progress</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div>
                <div className="mb-2 flex justify-between text-sm">
                  <span>
                    Average stage across {summary.data?.progressTaskCount ?? "—"} active tasks (
                    {summary.data?.completedTaskCount ?? "—"} completed)
                  </span>
                  <strong>{progress === undefined ? "—" : `${progress}%`}</strong>
                </div>
                <Progress value={progress} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Summary
                  label="Tracked"
                  value={tracked === undefined ? "—" : formatMinutes(tracked)}
                />
                <Summary
                  label="Last active"
                  value={
                    lastActivity
                      ? new Date(lastActivity).toLocaleDateString()
                      : summary.data
                        ? "No activity"
                        : "—"
                  }
                />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Project information</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <Summary label="Team" value={project.data.teamName ?? "—"} />
              <Summary label="Description" value={project.data.description || "No description"} />
              <Summary label="Updated" value={formatDateTime(project.data.updatedAt)} />
            </CardContent>
          </Card>
        </div>
      )}

      {tab !== "overview" && detailError && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-lg border p-3 text-sm"
        >
          <span>Project details could not be loaded.</span>
          <Button variant="outline" onClick={retryDetails}>
            Retry project details
          </Button>
        </div>
      )}
      {tab !== "overview" && !detailError && detailPending && (
        <p role="status">Loading project details...</p>
      )}
      {tab === "members" && canViewPeople && !detailError && !detailPending && (
        <MembersTable
          employees={projectMembers}
          tasks={projectTasks}
          metrics={metrics.data ?? []}
        />
      )}
      {tab === "tasks" && !detailError && !detailPending && (
        <TasksTable tasks={projectTasks} employees={employees.data ?? []} />
      )}
      {tab === "activity" && !detailError && !detailPending && (
        <Card>
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
          </CardHeader>
          <CardContent className="divide-y p-0">
            {[...projectTasks]
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
              .map((task) => (
                <div key={task.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div>
                    <p className="text-sm font-medium">{task.name}</p>
                    <p className="text-xs text-muted-foreground">
                      Moved/updated in {task.stage.replaceAll("_", " ")}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(task.updatedAt)}
                  </span>
                </div>
              ))}
          </CardContent>
        </Card>
      )}

      {canManageWork && (
        <Dialog open={editOpen} onOpenChange={setEditOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit project</DialogTitle>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                editMutation.mutate();
              }}
            >
              <div className="space-y-1.5">
                <Label>Name</Label>
                <Input value={name} onChange={(event) => setName(event.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Description</Label>
                <Textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Team</Label>
                <Select value={teamId} onValueChange={setTeamId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(teams.data ?? []).map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex justify-end">
                <Button
                  type="submit"
                  loading={editMutation.isPending}
                  disabled={!name.trim() || !teamId || editMutation.isPending}
                >
                  Save project
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function MetricCard({
  icon: Icon,
  label,
  value,
  children,
}: {
  icon: typeof Activity;
  label: string;
  value?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card className="p-4" role="group" aria-label={`${label} summary`}>
      <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="h-4 w-4" />
        {label}
      </div>
      <div className="text-xl font-semibold">{value ?? children}</div>
    </Card>
  );
}

function Summary({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-medium">{value}</p>
    </div>
  );
}

function MembersTable({
  employees,
  tasks,
  metrics,
}: {
  employees: import("@/types").Employee[];
  tasks: import("@/types").Task[];
  metrics: Array<{ taskId: string; activeMinutes: number; idleMinutes: number }>;
}) {
  return (
    <Card className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Member</TableHead>
            <TableHead>Project role</TableHead>
            <TableHead>Tasks</TableHead>
            <TableHead>Current task</TableHead>
            <TableHead>Assigned-task time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {employees.map((employee) => {
            const own = tasks.filter(
              (task) =>
                task.assigneeEmployeeId === employee.id ||
                task.collaboratorEmployeeIds.includes(employee.id),
            );
            const tracked = metrics
              .filter((metric) => own.some((task) => task.id === metric.taskId))
              .reduce((sum, metric) => sum + metric.activeMinutes + metric.idleMinutes, 0);
            const current = own.find((task) => task.id === employee.currentTaskId);
            return (
              <TableRow key={employee.id}>
                <TableCell className="font-medium">{employee.name}</TableCell>
                <TableCell>Team member</TableCell>
                <TableCell>{own.length}</TableCell>
                <TableCell>{current?.name ?? "—"}</TableCell>
                <TableCell>{formatMinutes(tracked)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

function TasksTable({
  tasks,
  employees,
}: {
  tasks: import("@/types").Task[];
  employees: import("@/types").Employee[];
}) {
  return (
    <Card className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Task</TableHead>
            <TableHead>Assignee</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead>Deadline</TableHead>
            <TableHead>Progress</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks.map((task) => {
            const done = task.checklist.filter((item) => item.completed).length;
            const progress = task.checklist.length
              ? Math.round((done / task.checklist.length) * 100)
              : task.stage === "completed"
                ? 100
                : 0;
            return (
              <TableRow key={task.id}>
                <TableCell>
                  <Link
                    to="/projects"
                    search={{ taskId: task.id }}
                    className="font-medium hover:text-primary"
                  >
                    {task.name}
                  </Link>
                </TableCell>
                <TableCell>
                  {task.assigneeEmployeeId
                    ? (employees.find((employee) => employee.id === task.assigneeEmployeeId)
                        ?.name ?? "Assigned employee")
                    : "Unassigned"}
                </TableCell>
                <TableCell>{task.stage.replaceAll("_", " ")}</TableCell>
                <TableCell>{task.deadline ?? "—"}</TableCell>
                <TableCell className="min-w-32">
                  <div className="flex items-center gap-2">
                    <Progress value={progress} className="h-1.5" />
                    <span className="text-xs">{progress}%</span>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
