import { useQuery } from "@tanstack/react-query";
import { downloadTaskAttachment, getTaskWorkspace } from "@/api/projects";

export function useTaskInspectionData(taskId: string) {
  const workspace = useQuery({
    queryKey: ["task-workspace", taskId],
    queryFn: ({ signal }) => getTaskWorkspace(taskId, signal),
    staleTime: 30_000,
  });
  return {
    workspace,
    downloadAttachment: (attachmentId: string) => downloadTaskAttachment(taskId, attachmentId),
  };
}
