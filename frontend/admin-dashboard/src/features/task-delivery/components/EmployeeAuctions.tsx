import { useState } from "react";
import { useEmployeeAuctions, useEmployeeDelivery } from "../queries";

function AuctionOffer({ token, taskId }: { token: string; taskId: string }) {
  const state = useEmployeeDelivery(token, taskId, true, true);
  const [points, setPoints] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const policy = state.policy.data;
  if (state.policy.isPending) return <p role="status">Loading auction details…</p>;
  if (state.policy.isError || !policy)
    return (
      <p role="alert">
        This auction is unavailable.{" "}
        <button onClick={() => void state.policy.refetch()}>Retry</button>
      </p>
    );
  const open =
    policy.auction_state === "open" &&
    Boolean(policy.closes_at && Date.parse(policy.closes_at) > Date.now());
  const run = async (operation: () => Promise<unknown>) => {
    setError("");
    try {
      await operation();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update your offer.");
    }
  };
  return (
    <div className="space-y-3 border-t border-ew-line pt-3">
      <p className="whitespace-pre-wrap">{policy.description}</p>
      <p className="whitespace-pre-wrap">Acceptance: {policy.acceptance_criteria}</p>
      {policy.creativity_mode !== "none" && (
        <p>
          Creativity ({policy.creativity_mode}): {policy.creativity_criteria}
        </p>
      )}
      <p>
        Ceiling: {policy.points} points · lowest: {policy.lowest_bid ?? "No offers yet"}
      </p>
      <p>
        Delivery deadline: <strong>{policy.deadline ?? "Not specified"}</strong> · auction closes:{" "}
        {policy.closes_at ? new Date(policy.closes_at).toLocaleString() : "—"}
      </p>
      <p>
        Your offer: {policy.own_bid?.active ? `${policy.own_bid.points} points` : "No active offer"}
        {policy.own_bid?.note && ` · ${policy.own_bid.note}`}
      </p>
      {open ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => state.bid(Number(points), note));
          }}
        >
          <label className="block">
            Your points offer
            <input
              required
              type="number"
              step={1}
              min={1}
              max={policy.points}
              value={points}
              onChange={(event) => setPoints(event.target.value)}
              className="mt-1 w-full rounded border border-ew-line bg-ew-bg p-2"
            />
          </label>
          <label className="block">
            Note to the manager (optional)
            <textarea
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className="mt-1 w-full rounded border border-ew-line bg-ew-bg p-2"
              placeholder="Your approach, availability or anything the manager should consider."
            />
          </label>
          <button
            className="rounded-lg bg-ew-solid px-4 py-2 text-white disabled:opacity-50"
            disabled={state.action.isPending}
          >
            Save offer
          </button>
          {policy.own_bid?.active && (
            <button
              type="button"
              className="ml-3 rounded-lg border border-ew-line px-4 py-2"
              disabled={state.action.isPending}
              onClick={() => void run(state.withdraw)}
            >
              Withdraw offer
            </button>
          )}
        </form>
      ) : (
        <p>Offers are closed. The manager will approve the assignment.</p>
      )}
      {error && (
        <p role="alert" className="text-ew-rose">
          {error}
        </p>
      )}
    </div>
  );
}

export default function EmployeeAuctions({
  token,
  initialTaskId,
  onRequestTask,
}: {
  token: string;
  initialTaskId?: string;
  onRequestTask: () => void;
}) {
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(initialTaskId ?? null);
  const { status, query } = useEmployeeAuctions(token, page);
  if (!status.data?.enabled) return null;
  return (
    <section className="k-card my-4 space-y-3 p-4 text-sm" aria-label="Available team auctions">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">Auctions available to me</h2>
        <button
          onClick={onRequestTask}
          className="rounded-lg border border-ew-line px-3 py-2 font-medium"
        >
          Request a task
        </button>
      </div>
      <p className="text-ew-muted">
        Only auctions from your team that you are invited to. Other employees' names stay private.
      </p>
      {query.isPending ? (
        <p role="status">Loading auctions…</p>
      ) : query.isError ? (
        <p role="alert">
          Auctions unavailable. <button onClick={() => void query.refetch()}>Retry</button>
        </p>
      ) : (
        <>
          {!query.data?.items.length && <p>No auctions are available to you.</p>}
          <div className="divide-y divide-ew-line">
            {query.data?.items.map((auction) => (
              <article key={auction.task_id} className="py-3">
                <button
                  className="flex w-full items-start justify-between gap-4 text-left"
                  aria-expanded={expanded === auction.task_id}
                  onClick={() => setExpanded(expanded === auction.task_id ? null : auction.task_id)}
                >
                  <span>
                    <strong className="block">{auction.name}</strong>
                    <span className="text-ew-muted">
                      {auction.closed ? "Closed · awaiting assignment" : "Open for offers"} · closes{" "}
                      {auction.closes_at ? new Date(auction.closes_at).toLocaleString() : "—"} ·
                      delivery due {auction.deadline ?? "Not specified"}
                    </span>
                  </span>
                  <span className="shrink-0">
                    Lowest: {auction.lowest_bid ?? "—"} / {auction.points} pts
                  </span>
                </button>
                {expanded === auction.task_id && (
                  <AuctionOffer key={auction.task_id} token={token} taskId={auction.task_id} />
                )}
              </article>
            ))}
          </div>
          {expanded && !query.data?.items.some((row) => row.task_id === expanded) && (
            <AuctionOffer key={expanded} token={token} taskId={expanded} />
          )}
          <div className="flex gap-4">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span>Page {page}</span>
            <button
              disabled={page * 10 >= (query.data?.total ?? 0)}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        </>
      )}
    </section>
  );
}
