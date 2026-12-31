import { useQuery } from "@tanstack/react-query";
import { houseWorkStatus } from "@/features/auction-houses/api/portalClient";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";

/** Whether to offer the auction-house tab. Any failure, or an older server without the route, means no. */
export function useHouseWorkStatus(token: string) {
  const status = useQuery({
    queryKey: ["employee-portal", jwtSubjectScopeKey(token), "house-work-status"],
    queryFn: ({ signal }) => houseWorkStatus(token, signal),
    staleTime: 60_000,
    retry: false,
  });
  // A failed refresh keeps the last answer, so the tab does not vanish while someone is using it.
  const manages = status.data?.enabled ? (status.data.manages ?? null) : null;
  // What waits for this person as a manager, for those who manage with this sign-in.
  const managing = manages
    ? manages.unread_count + manages.review_count + (manages.request_count ?? 0)
    : 0;
  return {
    /** Null for everyone who does not open the manager screens from here. */
    manages: manages && { waiting: managing },
    enabled: status.data?.enabled === true,
    /** The answer is in, or it failed. */
    settled: !status.isPending,
    // Held work, open auctions, shares to answer and work to accept. An older server leaves some out.
    count: status.data?.enabled
      ? status.data.work_count +
        (status.data.auction_count ?? 0) +
        (status.data.offer_count ?? 0) +
        (status.data.review_count ?? 0) +
        (status.data.request_count ?? 0) +
        managing
      : 0,
  };
}
