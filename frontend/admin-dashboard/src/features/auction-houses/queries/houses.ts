import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "../api/houses";
import { columnQuery } from "../model/column-page";
import type { ColumnWanted } from "../model/types";
import type { ArmsBody, HouseCreateBody, HouseUpdateBody } from "../model/requests";
import { useHouseKeys } from "./keys";

/** How often a screen with an open auction asks again. A hidden tab does not. */
export const LIVE_EVERY = 60_000;

/** Asks whether the feature exists for this account. A failure hides it, as if it were off. `live` also asks
 *  again when the window returns, for the screens that show how much work waits for this reader. */
export function useAuctionStatus(enabled = true, live = false) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.status,
    queryFn: ({ signal }) => api.readStatus(signal),
    enabled,
    staleTime: live ? 30_000 : 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: live,
  });
}
export function useHouses(status: "active" | "archived" = "active", enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.list(status),
    queryFn: ({ signal }) => api.listHouses(status, signal),
    enabled,
    staleTime: 30_000,
    // Envelopes and clocks move without anyone here touching them, but only while an auction is open.
    refetchInterval: (query) => (query.state.data?.summary.open_auctions ? LIVE_EVERY : false),
  });
}
export function useBoard(houseId: string) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.board(houseId),
    queryFn: ({ signal }) => api.readBoard(houseId, signal),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.cards.some((card) => card.auction?.state === "open") ? LIVE_EVERY : false,
  });
}
/** One column in full, 50 at a time. It lives under the board's key, so whatever refreshes the board refreshes it. */
export function useColumn(houseId: string, columnId: string, wanted: ColumnWanted) {
  const keys = useHouseKeys();
  return useInfiniteQuery({
    queryKey: [...keys.board(houseId), "column", columnId, columnQuery(wanted)],
    queryFn: ({ pageParam, signal }) =>
      api.readColumn(houseId, columnId, wanted, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next,
    // Typing in the search keeps the last answer on screen until the next one is here.
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.cards.some((card) => card.auction?.state === "open"),
      )
        ? LIVE_EVERY
        : false,
  });
}
export function useDirectory(enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.directory,
    queryFn: ({ signal }) => api.readDirectory(signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useAccounts(enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.accounts,
    queryFn: ({ signal }) => api.readAccounts(signal),
    enabled,
    staleTime: 30_000,
  });
}
/** Saying whose account it is. It decides who may bid where, so every screen here reads again. */
export function useAccountLinks() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  return useMutation({
    mutationFn: ({ accountId, employeeId }: { accountId: string; employeeId: string | null }) =>
      employeeId ? api.linkAccount(accountId, employeeId) : api.unlinkAccount(accountId),
    onSuccess: (list) => {
      client.setQueryData(keys.accounts, list);
      void client.invalidateQueries({
        queryKey: keys.root,
        predicate: (query) => query.queryKey[keys.root.length] !== "accounts",
      });
    },
  });
}

/** Creating or changing a house, and a team's crest. All of them can change every screen here. */
export function useHouseActions() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const onSuccess = () => void client.invalidateQueries({ queryKey: keys.root });
  return {
    create: useMutation({
      mutationFn: (body: HouseCreateBody) => api.createHouse(body),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: (input: { houseId: string; body: HouseUpdateBody }) =>
        api.updateHouse(input.houseId, input.body),
      onSuccess,
    }),
    saveArms: useMutation({
      mutationFn: (input: { teamId: string; arms: ArmsBody }) =>
        api.saveArms(input.teamId, input.arms),
      onSuccess,
    }),
  };
}
