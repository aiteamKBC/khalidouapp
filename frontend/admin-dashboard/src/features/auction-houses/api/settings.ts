import { withQuery } from "@/api/client";
import type { Catalogue, Level, SettingChange, SettingsAt } from "../model/types";
import type { SettingsBody } from "../model/requests";
import { get, send } from "./http";

export const readCatalogue = (signal?: AbortSignal) =>
  get<Catalogue>("/settings/catalogue", signal);
export const readSettings = (level: Level, ownerId: string | null, signal?: AbortSignal) =>
  get<SettingsAt>(withQuery("/settings", { level, owner_id: ownerId }), signal);
export const saveSettings = (body: SettingsBody) => send<SettingsAt>("PUT", "/settings", body);
export const readHistory = (
  level: Level,
  ownerId: string | null,
  limit: number,
  signal?: AbortSignal,
) =>
  get<SettingChange[]>(withQuery("/settings/history", { level, owner_id: ownerId, limit }), signal);
