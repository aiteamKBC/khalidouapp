import { useState } from "react";
import { Field, Notice, Panel } from "./HostParts";
import { HciAsyncView } from "./parts";
import { asLoad } from "../queries/data";
import {
  useActions,
  useDeliveryActions,
  useHistory,
  useResult,
  useHumanResponses,
} from "../queries/delivery";
import { useHciSession } from "../queries/HciSession";
import { useOperation } from "../queries/forms";
import { hasHci } from "../model/contracts";
import type { DimensionResult, DevelopmentAction } from "../model/delivery";
import { AssessorFile } from "./ResponseMedia";
import { assessmentScore } from "../model/presentation";

export function DimensionResults({ result }: { result: DimensionResult }) {
  return (
    <div>
      <p>
        Development use only. These results are not a clinical diagnosis, rank or combined employee
        score.
      </p>
      {Object.entries(result.dimensions).map(([name, dimension]) => (
        <div className="hci-panel" key={name}>
          <strong>{name}</strong>
          <p>
            {dimension.score === null
              ? "No score available"
              : `${assessmentScore(dimension.score)} / ${dimension.scale_max ?? 10}`}{" "}
            · {dimension.state.replaceAll("_", " ")}
          </p>
          <p>
            {dimension.valid_count} of {dimension.item_count} items included ·{" "}
            {dimension.required_count} required
          </p>
        </div>
      ))}
    </div>
  );
}
export function EmployeeDevelopment({
  employeeId,
  initialOpen = false,
}: {
  employeeId: string;
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  return open ? (
    <DevelopmentBody employeeId={employeeId} />
  ) : (
    <button className="hci-button" onClick={() => setOpen(true)}>
      View assessments and development
    </button>
  );
}
function DevelopmentBody({ employeeId }: { employeeId: string }) {
  const { context } = useHciSession();
  const [page, setPage] = useState(1);
  const [actionPage, setActionPage] = useState(1);
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [learningNeed, setLearningNeed] = useState("");
  const [agreedAction, setAgreedAction] = useState("");
  const [owner, setOwner] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [shared, setShared] = useState(false);
  const history = useHistory(employeeId, page);
  const actions = useActions(employeeId, actionPage);
  const result = useResult(selected);
  const operation = useOperation();
  const writes = useDeliveryActions();
  const canResults = hasHci(context.data, "hci.results.view");
  const canActions = hasHci(context.data, "hci.actions.manage");
  return (
    <div className="hci-stack">
      {canResults && (
        <HciAsyncView result={asLoad(history)} subject="employee assessments">
          {(value) => (
            <>
              {!value.data.length && <p>No assessments allocated in your permitted scope.</p>}
              {value.data.map((row) => (
                <div className="hci-panel" key={row.id}>
                  <strong>{row.title}</strong>
                  <p>
                    {row.status} · Due {new Date(row.deadline).toLocaleString()}
                  </p>
                  {row.status === "submitted" && (
                    <button className="hci-button" onClick={() => setSelected(row.id)}>
                      View permitted results
                    </button>
                  )}
                </div>
              ))}
              <div className="hci-toolbar">
                <button
                  className="hci-button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous assessments
                </button>
                <button
                  className="hci-button"
                  disabled={page >= value.meta.total_pages}
                  onClick={() => setPage(page + 1)}
                >
                  Next assessments
                </button>
              </div>
            </>
          )}
        </HciAsyncView>
      )}
      {selected && (
        <Panel title="Assessment dimensions">
          <HciAsyncView result={asLoad(result)} subject="assessment result">
            {(value) => (
              <>
                <DimensionResults result={value.result} />
                {value.privacy?.capture_acknowledged_at && (
                  <p>
                    Identity-linked collection and continuing workplace screenshots acknowledged on{" "}
                    {new Date(value.privacy.capture_acknowledged_at).toLocaleString()}.
                  </p>
                )}
              </>
            )}
          </HciAsyncView>
          {hasHci(context.data, "hci.assessor.manage") && (
            <HumanReview key={selected} assignmentId={selected} />
          )}
          <button className="hci-button" onClick={() => setSelected("")}>
            Close results
          </button>
        </Panel>
      )}
      <Panel title="Agreed development actions">
        <HciAsyncView result={asLoad(actions)} subject="development actions">
          {(value) => (
            <>
              {!value.data.length && <p>No development actions yet.</p>}
              {value.data.map((action) => (
                <div className="hci-panel" key={action.id}>
                  <strong>{action.title}</strong>
                  <p>
                    {action.state} · Due {new Date(action.due_at).toLocaleDateString()}
                  </p>
                  {action.review_note && <p>{action.review_note}</p>}
                  {action.learning_need && <p>Learning need: {action.learning_need}</p>}
                  {action.agreed_action && <p>Agreed action: {action.agreed_action}</p>}
                  {action.responsible_owner && <p>Responsible owner: {action.responsible_owner}</p>}
                  <p>Progress: {action.progress_percent ?? 0}%</p>
                  {action.outcome_evidence && <p>Outcome evidence: {action.outcome_evidence}</p>}
                  {canActions && (
                    <DevelopmentReview key={`${action.id}:${action.revision}`} action={action} />
                  )}
                </div>
              ))}
              <div className="hci-toolbar">
                <button
                  className="hci-button"
                  disabled={actionPage <= 1}
                  onClick={() => setActionPage(actionPage - 1)}
                >
                  Previous actions
                </button>
                <button
                  className="hci-button"
                  disabled={actionPage >= value.meta.total_pages}
                  onClick={() => setActionPage(actionPage + 1)}
                >
                  Next actions
                </button>
              </div>
            </>
          )}
        </HciAsyncView>
        {canActions && (
          <form
            className="hci-form"
            onSubmit={(e) => {
              e.preventDefault();
              void operation.run(
                () =>
                  writes.createAction({
                    employee_id: employeeId,
                    title,
                    due_at: new Date(due).toISOString(),
                    learning_need: learningNeed,
                    agreed_action: agreedAction,
                    responsible_owner: owner,
                    follow_up_assignment_id: followUp || null,
                    shared_with_employee: shared,
                  }),
                () => {
                  setTitle("");
                  setDue("");
                  setLearningNeed("");
                  setAgreedAction("");
                  setOwner("");
                  setFollowUp("");
                  setShared(false);
                },
              );
            }}
          >
            <Field label="Agreed action">
              <input
                className="hci-input"
                required
                maxLength={240}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="Due date">
              <input
                className="hci-input"
                type="datetime-local"
                required
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </Field>
            <Field label="Learning need">
              <textarea
                className="hci-input"
                maxLength={2000}
                required
                value={learningNeed}
                onChange={(event) => setLearningNeed(event.target.value)}
              />
            </Field>
            <Field label="Agreed development activity">
              <textarea
                className="hci-input"
                maxLength={2000}
                required
                value={agreedAction}
                onChange={(event) => setAgreedAction(event.target.value)}
              />
            </Field>
            <Field label="Responsible owner">
              <input
                className="hci-input"
                maxLength={240}
                required
                value={owner}
                onChange={(event) => setOwner(event.target.value)}
              />
            </Field>
            {canResults && (
              <Field label="Follow-up assessment (optional)">
                <select
                  className="hci-input"
                  value={followUp}
                  onChange={(event) => setFollowUp(event.target.value)}
                >
                  <option value="">No linked assessment</option>
                  {history.data?.data.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.title} · {row.status}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <label className="hci-check">
              <input
                type="checkbox"
                checked={shared}
                onChange={(event) => setShared(event.target.checked)}
              />
              This plan is agreed with the employee and may be shared in their development page.
              Private review notes and outcome references remain restricted.
            </label>
            <button className="hci-button" disabled={operation.busy}>
              Add development action
            </button>
          </form>
        )}
        <Notice state={operation.state} />
      </Panel>
    </div>
  );
}

function DevelopmentReview({ action }: { action: DevelopmentAction }) {
  const [state, setState] = useState(action.state);
  const [progress, setProgress] = useState(action.progress_percent ?? 0);
  const [note, setNote] = useState(action.review_note);
  const [evidence, setEvidence] = useState(action.outcome_evidence ?? "");
  const writes = useDeliveryActions();
  const operation = useOperation();
  return (
    <details>
      <summary>Update progress and outcome</summary>
      <form
        className="hci-form"
        onSubmit={(event) => {
          event.preventDefault();
          void operation.run(() =>
            writes.reviewAction(action.id, action.revision, state, note, {
              progress_percent: progress,
              outcome_evidence: evidence,
            }),
          );
        }}
      >
        <Field label="Development action state">
          <select
            className="hci-input"
            value={state}
            onChange={(event) => {
              setState(event.target.value);
              if (event.target.value === "completed") setProgress(100);
            }}
          >
            {["open", "in_progress", "completed", "cancelled"].map((value) => (
              <option key={value} value={value}>
                {value.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Progress percent">
          <input
            className="hci-input"
            type="number"
            min={0}
            max={100}
            required
            value={progress}
            onChange={(event) => setProgress(Number(event.target.value))}
          />
        </Field>
        <Field label="Review agreed with the employee">
          <textarea
            className="hci-input"
            maxLength={4000}
            required
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        <Field label="Outcome evidence or private evidence reference">
          <textarea
            className="hci-input"
            maxLength={4000}
            required={state === "completed"}
            value={evidence}
            onChange={(event) => setEvidence(event.target.value)}
          />
        </Field>
        <p className="hci-helper">
          Record observable progress and agreed follow-up. Do not copy confidential assessment
          answers into the plan.
        </p>
        <button className="hci-button" disabled={operation.busy}>
          Save development review
        </button>
        <Notice state={operation.state} />
      </form>
    </details>
  );
}

function HumanReview({ assignmentId }: { assignmentId: string }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <HumanReviewBody assignmentId={assignmentId} />
  ) : (
    <button className="hci-button" onClick={() => setOpen(true)}>
      Review written responses with source rubric
    </button>
  );
}
function HumanReviewBody({ assignmentId }: { assignmentId: string }) {
  const query = useHumanResponses(assignmentId);
  const writes = useDeliveryActions();
  const operation = useOperation();
  const [marks, setMarks] = useState<Record<string, string>>({});
  return (
    <HciAsyncView result={asLoad(query)} subject="restricted written responses">
      {(value) => (
        <div className="hci-stack">
          {!value.dimensions.length && <p>This assessment has no human-marked dimensions.</p>}
          {value.dimensions.map((dimension) => (
            <form
              className="hci-panel"
              key={dimension.name}
              onSubmit={(event) => {
                event.preventDefault();
                const raw = marks[dimension.name];
                if (raw === undefined || raw.trim() === "") return;
                void operation.run(() =>
                  writes.markDimension(
                    assignmentId,
                    value.revision,
                    dimension.name,
                    Number(raw),
                    dimension.rubric_reference,
                  ),
                );
              }}
            >
              <h3>{dimension.name}</h3>
              <p>Apply the original rubric: {dimension.rubric_reference}</p>
              {dimension.responses.map((response) => (
                <div key={response.item_id}>
                  <strong>
                    {response.item_id}: {response.prompt}
                  </strong>
                  <div style={{ whiteSpace: "pre-wrap" }}>
                    {typeof response.answer === "string" &&
                    response.answer.startsWith("attachment:") ? (
                      <AssessorFile id={assignmentId} asset={response.answer.slice(11)} />
                    ) : (
                      response.answer || "No response submitted"
                    )}
                  </div>
                </div>
              ))}
              <Field label={`Source rubric score (${dimension.mark_min} to ${dimension.mark_max})`}>
                <input
                  type="number"
                  required
                  min={dimension.mark_min}
                  max={dimension.mark_max}
                  step={dimension.mark_step}
                  value={marks[dimension.name] ?? ""}
                  onChange={(event) => setMarks({ ...marks, [dimension.name]: event.target.value })}
                />
              </Field>
              <button className="hci-button" disabled={operation.busy} type="submit">
                Save assessor mark
              </button>
            </form>
          ))}
          <Notice state={operation.state} />
        </div>
      )}
    </HciAsyncView>
  );
}
