import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/strikes";
import type { CancelStrikeBody, GiveStrikeBody, LiftBanBody } from "../model/requests";
import type { StrikeBoard } from "../model/types";
import { useHouseKeys } from "./keys";

/** Everyone with a strike or a ban, and the company's limit. */
export function useStrikes(enabled = true) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.strikeBoard,
    queryFn: ({ signal }) => api.readStrikes(signal),
    enabled,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
}
/** The people of one house with their strikes. Asked only once a house is chosen. */
export function useStrikePeople(houseId: string | null) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.strikePeople(houseId ?? ""),
    queryFn: ({ signal }) => api.readStrikePeople(houseId!, signal),
    enabled: houseId !== null,
    staleTime: 0,
  });
}

export function useStrikeActions() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  // A ban changes which bids count, who a form marks as banned and what a task offers.
  const onSuccess = (board: StrikeBoard) => {
    void client.cancelQueries({ queryKey: keys.strikeBoard });
    client.setQueryData(keys.strikeBoard, board);
    for (const queryKey of [keys.strikes, keys.tasks, keys.forms, keys.allBids])
      void client.invalidateQueries({ queryKey });
  };
  return {
    give: useMutation({ mutationFn: (body: GiveStrikeBody) => api.giveStrike(body), onSuccess }),
    cancel: useMutation({
      mutationFn: (input: { strikeId: string; body: CancelStrikeBody }) =>
        api.cancelStrike(input.strikeId, input.body),
      onSuccess,
    }),
    lift: useMutation({
      mutationFn: (input: { employeeId: string; body: LiftBanBody }) =>
        api.liftBan(input.employeeId, input.body),
      onSuccess,
    }),
  };
}
/** After a refusal: the numbers as they are now. */
export function useRereadStrikes() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  return () => client.invalidateQueries({ queryKey: keys.strikes });
}
