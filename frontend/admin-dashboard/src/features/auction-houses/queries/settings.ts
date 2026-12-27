import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/settings";
import type { SettingsBody } from "../model/requests";
import type { Level } from "../model/types";
import { useHouseKeys } from "./keys";

/** The list of rules. It changes only with a release. */
export function useCatalogue(enabled = true) {
  const keys = useHouseKeys();
  return useQuery({ queryKey: keys.catalogue, queryFn: ({ signal }) => api.readCatalogue(signal), enabled, staleTime: 60 * 60_000 });
}
/** `ownerId` is the house or the task, and null for the company. Nothing is asked until it is known. */
export function useSettingsAt(level: Level, ownerId: string | null, enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.settingsAt(level, ownerId),
    queryFn: ({ signal }) => api.readSettings(level, ownerId, signal),
    enabled: enabled && (level === "company") === (ownerId === null),
    staleTime: 15_000,
  });
}
export function useSettingsHistory(level: Level, ownerId: string | null, limit = 30, enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.historyAt(level, ownerId, limit),
    queryFn: ({ signal }) => api.readHistory(level, ownerId, limit, signal),
    enabled: enabled && (level === "company") === (ownerId === null),
    staleTime: 15_000,
  });
}
export function useSaveSettings() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  return useMutation({
    mutationFn: (body: SettingsBody) => api.saveSettings(body),
    onSuccess: (saved, body) => {
      client.setQueryData(keys.settingsAt(body.level, body.owner_id), saved);
      // A rule reaches the levels under it, the boards (columns) and the forms.
      for (const queryKey of [keys.settings, keys.history, keys.boards, keys.forms, keys.tasks])
        void client.invalidateQueries({ queryKey });
    },
  });
}
