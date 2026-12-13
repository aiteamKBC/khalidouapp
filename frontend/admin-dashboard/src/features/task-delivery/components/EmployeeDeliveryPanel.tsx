import { useState } from "react";
import { useEmployeeDelivery } from "../queries";

export default function EmployeeDeliveryPanel({
  token,
  taskId,
}: {
  token: string;
  taskId: string;
}) {
  const state = useEmployeeDelivery(token, taskId);
  const [evidence, setEvidence] = useState("");
  const [error, setError] = useState("");
  if (!state.status.data?.enabled) return null;
  if (state.policy.isPending) return <p role="status">Loading achievement points…</p>;
  if (state.policy.isError)
    return (
      <p role="alert">
        Task agreement unavailable.{" "}
        <button onClick={() => void state.policy.refetch()}>Retry</button>
      </p>
    );
  const policy = state.policy.data;
  if (!policy)
    return (
      <p className="my-3 text-sm text-ew-muted">
        Achievement points have not been set for this task yet.
      </p>
    );
  const share = Number(policy.allocations[0]?.percent ?? 0);
  const total = policy.agreed_points;
  return (
    <section
      className="my-4 space-y-3 rounded-lg border border-ew-line p-4 text-sm"
      aria-label="Achievement points and submission"
    >
      <h3 className="font-semibold">Achievement points</h3>
      <p>
        Task agreement: <strong>{total ?? "Awaiting assignment"}</strong> points · your share:{" "}
        <strong>{share}%</strong>
        {policy.own_points !== null &&
          ` (${policy.own_points.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${policy.posted_at ? "including bonus" : "before bonus"})`}
      </p>
      <p className="whitespace-pre-wrap">Acceptance: {policy.acceptance_criteria}</p>
      {policy.creativity_mode !== "none" && (
        <p className="whitespace-pre-wrap">
          Creative improvement ({policy.creativity_mode}): {policy.creativity_criteria}
        </p>
      )}
      {policy.test_note && (
        <p className="whitespace-pre-wrap">Reviewer feedback: {policy.test_note}</p>
      )}
      {policy.can_submit && (
        <>
          <label className="block">
            Delivery and test evidence
            <textarea
              className="mt-1 w-full rounded-lg border border-ew-line bg-ew-bg p-3"
              rows={4}
              minLength={3}
              maxLength={6000}
              value={evidence}
              onChange={(event) => setEvidence(event.target.value)}
              placeholder={
                policy.creativity_mode === "none"
                  ? "Describe what you delivered, where to find it and the checks you ran."
                  : "Describe your alternatives, why you chose this approach, the useful improvement and how you tested it."
              }
            />
          </label>
          <button
            className="rounded-lg bg-ew-solid px-4 py-2 font-medium text-white disabled:opacity-50"
            disabled={state.action.isPending || evidence.trim().length < 3}
            onClick={async () => {
              setError("");
              try {
                await state.submit(evidence);
                setEvidence("");
              } catch (reason) {
                setError(
                  reason instanceof Error ? reason.message : "Submission failed. Try again.",
                );
              }
            }}
          >
            Send for testing
          </button>
        </>
      )}
      {!policy.can_submit && ["assigned", "in_progress"].includes(policy.stage) && (
        <p>
          The responsible employee submits shared work for testing. You can add your evidence in
          comments or attachments.
        </p>
      )}
      {policy.stage === "testing" && <p role="status">Submitted. Waiting for testing.</p>}
      {policy.stage === "ready_for_review" && (
        <p role="status">Testing passed. Waiting for manager approval.</p>
      )}
      {policy.posted_at && (
        <p>
          Points approved · bonus {policy.bonus_percent}% · {policy.bonus_note}
        </p>
      )}
      {error && (
        <p role="alert" className="text-ew-rose">
          {error}
        </p>
      )}
    </section>
  );
}
