import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/tasks";
import { explain } from "../model/messages";
import type {
  ArchiveTaskBody,
  AssignBody,
  AssignRestBody,
  AuctionTermsBody,
  AwardBody,
  AwardPartsBody,
  AwardUnitsBody,
  CreateTaskBody,
  DecideShareBody,
  DropRestBody,
  FailTaskBody,
  RelistBody,
  SetSharesBody,
  SkipStepBody,
  UpdateTaskBody,
} from "../model/requests";
import { HouseError, type Comparison, type SharedTaskCalls, type TaskDetail } from "../model/types";
import { LIVE_EVERY } from "./houses";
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
export function useTask(taskId: string, enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.task(taskId),
    queryFn: ({ signal }) => api.readTask(taskId, signal),
    enabled,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
}

/** Puts a task the server just returned on screen, and refreshes the lists that count it. */
export function useRememberTask() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  return (task: TaskDetail) => {
    // An older read still on its way must not replace the newer answer.
    void client.cancelQueries({ queryKey: keys.task(task.id) });
    client.setQueryData(keys.task(task.id), task);
    for (const queryKey of [
      keys.board(task.house_id),
      [...keys.root, "brief"],
      [...keys.root, "workday"],
      [...keys.root, "task-history"],
      keys.lists,
      keys.forms,
      keys.bids(task.id),
      keys.routines,
    ])
      void client.invalidateQueries({ queryKey });
  };
}

export function useTaskActions(houseId: string) {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const onSuccess = useRememberTask();
  return {
    update: useMutation({
      mutationFn: (input: { taskId: string; body: UpdateTaskBody }) =>
        api.updateTask(input.taskId, input.body),
      onSuccess,
    }),
    assign: useMutation({
      mutationFn: (input: { taskId: string; body: AssignBody }) =>
        api.assignTask(input.taskId, input.body),
      onSuccess,
    }),
    addDependency: useMutation({
      mutationFn: (input: { taskId: string; dependsOn: string }) =>
        api.addDependency(input.taskId, input.dependsOn),
      onSuccess,
    }),
    removeDependency: useMutation({
      mutationFn: (input: { taskId: string; dependencyId: string }) =>
        api.removeDependency(input.taskId, input.dependencyId),
      onSuccess,
    }),
    setShares: useMutation({
      mutationFn: (input: { taskId: string; body: SetSharesBody }) =>
        api.setShares(input.taskId, input.body),
      onSuccess,
    }),
    decideShare: useMutation({
      mutationFn: (input: { taskId: string; shareId: string; body: DecideShareBody }) =>
        api.decideShare(input.taskId, input.shareId, input.body),
      onSuccess,
    }),
    fail: useMutation({
      mutationFn: (input: { taskId: string; body: FailTaskBody }) =>
        api.failTask(input.taskId, input.body),
      onSuccess,
    }),
    skipStep: useMutation({
      mutationFn: (input: { taskId: string; body: SkipStepBody }) =>
        api.skipStep(input.taskId, input.body),
      onSuccess: (task: TaskDetail) => {
        onSuccess(task);
        // The turn may now be this reader's own.
        void client.invalidateQueries({ queryKey: keys.status });
      },
    }),
    archive: useMutation({
      mutationFn: (input: { taskId: string; body: ArchiveTaskBody }) =>
        api.archiveTask(input.taskId, input.body),
      onSuccess: () => {
        for (const queryKey of [keys.board(houseId), keys.lists, keys.forms, keys.routines])
          void client.invalidateQueries({ queryKey });
      },
    }),
  };
}

/** The task and its files go in one request: either all of it exists afterwards, or none of it. */
export function useCreateTask(houseId: string) {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const remember = useRememberTask();
  return useMutation({
    mutationFn: (input: { body: CreateTaskBody; files: File[] }) =>
      api.createTask(houseId, input.body, input.files),
    onSuccess: (task, { body }) => {
      remember(task);
      if (body.house_settings)
        for (const queryKey of [keys.settings, keys.history])
          void client.invalidateQueries({ queryKey });
    },
  });
}

/* ---------- auctions ---------- */

/** Every bid on the live or latest round. `offset` corrects a computer clock that is wrong: add it to Date.now(). */
export function useComparison(taskId: string, enabled = true) {
  const keys = useHouseKeys();
  const query = useQuery({
    queryKey: keys.bids(taskId),
    queryFn: ({ signal }) => api.readBids(taskId, signal),
    enabled,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchInterval: (one) => (one.state.data?.auction.state === "open" ? LIVE_EVERY : false),
  });
  const offset = query.data ? Date.parse(query.data.server_time) - query.dataUpdatedAt : 0;
  return { ...query, offset };
}
/** Everything a manager does to a round. The answer goes on screen at once and the lists that count it follow. */
export function useAuctionActions(taskId: string) {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const remember = useRememberTask();
  const onSuccess = (bids: Comparison) => {
    void client.cancelQueries({ queryKey: keys.bids(taskId) });
    client.setQueryData(keys.bids(taskId), bids);
    for (const queryKey of [
      keys.task(taskId),
      keys.board(bids.house.id),
      keys.lists,
      keys.routines,
    ])
      void client.invalidateQueries({ queryKey });
  };
  // Work changed hands, so the open tasks beside each name moved too.
  const handedOut = (bids: Comparison) => {
    onSuccess(bids);
    void client.invalidateQueries({ queryKey: keys.forms });
  };
  // Waits for the bids as well, so the buttons stay busy until the page shows the result.
  const settle = async (task: TaskDetail) => {
    remember(task);
    await client.invalidateQueries({ queryKey: keys.bids(taskId) });
  };
  return {
    publish: useMutation({
      mutationFn: (body: AuctionTermsBody) => api.publishTask(taskId, body),
      onSuccess: remember,
    }),
    open: useMutation({ mutationFn: () => api.openBids(taskId), onSuccess }),
    openReturned: useMutation({ mutationFn: () => api.openReturned(taskId), onSuccess: remember }),
    close: useMutation({ mutationFn: () => api.closeAuction(taskId), onSuccess }),
    extend: useMutation({
      mutationFn: (closesAt: string) => api.extendAuction(taskId, closesAt),
      onSuccess,
    }),
    cancel: useMutation({
      mutationFn: (reason: string) => api.cancelAuction(taskId, reason),
      onSuccess: settle,
    }),
    award: useMutation({
      mutationFn: (body: AwardBody) => api.awardBid(taskId, body),
      onSuccess: settle,
    }),
    awardUnits: useMutation({
      mutationFn: (body: AwardUnitsBody) => api.awardUnits(taskId, body),
      onSuccess: handedOut,
    }),
    awardParts: useMutation({
      mutationFn: (body: AwardPartsBody) => api.awardParts(taskId, body),
      onSuccess: handedOut,
    }),
    relist: useMutation({
      mutationFn: (body: RelistBody) => api.relistRest(taskId, body),
      onSuccess: handedOut,
    }),
    assignRest: useMutation({
      mutationFn: (body: AssignRestBody) => api.assignRest(taskId, body),
      onSuccess: handedOut,
    }),
    drop: useMutation({
      mutationFn: (body: DropRestBody) => api.dropRest(taskId, body),
      onSuccess: handedOut,
    }),
  };
}
/** Reads everything about a task again, for example when its clock reaches zero. */
export function useRefreshAuction() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  return (taskId: string) => {
    for (const queryKey of [keys.bids(taskId), keys.task(taskId), keys.boards, keys.lists])
      void client.invalidateQueries({ queryKey });
  };
}
/** After a refusal: the bids as they are now, so the screen can say what changed. Null when they cannot be read. */
export function useReread(taskId: string) {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const refresh = useRefreshAuction();
  return async (): Promise<Comparison | null> => {
    try {
      const now = await client.fetchQuery({
        queryKey: keys.bids(taskId),
        queryFn: ({ signal }) => api.readBids(taskId, signal),
        staleTime: 0,
      });
      refresh(taskId);
      return now;
    } catch {
      return null;
    }
  };
}
export const saveBidFile = api.saveBidFile;
export const saveDeliveryFile = api.saveDeliveryFile;

/** Makes a call whose refusals are said in the person's language, for the screens every host shares. */
export function spokenIn(lang: "en" | "ar") {
  return <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        return await run(...args);
      } catch (error) {
        if (!(error instanceof HouseError)) throw error;
        throw new HouseError(error.code, explain(error)[lang], error.details);
      }
    };
}
/** The calls the shared task screen makes. */
export function useSharedCalls(lang: "en" | "ar"): SharedTaskCalls {
  return useMemo(() => {
    const spoken = spokenIn(lang);
    const calls = api.sharedCalls;
    return {
      task: spoken(calls.task),
      addItem: spoken(calls.addItem),
      changeItem: spoken(calls.changeItem),
      removeItem: spoken(calls.removeItem),
      comment: spoken(calls.comment),
      editComment: spoken(calls.editComment),
      revisions: spoken(calls.revisions),
      extension: spoken(calls.extension),
      attach: spoken(calls.attach),
      openFile: spoken(calls.openFile),
      block: spoken(calls.block),
      unblock: spoken(calls.unblock),
    };
  }, [lang]);
}

export function useTaskSuggestion(houseId: string) {
  return useMutation({
    mutationFn: ({ text, requestId }: { text: string; requestId: string }) =>
      api.suggestTask(houseId, text, requestId),
    retry: false,
    gcTime: 0,
    networkMode: "always",
  });
}

export function useTaskHistory(filters: import("../model/plan").HistoryFilter, enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: [...keys.root, "task-history", filters],
    queryFn: ({ signal }) => api.readTaskHistory(filters, signal),
    enabled,
    staleTime: 15000,
    retry: false,
  });
}
export function useTaskBalance(employeeId: string, enabled: boolean) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: [...keys.root, "task-balance", employeeId],
    queryFn: ({ signal }) => api.readTaskBalance(employeeId, signal),
    enabled,
    staleTime: 60000,
    retry: false,
  });
}

export function useBrief(offset: number) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: [...keys.root, "brief", offset],
    queryFn: ({ signal }) => api.readBrief(offset, signal),
    refetchInterval: LIVE_EVERY,
    staleTime: 30000,
    retry: false,
  });
}
export function useBatchSuggestion(houseId: string) {
  return useMutation({
    mutationFn: (text: string) => api.suggestBatch(houseId, text, crypto.randomUUID()),
    retry: false,
    gcTime: 0,
    networkMode: "always",
  });
}
export function usePublishBatch(houseId: string) {
  const cache = useQueryClient();
  const keys = useHouseKeys();
  return useMutation({
    mutationFn: (tasks: CreateTaskBody[]) => api.publishBatch(houseId, tasks),
    retry: false,
    gcTime: 0,
    networkMode: "always",
    onSuccess: () => {
      for (const queryKey of [
        keys.board(houseId),
        keys.lists,
        keys.forms,
        [...keys.root, "brief"],
        [...keys.root, "workday"],
        [...keys.root, "task-history"],
      ])
        void cache.invalidateQueries({ queryKey });
    },
  });
}

export function useWorkday(
  id: string,
  view: import("../model/workday").View,
  offset: number,
  enabled: boolean,
) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: [...keys.root, "workday", id, view, offset],
    queryFn: ({ signal }) => api.readWorkday(id, view, offset, signal),
    enabled,
    staleTime: 15000,
    refetchInterval: enabled ? 60000 : false,
    refetchIntervalInBackground: false,
  });
}
export function useWorkQuestion(id: string) {
  return useMutation({ mutationFn: (text: string) => api.askWorkday(id, text), retry: false });
}
