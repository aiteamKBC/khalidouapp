import { useState } from "react";
import { emptyDelivery } from "../model/types";
import { useManagerDelivery } from "../queries";
import DeliveryFields, { type MemberChoice } from "./DeliveryFields";

export default function ManagerDeliveryPanel({
  taskId,
  identity,
  stage,
  ownerId,
  members,
  canConfigure,
  canTest,
  canApprove,
}: {
  taskId: string;
  identity: string;
  stage: string;
  ownerId?: string;
  members: MemberChoice[];
  canConfigure: boolean;
  canTest: boolean;
  canApprove: boolean;
}) {
  const [page, setPage] = useState(1);
  const state = useManagerDelivery(taskId, identity, true, page, canConfigure);
  const [config, setConfig] = useState(emptyDelivery);
  const [awardConfig, setAwardConfig] = useState(emptyDelivery);
  const [selectedBid, setSelectedBid] = useState("");
  const [note, setNote] = useState("");
  const [creative, setCreative] = useState(false);
  const [bonus, setBonus] = useState(0);
  const [fallbackOwner, setFallbackOwner] = useState("");
  const [fallbackPoints, setFallbackPoints] = useState(10);
  const [fallbackConfig, setFallbackConfig] = useState(emptyDelivery);
  const [correctionEmployee, setCorrectionEmployee] = useState(ownerId ?? "");
  const [correctionAmount, setCorrectionAmount] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionKey, setCorrectionKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const run = async (operation: () => Promise<unknown>) => {
    setError("");
    try {
      await operation();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The change failed. Try again.");
    }
  };
  const policy = state.policy.data;
  const correctionTarget = policy?.allocations.some((row) => row.employee_id === correctionEmployee)
    ? correctionEmployee
    : (policy?.allocations[0]?.employee_id ?? "");
  const winner = state.bids.data?.items.find((bid) => bid.id === selectedBid);
  const button =
    "rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50";
  const busy = state.action.isPending;
  if (state.policy.isPending) return <p role="status">Loading task agreement…</p>;
  if (state.policy.isError)
    return (
      <div role="alert">
        Could not load the task agreement.{" "}
        <button onClick={() => void state.policy.refetch()}>Retry</button>
      </div>
    );
  return (
    <section
      className="my-4 space-y-3 rounded-xl border border-border bg-background p-4 text-sm"
      aria-label="Task points and delivery"
    >
      <h3 className="font-semibold">Achievement points and delivery</h3>
      {!policy ? (
        <>
          <p className="text-muted-foreground">
            Points have not been set. Existing work can continue; configure its agreement before
            submission.
          </p>
          {canConfigure &&
            !["completed", "ready_for_review", "testing", "cancelled", "rejected"].includes(
              stage,
            ) && (
              <>
                <DeliveryFields
                  value={config}
                  onChange={setConfig}
                  ownerId={ownerId}
                  members={members}
                  directOnly
                />
                <button
                  className={button}
                  disabled={busy || !ownerId}
                  onClick={() =>
                    void run(() =>
                      stage === "new_requests"
                        ? state.approveRequest(config)
                        : state.configure(config),
                    )
                  }
                >
                  {stage === "new_requests"
                    ? "Approve request with these points"
                    : "Set task points"}
                </button>
                {!ownerId && <p>Choose the responsible employee in task details first.</p>}
              </>
            )}
          {stage === "ready_for_review" && canApprove && (
            <>
              <p>Return this legacy delivery to configure points before its next submission.</p>
              <textarea
                aria-label="Return reason"
                className="w-full rounded border border-border bg-background p-2"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <button
                className={button}
                disabled={busy || note.trim().length < 3}
                onClick={() => void run(() => state.returnForChanges(note))}
              >
                Return to configure points
              </button>
            </>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <p>
              Agreed points: <strong>{policy.agreed_points ?? "Awaiting auction"}</strong>
            </p>
            <p>Ceiling: {policy.points}</p>
            <p>Complexity: {policy.complexity}</p>
          </div>
          <p className="whitespace-pre-wrap">{policy.acceptance_criteria}</p>
          {policy.creativity_mode !== "none" && (
            <p className="whitespace-pre-wrap">
              Creativity ({policy.creativity_mode}): {policy.creativity_criteria}
            </p>
          )}
          {policy.allocations.length > 0 && (
            <ul className="space-y-1">
              {policy.allocations.map((row) => (
                <li key={row.employee_id}>
                  {members.find((member) => member.id === row.employee_id)?.name ?? "Participant"}:{" "}
                  {row.percent}%
                </li>
              ))}
            </ul>
          )}
          {policy.mode !== "direct" && policy.auction_state !== "awarded" && (
            <div className="space-y-3 border-t border-border pt-3">
              <p>
                Auction {policy.auction_state} · closes{" "}
                {policy.closes_at ? new Date(policy.closes_at).toLocaleString() : "—"} · lowest{" "}
                {policy.lowest_bid ?? "No offers"}
              </p>
              {canConfigure && (
                <>
                  {state.bids.isPending ? (
                    <p role="status">Loading offers…</p>
                  ) : state.bids.isError ? (
                    <p role="alert">
                      Offers unavailable.{" "}
                      <button onClick={() => void state.bids.refetch()}>Retry</button>
                    </p>
                  ) : (
                    <div className="divide-y divide-border">
                      {state.bids.data?.items.map((bid) => (
                        <label key={bid.id} className="flex gap-3 py-3">
                          <input
                            type="radio"
                            name={`bid-${taskId}`}
                            disabled={!bid.active}
                            checked={selectedBid === bid.id}
                            onChange={() => {
                              setSelectedBid(bid.id);
                              setAwardConfig(emptyDelivery());
                            }}
                          />
                          <span>
                            <strong>{bid.points} points</strong> ·{" "}
                            {bid.employee_name ?? "Team member"}
                            {!bid.active && " (withdrawn)"}
                            <span className="block whitespace-pre-wrap text-muted-foreground">
                              {bid.note}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-3">
                    <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                      Previous
                    </button>
                    <span>Page {page}</span>
                    <button
                      disabled={page * 25 >= (state.bids.data?.total ?? 0)}
                      onClick={() => setPage(page + 1)}
                    >
                      Next
                    </button>
                  </div>
                  {winner && (
                    <DeliveryFields
                      value={awardConfig}
                      onChange={setAwardConfig}
                      ownerId={winner.employee_id}
                      members={members}
                      sharesOnly
                    />
                  )}
                  <label className="block">
                    Selection reason
                    <textarea
                      className="mt-1 w-full rounded border border-border bg-background p-2"
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="Required when choosing a different offer from the lowest/earliest."
                    />
                  </label>
                  <button
                    className={button}
                    disabled={busy || !winner || policy.auction_state !== "closed"}
                    onClick={() =>
                      void run(() => state.select(selectedBid, note, awardConfig.allocations))
                    }
                  >
                    Assign selected offer
                  </button>
                  <button
                    className="ml-2 rounded border border-border px-3 py-2"
                    disabled={busy || policy.auction_state !== "closed"}
                    onClick={() => void run(state.reopen)}
                  >
                    Reopen for 24 hours
                  </button>
                  {policy.auction_state === "closed" && (
                    <details className="space-y-3 rounded border border-border p-3">
                      <summary>Assign directly instead</summary>
                      <label className="block">
                        Responsible employee
                        <select
                          className="mt-1 w-full rounded border border-border bg-background p-2"
                          value={fallbackOwner}
                          aria-label="Responsible employee"
                          onChange={(event) => {
                            setFallbackOwner(event.target.value);
                            setFallbackConfig(emptyDelivery());
                          }}
                        >
                          <option value="">Choose a team member</option>
                          {members.map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        Agreed points
                        <input
                          className="ml-3 w-28 rounded border border-border bg-background p-2"
                          type="number"
                          min={1}
                          max={policy.points}
                          step={1}
                          value={fallbackPoints}
                          onChange={(event) => setFallbackPoints(Number(event.target.value))}
                        />
                      </label>
                      {fallbackOwner && (
                        <DeliveryFields
                          value={fallbackConfig}
                          onChange={setFallbackConfig}
                          ownerId={fallbackOwner}
                          members={members}
                          sharesOnly
                        />
                      )}
                      <p>
                        Record the reason in Selection reason above. This does not automatically
                        select an existing offer.
                      </p>
                      <button
                        className={button}
                        disabled={busy || !fallbackOwner || note.trim().length < 3}
                        onClick={() =>
                          void run(() =>
                            state.direct(
                              fallbackOwner,
                              fallbackPoints,
                              note,
                              fallbackConfig.allocations,
                            ),
                          )
                        }
                      >
                        Confirm direct assignment
                      </button>
                    </details>
                  )}
                </>
              )}
            </div>
          )}
          {policy.submitted_evidence && (
            <div className="rounded-lg bg-muted p-3">
              <p className="font-medium">Delivery evidence</p>
              <p className="whitespace-pre-wrap">{policy.submitted_evidence}</p>
            </div>
          )}
          {policy.test_note && <p className="whitespace-pre-wrap">Testing: {policy.test_note}</p>}
          {policy.tested && policy.creativity_mode !== "none" && (
            <p>Creativity check: {policy.creativity_passed ? "Demonstrated" : "Not demonstrated"}</p>
          )}
          {(stage === "testing" || stage === "ready_for_review") && (
            <label className="block">
              Review note
              <textarea
                aria-label="Review note"
                className="mt-1 w-full rounded border border-border bg-background p-2"
                maxLength={4000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Record the checks, explanation and any required changes."
              />
            </label>
          )}
          {stage === "testing" && canTest && (
            <>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={creative}
                  onChange={(event) => setCreative(event.target.checked)}
                />
                Published creative improvement was demonstrated
              </label>
              <div className="flex gap-2">
                <button
                  className={button}
                  disabled={busy || note.trim().length < 3}
                  onClick={() => void run(() => state.quality(true, creative, note))}
                >
                  Pass testing
                </button>
                <button
                  className="rounded border border-border px-3 py-2"
                  disabled={busy || note.trim().length < 3}
                  onClick={() => void run(() => state.quality(false, creative, note))}
                >
                  Return for corrections
                </button>
              </div>
            </>
          )}
          {stage === "ready_for_review" && canApprove && (
            <>
              <label className="block">
                Bonus (0–20%)
                <input
                  className="ml-3 w-24 rounded border border-border bg-background p-2"
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={bonus}
                  onChange={(event) => setBonus(Number(event.target.value))}
                />
              </label>
              <p>
                Total after bonus:{" "}
                {((policy.agreed_points ?? 0) * (1 + bonus / 100)).toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })}{" "}
                shared points.
              </p>
              <div className="flex gap-2">
                <button
                  className={button}
                  disabled={busy || (bonus > 0 && !note.trim())}
                  onClick={() => void run(() => state.approve(bonus, note))}
                >
                  Approve and post points
                </button>
                <button
                  className="rounded border border-border px-3 py-2"
                  disabled={busy || note.trim().length < 3}
                  onClick={() => void run(() => state.returnForChanges(note))}
                >
                  Return for changes
                </button>
              </div>
            </>
          )}
          {policy.posted_at && (
            <p className="font-medium">
              Points posted · bonus {policy.bonus_percent}% · {policy.bonus_note}
            </p>
          )}
          {policy.posted_at && canApprove && (
            <details className="space-y-3 rounded border border-border p-3">
              <summary>Correct a posted award</summary>
              <p>
                Corrections stay in the history. A participant's balance cannot exceed their
                original approved award.
              </p>
              <label className="block">
                Participant
                <select
                  className="mt-1 w-full rounded border border-border bg-background p-2"
                  value={correctionTarget}
                  onChange={(event) => {
                    setCorrectionEmployee(event.target.value);
                    setCorrectionKey(crypto.randomUUID());
                  }}
                >
                  {policy.allocations.map((row) => (
                    <option key={row.employee_id} value={row.employee_id}>
                      {members.find((member) => member.id === row.employee_id)?.name ??
                        "Participant"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                Point correction (negative to deduct)
                <input
                  className="mt-1 w-full rounded border border-border bg-background p-2"
                  type="number"
                  step={0.01}
                  value={correctionAmount}
                  onChange={(event) => {
                    setCorrectionAmount(event.target.value);
                    setCorrectionKey(crypto.randomUUID());
                  }}
                />
              </label>
              <label className="block">
                Correction reason
                <textarea
                  className="mt-1 w-full rounded border border-border bg-background p-2"
                  maxLength={2000}
                  value={correctionReason}
                  onChange={(event) => {
                    setCorrectionReason(event.target.value);
                    setCorrectionKey(crypto.randomUUID());
                  }}
                />
              </label>
              <button
                className={button}
                disabled={
                  busy ||
                  !correctionTarget ||
                  !correctionAmount ||
                  correctionReason.trim().length < 3
                }
                onClick={() =>
                  void run(async () => {
                    await state.adjust(
                      correctionTarget,
                      correctionAmount,
                      correctionReason,
                      correctionKey,
                    );
                    setCorrectionKey(crypto.randomUUID());
                    setCorrectionAmount("");
                    setCorrectionReason("");
                  })
                }
              >
                Record correction
              </button>
            </details>
          )}
        </>
      )}
      {stage === "new_requests" && canApprove && (
        <div className="space-y-2 border-t border-border pt-3">
          <label className="block">
            Rejection reason
            <textarea
              className="mt-1 w-full rounded border border-border bg-background p-2"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <button
            className="rounded border border-border px-3 py-2"
            disabled={busy || note.trim().length < 3}
            onClick={() => void run(() => state.rejectRequest(note))}
          >
            Reject request
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
