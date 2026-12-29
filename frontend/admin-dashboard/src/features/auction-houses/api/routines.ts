import { withQuery } from "@/api/client";
import type { MakeRoutineBody, RoutineUpdateBody } from "../model/requests";
import type { RoutineDetail, RoutineList, RoutineNext } from "../model/types";
import { get, part, send } from "./http";

export const readRoutines = (houseId: string, cursor: string | null, signal?: AbortSignal) =>
  get<RoutineList>(
    withQuery(`/${part(houseId)}/routines`, { cursor: cursor ?? undefined }),
    signal,
  );
export const readRoutine = (routineId: string, signal?: AbortSignal) =>
  get<RoutineDetail>(`/routines/${part(routineId)}`, signal);
export const readNext = (routineId: string, signal?: AbortSignal) =>
  get<RoutineNext>(`/routines/${part(routineId)}/next`, signal);
export const updateRoutine = (routineId: string, body: RoutineUpdateBody) =>
  send<RoutineDetail>("PATCH", `/routines/${part(routineId)}`, body);
export const makeRoutine = (taskId: string, body: MakeRoutineBody) =>
  send<RoutineDetail>("POST", `/tasks/${part(taskId)}/routine`, body);
