import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/requests";
import type { AnswerBody, ManagedRequest, RequestTab } from "../model/types";
import { LIVE_EVERY } from "./houses";
import { useHouseKeys } from "./keys";

/** Requests for work in the houses this person runs. Asked again while the page is open, because people wait. */
export function useRequests(tab: RequestTab, houseId: string | null) {
  const keys = useHouseKeys();
  return useInfiniteQuery({
    queryKey: keys.requestList(tab, houseId),
    queryFn: ({ pageParam, signal }) => api.listRequests(tab, houseId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_EVERY,
  });
}
export function useRequest(taskId: string | null) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.request(taskId ?? ""),
    queryFn: ({ signal }) => api.readRequest(taskId!, signal),
    enabled: taskId !== null,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
}

/** An answer goes on screen at once. The lists, the count beside every link and, once agreed, the board follow. */
export function useRequestActions(taskId: string) {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const onSuccess = (fresh: ManagedRequest) => {
    void client.cancelQueries({ queryKey: keys.request(taskId) });
    client.setQueryData(keys.request(taskId), fresh);
    for (const queryKey of [
      [...keys.requests, "list"],
      keys.status,
      keys.board(fresh.house.id),
      keys.lists,
      keys.forms,
      keys.task(taskId),
    ])
      void client.invalidateQueries({ queryKey });
  };
  // A refusal usually means somebody else answered meanwhile.
  const onError = () => {
    for (const queryKey of [keys.requests, keys.status])
      void client.invalidateQueries({ queryKey });
  };
  return {
    answer: useMutation({
      mutationFn: (body: AnswerBody) => api.answerRequest(taskId, body),
      onSuccess,
      onError,
    }),
    decline: useMutation({
      mutationFn: (body: { version: number; reason: string }) => api.declineRequest(taskId, body),
      onSuccess,
      onError,
    }),
  };
}
export const saveRequestFile = api.saveRequestFile;
