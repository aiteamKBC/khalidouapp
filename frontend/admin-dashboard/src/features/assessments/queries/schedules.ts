// Query and action adapters for questionnaire schedules (spec 024 phase 1).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import * as api from "../api/schedules";
import type {
  ScheduleAddTestsBody,
  ScheduleCreateBody,
  SchedulePreviewBody,
  ScheduleStatus,
  ScheduleUpdateBody,
} from "../model/schedules";
import { adminKey } from "./admin-common";

// Not under "schedule": that key is the anonymous survey and past rollouts.
const root = [...adminKey, "schedules"] as const;

export function useSchedules(enabled = true) {
  return useQuery({
    queryKey: [...root, "list"],
    queryFn: ({ signal }) => api.listSchedules(signal),
    enabled,
    staleTime: 20_000,
  });
}

export function useScheduleCalendar(month: string) {
  return useQuery({
    queryKey: [...root, "calendar", month],
    queryFn: ({ signal }) => api.getScheduleCalendar(month, signal),
    enabled: Boolean(month),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

/** Asked 400 ms after the last change; `body` null = the form is not ready. */
export function useSchedulePreview(body: SchedulePreviewBody | null) {
  const text = body ? JSON.stringify(body) : "";
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), 400);
    return () => window.clearTimeout(timer);
  }, [text]);
  const query = useQuery({
    queryKey: [...root, "preview", settled],
    queryFn: ({ signal }) =>
      api.previewSchedule(JSON.parse(settled) as SchedulePreviewBody, signal),
    enabled: Boolean(settled),
    staleTime: 0,
    retry: false,
  });
  return { ...query, settling: text !== settled };
}

export function useScheduleMutations() {
  const client = useQueryClient();
  // A schedule's tests are rules: the bank phrase, test pages and profiles change too.
  const settle = () =>
    Promise.all(
      ["schedules", "schedule", "rules", "bank", "test", "employee"].map((name) =>
        client.invalidateQueries({ queryKey: [...adminKey, name] }),
      ),
    );
  // A failed change may mean an old copy is on screen (revision conflict).
  const reread = () => client.invalidateQueries({ queryKey: [...root, "list"] });
  return {
    create: useMutation({
      mutationFn: (body: ScheduleCreateBody) => api.createSchedule(body),
      onSuccess: settle,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; body: ScheduleUpdateBody }) =>
        api.updateSchedule(input.id, input.body),
      onSuccess: settle,
      onError: reread,
    }),
    addTests: useMutation({
      mutationFn: (input: { id: string; body: ScheduleAddTestsBody }) =>
        api.addScheduleTests(input.id, input.body),
      onSuccess: settle,
      onError: reread,
    }),
    removeTest: useMutation({
      mutationFn: (input: { id: string; instrumentId: string; revision: number }) =>
        api.removeScheduleTest(input.id, input.instrumentId, input.revision),
      onSuccess: settle,
      onError: reread,
    }),
    status: useMutation({
      mutationFn: (input: { id: string; status: ScheduleStatus; revision: number }) =>
        api.changeScheduleStatus(input.id, input.status, input.revision),
      onSuccess: settle,
      onError: reread,
    }),
  };
}
