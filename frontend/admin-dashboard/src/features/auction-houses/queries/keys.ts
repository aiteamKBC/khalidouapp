import { currentAuthGeneration } from "@/api/client";
import { useAuth } from "@/lib/auth";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { usePortalManager } from "../api/portal-manager";
import type { Level } from "../model/types";

/** Every key starts with who is signed in, so one account never sees another's houses. */
export function useHouseKeys() {
  const { user } = useAuth();
  const portal = usePortalManager();
  const root = [
    "auction-houses",
    portal ? `portal:${jwtSubjectScopeKey(portal)}` : (user?.id ?? "nobody"),
    currentAuthGeneration(),
  ] as const;
  return {
    root,
    status: [...root, "status"] as const,
    lists: [...root, "list"] as const,
    list: (status: "active" | "archived") => [...root, "list", status] as const,
    boards: [...root, "board"] as const,
    board: (houseId: string) => [...root, "board", houseId] as const,
    forms: [...root, "form"] as const,
    form: (houseId: string, taskId?: string) =>
      [...root, "form", houseId, taskId ?? "new"] as const,
    tasks: [...root, "task"] as const,
    task: (taskId: string) => [...root, "task", taskId] as const,
    bids: (taskId: string) => [...root, "bids", taskId] as const,
    routines: [...root, "routines"] as const,
    routinesOf: (houseId: string) => [...root, "routines", "house", houseId] as const,
    routine: (routineId: string) => [...root, "routines", "one", routineId] as const,
    routineNext: (routineId: string) => [...root, "routines", "next", routineId] as const,
    /** The strikes page and the people of each house who can be given one. */
    strikes: [...root, "strikes"] as const,
    strikeBoard: [...root, "strikes", "board"] as const,
    strikePeople: (houseId: string) => [...root, "strikes", "people", houseId] as const,
    requests: [...root, "requests"] as const,
    requestList: (tab: string, houseId: string | null) =>
      [...root, "requests", "list", tab, houseId] as const,
    request: (taskId: string) => [...root, "requests", "one", taskId] as const,
    leaderboard: [...root, "leaderboard"] as const,
    statistics: [...root, "statistics"] as const,
    personStatistics: [...root, "person-statistics"] as const,
    allBids: [...root, "bids"] as const,
    directory: [...root, "directory"] as const,
    accounts: [...root, "accounts"] as const,
    catalogue: [...root, "catalogue"] as const,
    settings: [...root, "settings"] as const,
    settingsAt: (level: Level, ownerId: string | null) =>
      [...root, "settings", level, ownerId] as const,
    history: [...root, "history"] as const,
    historyAt: (level: Level, ownerId: string | null, limit: number) =>
      [...root, "history", level, ownerId, limit] as const,
  };
}
