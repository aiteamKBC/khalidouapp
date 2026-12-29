import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/routines";
import type { MakeRoutineBody, RoutineUpdateBody } from "../model/requests";
import type { RoutineDetail } from "../model/types";
import { useHouseKeys } from "./keys";

/** The routine tasks of one house, twenty at a time. */
export function useRoutines(houseId: string) {
  const keys = useHouseKeys();
  return useInfiniteQuery({
    queryKey: keys.routinesOf(houseId),
    queryFn: ({ pageParam, signal }) => api.readRoutines(houseId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    staleTime: 10_000,
  });
}
export function useRoutine(routineId: string) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.routine(routineId),
    queryFn: ({ signal }) => api.readRoutine(routineId, signal),
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
}
/** What the next version starts from. Read again when the window returns, because the last version may be
 *  finished by then, or somebody else may have published this one. */
export function useRoutineNext(routineId: string) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.routineNext(routineId),
    queryFn: ({ signal }) => api.readNext(routineId, signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

/** Puts a routine the server just returned on screen; whatever else names it is read again. */
function useRememberRoutine() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  return (routine: RoutineDetail) => {
    void client.cancelQueries({ queryKey: keys.routine(routine.id) });
    client.setQueryData(keys.routine(routine.id), routine);
    for (const queryKey of [
      keys.routinesOf(routine.house.id),
      keys.routineNext(routine.id),
      keys.board(routine.house.id),
      keys.tasks,
    ])
      void client.invalidateQueries({ queryKey });
  };
}
export function useUpdateRoutine(routineId: string) {
  const onSuccess = useRememberRoutine();
  return useMutation({
    mutationFn: (body: RoutineUpdateBody) => api.updateRoutine(routineId, body),
    onSuccess,
  });
}
export function useMakeRoutine(taskId: string) {
  const onSuccess = useRememberRoutine();
  return useMutation({
    mutationFn: (body: MakeRoutineBody) => api.makeRoutine(taskId, body),
    onSuccess,
  });
}
