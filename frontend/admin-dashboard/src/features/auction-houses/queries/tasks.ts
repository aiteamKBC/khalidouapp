import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/tasks";
import { explain } from "../model/messages";
import type { AssignBody, CreateTaskBody, UpdateTaskBody } from "../model/requests";
import { HouseError, type Name, type SharedTaskCalls, type TaskDetail } from "../model/types";
import { useHouseKeys } from "./keys";

/** Members with their open tasks, and the resolved rules. Read again when the window returns, because both move. */
export function useTaskForm(houseId: string, taskId?: string, enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.form(houseId, taskId),
    queryFn: ({ signal }) => api.readForm(houseId, taskId, signal),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}
export function useTask(taskId: string) {
  const keys = useHouseKeys();
  return useQuery({ queryKey: keys.task(taskId), queryFn: ({ signal }) => api.readTask(taskId, signal), staleTime: 10_000, refetchOnWindowFocus: true });
}

/** Puts a task the server just returned on screen, and refreshes the lists that count it. */
export function useRememberTask() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  return (task: TaskDetail) => {
    // An older read still on its way must not replace the newer answer.
    void client.cancelQueries({ queryKey: keys.task(task.id) });
    client.setQueryData(keys.task(task.id), task);
    for (const queryKey of [keys.board(task.house_id), keys.lists, keys.forms]) void client.invalidateQueries({ queryKey });
  };
}

export function useTaskActions(houseId: string) {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const onSuccess = useRememberTask();
  return {
    update: useMutation({ mutationFn: (input: { taskId: string; body: UpdateTaskBody }) => api.updateTask(input.taskId, input.body), onSuccess }),
    assign: useMutation({ mutationFn: (input: { taskId: string; body: AssignBody }) => api.assignTask(input.taskId, input.body), onSuccess }),
    addDependency: useMutation({ mutationFn: (input: { taskId: string; dependsOn: string }) => api.addDependency(input.taskId, input.dependsOn), onSuccess }),
    removeDependency: useMutation({ mutationFn: (input: { taskId: string; dependencyId: string }) => api.removeDependency(input.taskId, input.dependencyId), onSuccess }),
    archive: useMutation({
      mutationFn: (input: { taskId: string; reason: string }) => api.archiveTask(input.taskId, input.reason),
      onSuccess: () => {
        for (const queryKey of [keys.board(houseId), keys.lists, keys.forms]) void client.invalidateQueries({ queryKey });
      },
    }),
  };
}

export type FailedFile = { file: File; reason: Name };
/** Creates the task, then sends its files one at a time. A file that fails never undoes the task. */
export function useCreateTask(houseId: string) {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const remember = useRememberTask();
  return useMutation({
    mutationFn: async (input: { body: CreateTaskBody; files: File[]; onFile: (number: number) => void }) => {
      const task = await api.createTask(houseId, input.body);
      const sent = await sendFiles(task, input.files, input.onFile);
      return { task: sent.task, failed: sent.failed };
    },
    onSuccess: ({ task }, { body }) => {
      remember(task);
      if (body.house_settings) for (const queryKey of [keys.settings, keys.history]) void client.invalidateQueries({ queryKey });
    },
  });
}
async function sendFiles(task: TaskDetail, files: File[], onFile: (number: number) => void) {
  const failed: FailedFile[] = [];
  let latest = task;
  for (const [index, file] of files.entries()) {
    onFile(index + 1);
    try {
      latest = await api.sharedCalls.attach(task.id, file);
    } catch (error) {
      failed.push({ file, reason: explain(error) });
    }
  }
  return { task: latest, failed };
}
export function useSendFiles() {
  const remember = useRememberTask();
  return useMutation({
    mutationFn: (input: { task: TaskDetail; files: File[] }) => sendFiles(input.task, input.files, () => undefined),
    onSuccess: ({ task }) => remember(task),
  });
}

/** The calls the shared task screen makes, with refusals said in the person's language. */
export function useSharedCalls(say: (name: Name) => string): SharedTaskCalls {
  const lang = say({ en: "en", ar: "ar" });
  return useMemo(() => {
    const spoken = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
      try {
        return await run(...args);
      } catch (error) {
        if (!(error instanceof HouseError)) throw error;
        throw new HouseError(error.code, lang === "ar" ? explain(error).ar : explain(error).en, error.details);
      }
    };
    const calls = api.sharedCalls;
    return {
      task: spoken(calls.task), addItem: spoken(calls.addItem), changeItem: spoken(calls.changeItem), removeItem: spoken(calls.removeItem),
      comment: spoken(calls.comment), attach: spoken(calls.attach), openFile: spoken(calls.openFile), block: spoken(calls.block), unblock: spoken(calls.unblock),
    };
  }, [lang]);
}
