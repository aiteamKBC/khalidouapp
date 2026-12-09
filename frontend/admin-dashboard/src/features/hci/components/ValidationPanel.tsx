import { useState } from "react";
import {
  useCatalogOptions,
  useCoverage,
  useGovernanceActions,
  useValidation,
} from "../queries/governance";
import { asLoad, paging } from "../queries/data";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { useHciSession } from "../queries/HciSession";
import { hasHci, seniorityOptions } from "../model/contracts";
import { evidenceMethods, type ValidationEvidence } from "../model/governance";
import { Field, Notice, Panel } from "./HostParts";
import { HciAsyncView, HciPager } from "./parts";
import { DepartmentPicker } from "./DepartmentPicker";

export function ValidationPanel({ versionId }: { versionId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="hci-panel" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Scientific validation & source evidence</summary>
      {open && <ValidationBody versionId={versionId} />}
    </details>
  );
}
function ValidationBody({ versionId }: { versionId: string }) {
  const [page, setPage] = useState(1);
  const query = useValidation(versionId, page);
  const actions = useGovernanceActions();
  const operation = useOperation();
  const { context } = useHciSession();
  const canReview = hasHci(context.data, "hci.content.publish", true);
  const [method, setMethod] = useState("content_expert");
  const [reference, setReference] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [role, setRole] = useState("");
  const [sample, setSample] = useState("");
  const [measure, setMeasure] = useState("");
  const [value, setValue] = useState("");
  const [limitations, setLimitations] = useState("");
  useUnsavedChanges(Boolean(reference || reviewer || limitations));
  return (
    <>
      <p className="hci-text">
        Record actual expert reviews, translation checks, pilot samples and empirical analyses. A
        stored record or published questionnaire does not certify scientific validity; no
        coefficients or approvals are generated automatically.
      </p>
      <HciAsyncView result={asLoad(query)} subject="validation evidence">
        {(result) => (
          <>
            {!result.data.length && (
              <p>
                No structured validation evidence has been recorded for this exact source version.
              </p>
            )}
            {result.data.map((row) => (
              <EvidenceRow key={row.id} row={row} canReview={canReview} />
            ))}
            <HciPager paging={paging(result.meta, page, setPage)} label="Page navigation" />
          </>
        )}
      </HciAsyncView>
      {canReview && (
        <form
          className="hci-form"
          onSubmit={(event) => {
            event.preventDefault();
            void operation.run(
              () =>
                actions.recordEvidence(versionId, {
                  method,
                  evidence_reference: reference,
                  reviewer_name: reviewer,
                  reviewer_role: role,
                  sample_size: sample ? Number(sample) : null,
                  measurements: measure ? { [measure]: value } : {},
                  limitations,
                }),
              () => {
                setReference("");
                setReviewer("");
                setLimitations("");
                setMeasure("");
                setValue("");
              },
            );
          }}
        >
          <Field label="Evidence method">
            <select
              className="hci-input"
              value={method}
              onChange={(event) => setMethod(event.target.value)}
            >
              {evidenceMethods.map((option) => (
                <option key={option} value={option}>
                  {option.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Private evidence reference">
            <input
              className="hci-input"
              required
              maxLength={1600}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </Field>
          <div className="hci-form-fields">
            <Field label="Actual reviewer name">
              <input
                className="hci-input"
                required
                maxLength={160}
                value={reviewer}
                onChange={(event) => setReviewer(event.target.value)}
              />
            </Field>
            <Field label="Reviewer role">
              <input
                className="hci-input"
                maxLength={240}
                value={role}
                onChange={(event) => setRole(event.target.value)}
              />
            </Field>
            <Field label="Empirical sample size, if applicable">
              <input
                className="hci-input"
                type="number"
                min={1}
                max={1000000}
                value={sample}
                onChange={(event) => setSample(event.target.value)}
              />
            </Field>
          </div>
          <div className="hci-form-fields">
            <Field label="Reported metric name, if applicable">
              <input
                className="hci-input"
                maxLength={80}
                value={measure}
                onChange={(event) => setMeasure(event.target.value)}
              />
            </Field>
            <Field label="Reported metric value">
              <input
                className="hci-input"
                maxLength={1000}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            </Field>
          </div>
          <Field label="Limitations and interpretation">
            <textarea
              className="hci-input"
              maxLength={8000}
              value={limitations}
              onChange={(event) => setLimitations(event.target.value)}
            />
          </Field>
          <button className="hci-button" disabled={operation.busy}>
            Record actual evidence
          </button>
          <Notice state={operation.state} />
        </form>
      )}
    </>
  );
}
function EvidenceRow({ row, canReview }: { row: ValidationEvidence; canReview: boolean }) {
  const [status, setStatus] = useState(row.status);
  const [reference, setReference] = useState("");
  const actions = useGovernanceActions();
  const operation = useOperation();
  return (
    <Panel title={`${row.method.replaceAll("_", " ")} · ${row.status}`}>
      <p>
        Reviewer: {row.reviewer_name}
        {row.reviewer_role && ` · ${row.reviewer_role}`}
      </p>
      <p>Evidence: {row.evidence_reference}</p>
      {row.sample_size && <p>Sample: {row.sample_size}</p>}
      <dl>
        {Object.entries(row.measurements).map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p>{row.limitations}</p>
      {row.review_reference && <p>Review: {row.review_reference}</p>}
      {canReview && (
        <form
          className="hci-form"
          onSubmit={(event) => {
            event.preventDefault();
            void operation.run(
              () => actions.reviewEvidence(row.id, row.revision, status, reference),
              () => setReference(""),
            );
          }}
        >
          <Field label="Evidence review decision">
            <select
              className="hci-input"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {["recorded", "reviewed", "accepted", "needs_changes", "withdrawn"].map((value) => (
                <option key={value} value={value}>
                  {value.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Review decision reference">
            <input
              className="hci-input"
              required
              maxLength={1600}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </Field>
          <button className="hci-button" disabled={operation.busy}>
            Record evidence review
          </button>
          <Notice state={operation.state} />
        </form>
      )}
    </Panel>
  );
}
export function CoveragePanel({ versionId }: { versionId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="hci-panel" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Technical question-bank coverage</summary>
      {open && <CoverageBody versionId={versionId} />}
    </details>
  );
}
function CoverageBody({ versionId }: { versionId: string }) {
  const catalog = useCatalogOptions("hci.content.view");
  const [track, setTrack] = useState("");
  const [stack, setStack] = useState("");
  const [level, setLevel] = useState("senior");
  const [blueprint, setBlueprint] = useState("default");
  const [department, setDepartment] = useState({ id: "", name: "" });
  const { context } = useHciSession();
  const [run, setRun] = useState(false);
  const coverage = useCoverage(
    versionId,
    track,
    stack,
    level,
    blueprint,
    run,
    department.id || undefined,
  );
  const tracks = catalog.data?.configuration.specializations ?? [];
  return (
    <>
      <p>
        A track is ready for a60-question exam only when the bank jointly meets category and
        difficulty quotas with distinct source questions. Original TEC forms stay separate. Missing
        items are never filled with generated placeholders.
      </p>
      <HciAsyncView result={asLoad(catalog)} subject="technical catalog">
        {(value) => (
          <form
            className="hci-form"
            onSubmit={(event) => {
              event.preventDefault();
              setRun(true);
              void coverage.refetch();
            }}
          >
            {hasHci(context.data, "hci.departments.view") && (
              <>
                <p className="hci-helper">
                  Optionally select a department to include its specifically restricted questions.
                  Without a department, only questions inheriting general eligibility are checked.
                </p>
                <DepartmentPicker
                  value={department.id}
                  name={department.name}
                  activeOnly
                  onChange={(id, name) => {
                    setDepartment({ id, name });
                    setRun(false);
                  }}
                />
              </>
            )}
            <Field label="Technical specialization">
              <select
                className="hci-input"
                required
                value={track}
                onChange={(event) => {
                  setTrack(event.target.value);
                  setStack("");
                  setRun(false);
                }}
              >
                <option value="">Choose a specialization</option>
                {tracks.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Technology stack">
              <select
                className="hci-input"
                required
                value={stack}
                onChange={(event) => {
                  setStack(event.target.value);
                  setRun(false);
                }}
              >
                <option value="">Choose a stack</option>
                {tracks
                  .find((row) => row.id === track)
                  ?.stacks.filter((row) => row.active)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.label}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Seniority">
              <select
                className="hci-input"
                value={level}
                onChange={(event) => {
                  setLevel(event.target.value);
                  setRun(false);
                }}
              >
                {seniorityOptions.map((row) => (
                  <option key={row.value} value={row.value}>
                    {row.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reviewed blueprint">
              <select
                className="hci-input"
                value={blueprint}
                onChange={(event) => {
                  setBlueprint(event.target.value);
                  setRun(false);
                }}
              >
                {value.configuration.blueprints.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </Field>
            <button className="hci-button" disabled={!track || !stack}>
              Check complete-form coverage
            </button>
          </form>
        )}
      </HciAsyncView>
      {run && (
        <HciAsyncView result={asLoad(coverage)} subject="question-bank coverage">
          {(value) => (
            <Panel
              title={value.feasible ? "Complete form is feasible" : "Bank coverage needs work"}
            >
              <p>{value.message}</p>
              <p>
                {value.eligible_items} matching source items · {value.unique_form_items} distinct
                form items · source {value.source_status}
              </p>
              <p>
                This checks bank feasibility; source publication, rights, reviewed scoring and
                department eligibility are checked separately.
              </p>
            </Panel>
          )}
        </HciAsyncView>
      )}
    </>
  );
}
