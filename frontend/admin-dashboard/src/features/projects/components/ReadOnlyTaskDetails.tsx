import { useQuery } from "@tanstack/react-query";
import { getTaskWorkspace, downloadTaskAttachment } from "@/api/projects";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { SheetHeader, SheetTitle, SheetDescription } from "@/components/admin/sheet";
import { formatDateTime, formatMinutes } from "@/lib/format";
import type { Task } from "@/types";
import { toast } from "sonner";

export default function ReadOnlyTaskDetails({
  task,
  onOpenTask,
}: {
  task: Task;
  onOpenTask: (id: string) => void;
}) {
  const workspace = useQuery({
    queryKey: ["task-workspace", task.id],
    queryFn: ({ signal }) => getTaskWorkspace(task.id, signal),
    staleTime: 30_000,
  });
  async function download(id: string, name: string) {
    try {
      const blob = await downloadTaskAttachment(task.id, id);
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = name;
        anchor.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Attachment could not be downloaded");
    }
  }
  return (
    <div className="space-y-5">
      <SheetHeader>
        <SheetTitle>{task.name}</SheetTitle>
        <SheetDescription>{task.projectName} · View only</SheetDescription>
      </SheetHeader>
      <Card>
        <CardContent className="space-y-3 p-5">
          <div className="flex flex-wrap gap-3 text-sm">
            <span>{task.stage.replaceAll("_", " ")}</span>
            <span>{task.priority} priority</span>
            <span>Deadline: {task.deadline ?? "None"}</span>
          </div>
          <p className="whitespace-pre-wrap text-sm text-muted-foreground">
            {task.description || "No description."}
          </p>
          <h3 className="font-semibold">Checklist</h3>
          {task.checklist.length ? (
            <ul className="space-y-2 text-sm">
              {task.checklist.map((item) => (
                <li key={item.id}>
                  {item.completed ? "✓" : "○"} {item.title}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No checklist items.</p>
          )}
        </CardContent>
      </Card>
      {workspace.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading task activity...
        </p>
      )}
      {workspace.isError && (
        <div role="alert" className="space-y-2">
          <p>Task activity could not be loaded.</p>
          <Button variant="outline" onClick={() => void workspace.refetch()}>
            Retry task activity
          </Button>
        </div>
      )}
      {workspace.data && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Comments</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {workspace.data.comments.map((comment) => (
                <article key={comment.id} className="rounded-lg border p-3 text-sm">
                  <p className="font-semibold">{comment.authorName}</p>
                  <p className="whitespace-pre-wrap">{comment.body}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {formatDateTime(comment.createdAt)}
                  </p>
                </article>
              ))}
              {!workspace.data.comments.length && (
                <p className="text-sm text-muted-foreground">No comments yet.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Files and dependencies</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {workspace.data.attachments.map((file) => (
                <Button
                  key={file.id}
                  variant="outline"
                  className="mr-2"
                  onClick={() => void download(file.id, file.fileName)}
                >
                  {file.fileName}
                </Button>
              ))}
              {workspace.data.dependencies.map((dependency) => (
                <Button
                  key={dependency.id}
                  variant="ghost"
                  onClick={() => onOpenTask(dependency.taskId)}
                >
                  {dependency.name} · {dependency.stage.replaceAll("_", " ")}
                </Button>
              ))}
              {!workspace.data.attachments.length && !workspace.data.dependencies.length && (
                <p className="text-sm text-muted-foreground">No files or dependencies.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Work logs</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {workspace.data.workLogs.map((log, index) => (
                <div
                  key={`${log.employeeId}-${index}`}
                  className="flex justify-between gap-3 border-b py-2"
                >
                  <span>{log.employeeName}</span>
                  <span>
                    {formatMinutes(Math.floor(log.activeSeconds / 60))} active ·{" "}
                    {formatMinutes(Math.floor(log.idleSeconds / 60))} idle
                  </span>
                </div>
              ))}
              {!workspace.data.workLogs.length && (
                <p className="text-muted-foreground">No tracked work yet.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {workspace.data.history.map((item) => (
                <p key={item.id}>
                  {item.actorName} · {item.action.replaceAll("_", " ")}{" "}
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(item.createdAt)}
                  </span>
                </p>
              ))}
              {!workspace.data.history.length && (
                <p className="text-muted-foreground">No activity yet.</p>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
