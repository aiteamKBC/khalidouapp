import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useHciSession } from "../queries/HciSession";
import { useAnswerKeys, useWorkspaceActions } from "../queries/workspace";
import { asStableLoad } from "../queries/data";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { hasHci } from "../model/contracts";
import type { AnswerKeyItem } from "../model/workspace";
import { HciAsyncView } from "./parts";
import { Notice, QueryRefreshNotice } from "./HostParts";

export function AnswerKeyEditor({ versionId }: { versionId: string }) {
  const [open, setOpen] = useState(false);
  const [dirtyId, setDirtyId] = useState<string | null>(null);
  const { context } = useHciSession();
  if (!hasHci(context.data, "hci.assessor.view")) return null;
  return (
    <section className="hc-surface">
      <div className="hc-section-heading">
        <div>
          <span className="hc-eyebrow">Restricted assessor tools</span>
          <h2>Correct answers</h2>
        </div>
        <button
          className="hci-button"
          onClick={() => {
            if (dirtyId && !window.confirm("Discard the unsaved answer change?")) return;
            setDirtyId(null);
            setOpen(!open);
          }}
        >
          {open ? "Close answer keys" : "Open answer keys"}
        </button>
      </div>
      <p className="hc-quiet">
        Objective exam keys stay encrypted on the server and are never included in employee question
        forms. Surveys have no correct answer.
      </p>
      {open && <KeyBody key={versionId} id={versionId} dirtyId={dirtyId} setDirtyId={setDirtyId} />}
    </section>
  );
}
function KeyBody({
  id,
  dirtyId,
  setDirtyId,
}: {
  id: string;
  dirtyId: string | null;
  setDirtyId: Dispatch<SetStateAction<string | null>>;
}) {
  const [page, setPage] = useState(1);
  const query = useAnswerKeys(id, page);
  const { context } = useHciSession();
  return (
    <>
      <QueryRefreshNotice query={query} subject="restricted answer keys" />
      <HciAsyncView result={asStableLoad(query)} subject="restricted answer keys">
        {(data) => (
          <>
            {data.status !== "draft" && (
              <p>Read only. Clone this version to a draft to change answers.</p>
            )}
            {data.items.map((item) => (
              <KeyForm
                key={`${item.original_id}:${data.revision}`}
                id={id}
                revision={data.revision}
                item={item}
                setDirtyId={setDirtyId}
                editable={
                  data.status === "draft" &&
                  (!dirtyId || dirtyId === item.original_id) &&
                  hasHci(context.data, "hci.assessor.manage", true)
                }
              />
            ))}
            <div className="hc-toolbar">
              <button
                className="hci-button"
                disabled={page === 1 || Boolean(dirtyId)}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <span>
                Page {page} of {Math.max(1, data.total_pages)}
              </span>
              <button
                className="hci-button"
                disabled={page >= data.total_pages || Boolean(dirtyId)}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </>
        )}
      </HciAsyncView>
    </>
  );
}
function KeyForm({
  id,
  revision,
  item,
  editable,
  setDirtyId,
}: {
  id: string;
  revision: number;
  item: AnswerKeyItem;
  editable: boolean;
  setDirtyId: Dispatch<SetStateAction<string | null>>;
}) {
  const [answer, setAnswer] = useState(item.answer ?? "");
  const [rationale, setRationale] = useState(item.rationale);
  const actions = useWorkspaceActions();
  const operation = useOperation();
  const dirty = answer !== (item.answer ?? "") || rationale !== item.rationale;
  useUnsavedChanges(dirty);
  useEffect(
    () => () => setDirtyId((current) => (current === item.original_id ? null : current)),
    [item.original_id, setDirtyId],
  );
  function changed(nextAnswer: string, nextRationale: string) {
    setAnswer(nextAnswer);
    setRationale(nextRationale);
    setDirtyId(
      nextAnswer !== (item.answer ?? "") || nextRationale !== item.rationale
        ? item.original_id
        : null,
    );
  }
  return (
    <div className="hci-panel">
      <strong>{item.original_id}</strong>
      <p>{item.prompt}</p>
      {!["single_choice", "numeric_entry"].includes(item.kind) ? (
        <p className="hc-quiet">
          {item.kind === "scale"
            ? "Rating survey — no correct answer."
            : "Assessed using the original human rubric."}
        </p>
      ) : (
        <form
          className="hci-form"
          onSubmit={(e) => {
            e.preventDefault();
            void operation.run(() =>
              actions.saveKey(id, {
                expected_revision: revision,
                item_id: item.original_id,
                answer,
                rationale,
              }),
            );
          }}
        >
          <label>
            Correct answer{" "}
            {item.kind === "single_choice" ? (
              <select
                aria-label="Correct answer"
                value={answer}
                disabled={!editable || operation.busy}
                onChange={(e) => changed(e.target.value, rationale)}
              >
                <option value="">Select an original choice</option>
                {item.choices.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.id}: {c.text}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Correct answer"
                value={answer}
                maxLength={120}
                disabled={!editable || operation.busy}
                onChange={(e) => changed(e.target.value, rationale)}
              />
            )}
          </label>
          <label>
            Assessor rationale
            <textarea
              value={rationale}
              maxLength={6000}
              disabled={!editable || operation.busy}
              onChange={(e) => changed(answer, e.target.value)}
            />
          </label>
          {editable && (
            <button
              className="hci-button hc-primary"
              disabled={!dirty || !answer || operation.busy}
            >
              Save answer
            </button>
          )}
          <Notice state={operation.state} />
        </form>
      )}
    </div>
  );
}
