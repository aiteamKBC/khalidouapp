import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { AccessBoundary, Field, Notice, Panel } from "./HostParts";
import { HciAsyncView, HciHeading } from "./parts";
import { asLoad, useEmployees, useInstruments, useVersions } from "../queries/data";
import { useCampaigns, useDeliveryActions } from "../queries/delivery";
import { useHciSession } from "../queries/HciSession";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { hasHci } from "../model/contracts";
import type { Campaign } from "../model/delivery";
import { EligibilitySetup } from "./EligibilitySetup";
import { useCatalogOptions } from "../queries/governance";
import { AssignmentAudience } from "./DepartmentAllocation";

const button = "hci-button";
function PageButtons({
  page,
  more,
  onPage,
}: {
  page: number;
  more: boolean;
  onPage: (page: number) => void;
}) {
  return (
    <div className="hci-toolbar">
      <button className={button} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous page
      </button>
      <span>Page {page}</span>
      <button className={button} disabled={!more} onClick={() => onPage(page + 1)}>
        Next page
      </button>
    </div>
  );
}

export function WorkflowsPage() {
  return (
    <AccessBoundary capability="hci.campaigns.view">
      <WorkflowsBody />
    </AccessBoundary>
  );
}
function WorkflowsBody() {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Campaign | null>(null);
  const campaigns = useCampaigns(page);
  const { context } = useHciSession();
  const canManage = hasHci(context.data, "hci.campaigns.manage", true);
  const actions = useDeliveryActions();
  const operation = useOperation();
  return (
    <div className="hci-stack">
      <HciHeading>Assessment campaigns</HciHeading>
      <p className="hci-text">
        Choose reviewed content, define its purpose and window, then allocate it to eligible
        employees. Participation is voluntary.
      </p>
      {canManage && <CampaignComposer />}
      {hasHci(context.data, "hci.departments.manage", true) && (
        <details>
          <summary>Configure department assessment tracks</summary>
          <EligibilitySetup />
        </details>
      )}
      <Notice state={operation.state} />
      <HciAsyncView result={asLoad(campaigns)} subject="assessment campaigns">
        {(value) => (
          <>
            {!value.data.length && (
              <p>No campaigns yet. Publish a reviewed content version before creating one.</p>
            )}
            {value.data.map((campaign) => (
              <Panel key={campaign.id} title={campaign.title}>
                <p>{campaign.purpose}</p>
                <p>
                  {campaign.status} · {campaign.classification} · Closes{" "}
                  {new Date(campaign.closes_at).toLocaleString()}
                </p>
                {campaign.assessment_plan_id && (
                  <p>
                    Managed as a package.{" "}
                    <Link className="hci-link" to="/hci/calendar">
                      Open Calendar & packages
                    </Link>
                  </p>
                )}
                {canManage && !campaign.assessment_plan_id && (
                  <div className="hci-toolbar">
                    {campaign.status === "draft" && (
                      <button
                        className={button}
                        disabled={operation.busy}
                        onClick={() =>
                          void operation.run(() => actions.activate(campaign.id, campaign.revision))
                        }
                      >
                        Activate campaign
                      </button>
                    )}
                    {campaign.status === "active" && (
                      <>
                        <button className={button} onClick={() => setSelected(campaign)}>
                          Allocate assessments
                        </button>
                        <button
                          className={button}
                          disabled={operation.busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                "Close this campaign? Employees will no longer be able to save or submit.",
                              )
                            )
                              void operation.run(() =>
                                actions.close(campaign.id, campaign.revision),
                              );
                          }}
                        >
                          Close campaign
                        </button>
                      </>
                    )}
                  </div>
                )}
                {canManage && campaign.status === "active" && (
                  <CampaignRecurrence campaign={campaign} />
                )}
              </Panel>
            ))}
            <PageButtons page={page} more={page < value.meta.total_pages} onPage={setPage} />
          </>
        )}
      </HciAsyncView>
      {selected && (
        <AssignmentAudience
          key={selected.id}
          id={selected.id}
          onClose={() => setSelected(null)}
          individual={<Audience campaign={selected} onClose={() => setSelected(null)} />}
        />
      )}
    </div>
  );
}

function CampaignRecurrence({ campaign }: { campaign: Campaign }) {
  const actions = useDeliveryActions();
  const operation = useOperation();
  const interval: Record<string, number> = {
    PCO: 3,
    ASP: 12,
    CPR: 12,
    PSY: 1,
    RCL: 1,
    CPC: 1,
    JS: 1,
    PEOU: 1,
    PU: 1,
    TI: 1,
    OJ: 1,
    SS: 1,
    HRE: 1,
    MWB: 1,
  };
  const months = interval[campaign.instrument_code ?? ""];
  if (!months) return null;
  return (
    <div className="hci-form">
      <p>
        Repeat this reviewed assessment for the same approved cohort. Each cycle requires its own
        voluntary participation.
      </p>
      {campaign.next_cycle_at && (
        <p>Next cycle: {new Date(campaign.next_cycle_at).toLocaleString()}</p>
      )}
      {campaign.recurrence_error && (
        <p role="alert">
          Repeating is paused. Review the source version and campaign setup before enabling it
          again.
        </p>
      )}
      <button
        className="hci-button"
        disabled={operation.busy}
        onClick={() =>
          void operation.run(() =>
            actions.recurrence(
              campaign.id,
              campaign.revision,
              campaign.repeat_months ? null : months,
            ),
          )
        }
      >
        {campaign.repeat_months
          ? "Stop repeating"
          : `Repeat every ${months} ${months === 1 ? "month" : "months"}`}
      </button>
      <Notice state={operation.state} />
    </div>
  );
}

function CampaignComposer() {
  const [open, setOpen] = useState(false);
  return open ? (
    <CampaignForm onClose={() => setOpen(false)} />
  ) : (
    <button className="hci-button hci-button-primary" onClick={() => setOpen(true)}>
      New campaign
    </button>
  );
}
function CampaignForm({ onClose }: { onClose: () => void }) {
  const [instrument, setInstrument] = useState("");
  const [instrumentPage, setInstrumentPage] = useState(1);
  const [version, setVersion] = useState("");
  const [versionPage, setVersionPage] = useState(1);
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [consent, setConsent] = useState("");
  const [opens, setOpens] = useState("");
  const [closes, setCloses] = useState("");
  const [duration, setDuration] = useState("");
  const [blueprint, setBlueprint] = useState("default");
  const catalog = useCatalogOptions();
  const [retention, setRetention] = useState("");
  const [governance, setGovernance] = useState("");
  const [sourceClass, setSourceClass] = useState("");
  const [sourceCode, setSourceCode] = useState("");
  const [privacyMode, setPrivacyMode] = useState<"source" | "confidential_identified">("source");
  const [adaptation, setAdaptation] = useState("");
  const [instructions, setInstructions] = useState("");
  const [careProtocol, setCareProtocol] = useState("");
  const [careContact, setCareContact] = useState("");
  const [disclose, setDisclose] = useState(true);
  const [requestKey] = useState(() => crypto.randomUUID());
  const instruments = useInstruments({ page: instrumentPage, page_size: 25, active: true });
  const versions = useVersions(instrument, { page: versionPage, page_size: 25 });
  const actions = useDeliveryActions();
  const operation = useOperation();
  useUnsavedChanges(Boolean(title || purpose || consent));
  return (
    <Panel title="New assessment campaign">
      <form
        className="hci-form"
        onSubmit={(e) => {
          e.preventDefault();
          void operation.run(
            () =>
              actions.createCampaign({
                version_id: version,
                title,
                purpose,
                consent_text: consent,
                opens_at: new Date(opens).toISOString(),
                closes_at: new Date(closes).toISOString(),
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                duration_minutes: duration ? Number(duration) : null,
                technical_blueprint_id: blueprint,
                retention_days: Number(retention),
                disclose_results: disclose,
                governance_reference: governance,
                privacy_mode: privacyMode,
                privacy_adaptation_reference: adaptation,
                administration_instructions: instructions,
                care_protocol_reference: careProtocol,
                care_support_contact: careContact,
                request_key: requestKey,
              }),
            onClose,
          );
        }}
      >
        <HciAsyncView result={asLoad(instruments)} subject="source instruments">
          {(value) => (
            <>
              <Field label="Assessment instrument">
                <select
                  className="hci-input"
                  required
                  value={instrument}
                  onChange={(e) => {
                    const selected = value.data.find((row) => row.id === e.target.value);
                    setInstrument(e.target.value);
                    setSourceClass(selected?.classification ?? "");
                    setSourceCode(selected?.code ?? "");
                    setPrivacyMode(
                      selected?.classification === "anonymous" || selected?.code === "MWB"
                        ? "confidential_identified"
                        : "source",
                    );
                    setVersion("");
                    setVersionPage(1);
                  }}
                >
                  <option value="">Choose an instrument</option>
                  {value.data.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.code} · {row.title}
                    </option>
                  ))}
                </select>
              </Field>
              <PageButtons
                page={instrumentPage}
                more={instrumentPage < value.meta.total_pages}
                onPage={setInstrumentPage}
              />
            </>
          )}
        </HciAsyncView>
        {instrument && (
          <HciAsyncView result={asLoad(versions)} subject="published source versions">
            {(value) => (
              <>
                <Field label="Published source version">
                  <select
                    className="hci-input"
                    required
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                  >
                    <option value="">Choose a reviewed version</option>
                    {value.data
                      .filter((row) => row.status === "published")
                      .map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.label} · {row.item_count} questions
                        </option>
                      ))}
                  </select>
                </Field>
                <PageButtons
                  page={versionPage}
                  more={versionPage < value.meta.total_pages}
                  onPage={setVersionPage}
                />
              </>
            )}
          </HciAsyncView>
        )}
        <Field label="Campaign title">
          <input
            className="hci-input"
            required
            maxLength={240}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="Development purpose">
          <textarea
            className="hci-input"
            required
            maxLength={2000}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
          />
        </Field>
        <Field label="Participation and consent information">
          <textarea
            className="hci-input"
            required
            maxLength={4000}
            value={consent}
            onChange={(e) => setConsent(e.target.value)}
          />
        </Field>
        <p>Dates use your browser timezone: {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
        {["JS", "PEOU", "PU", "TI", "OJ", "SS", "HRE"].includes(sourceCode) && (
          <p>
            For monthly organisational feedback, use the reviewed opening day in HCI Settings.
            Calendar & packages can apply those scheduling defaults. Each cycle requires fresh
            participation.
          </p>
        )}
        {["PSY", "RCL", "CPC", "MWB"].includes(sourceCode) && (
          <p>
            For monthly development, use the reviewed opening day in HCI Settings. Calendar &
            packages can apply those scheduling defaults. Each cycle requires fresh participation.
          </p>
        )}
        <div className="hci-form-fields">
          <Field label="Opens">
            <input
              className="hci-input"
              type="datetime-local"
              required
              value={opens}
              onChange={(e) => setOpens(e.target.value)}
            />
          </Field>
          <Field label="Closes">
            <input
              className="hci-input"
              type="datetime-local"
              required
              value={closes}
              onChange={(e) => setCloses(e.target.value)}
            />
          </Field>
          <Field label="Time limit in minutes (optional)">
            <input
              className="hci-input"
              type="number"
              min={1}
              max={1440}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </Field>
          <Field label="Response retention in days">
            <input
              className="hci-input"
              type="number"
              required
              min={1}
              max={3650}
              value={retention}
              onChange={(e) => setRetention(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Collection privacy">
          <select
            className="hci-input"
            value={privacyMode}
            onChange={(event) =>
              setPrivacyMode(event.target.value as "source" | "confidential_identified")
            }
          >
            <option value="source" disabled={sourceClass === "anonymous"}>
              Source classification
            </option>
            <option value="confidential_identified">Confidential, linked to the employee</option>
          </select>
        </Field>
        {(sourceClass === "restricted" || privacyMode === "confidential_identified") && (
          <p>
            Answers are identity-linked. Work tracking and screenshots may continue, including
            access by authorized screenshot reviewers. Employees must acknowledge this before
            answering.
          </p>
        )}
        {sourceClass === "anonymous" && (
          <>
            <p>
              The original source specified anonymous administration. Record the reviewed adaptation
              for the identity-linked company policy.
            </p>
            <Field label="Source privacy adaptation reference">
              <input
                className="hci-input"
                required
                maxLength={1000}
                value={adaptation}
                onChange={(event) => setAdaptation(event.target.value)}
              />
            </Field>
          </>
        )}
        {(sourceClass === "restricted" || privacyMode === "confidential_identified") && (
          <Field label="Reviewed participant instructions for identity-linked administration">
            <textarea
              className="hci-input"
              required
              maxLength={8000}
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
          </Field>
        )}
        {sourceCode === "MWB" && (
          <>
            <Field label="Well-being care protocol reference">
              <input
                className="hci-input"
                required
                maxLength={1000}
                value={careProtocol}
                onChange={(event) => setCareProtocol(event.target.value)}
              />
            </Field>
            <Field label="Support contact shown before participation">
              <textarea
                className="hci-input"
                required
                maxLength={1000}
                value={careContact}
                onChange={(event) => setCareContact(event.target.value)}
              />
            </Field>
          </>
        )}
        <Field label="Confidential-development governance reference (when applicable)">
          <input
            className="hci-input"
            maxLength={1000}
            required={sourceClass === "restricted" || privacyMode === "confidential_identified"}
            value={governance}
            onChange={(e) => setGovernance(e.target.value)}
          />
        </Field>
        <label>
          <input
            type="checkbox"
            checked={disclose}
            onChange={(e) => setDisclose(e.target.checked)}
          />{" "}
          Share permitted dimension results with the employee
        </label>
        <p>
          Collection follows the recorded identity-linked policy. Well-being campaigns also require
          an approved support contact and care protocol. Clinical self-screening resources remain
          outside HCIS assessments.
        </p>
        {sourceCode === "TEC" && (
          <Field label="Reviewed technical blueprint">
            <select
              className="hci-input"
              value={blueprint}
              onChange={(event) => setBlueprint(event.target.value)}
            >
              {catalog.data?.configuration.blueprints.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Notice state={operation.state} />
        <button className="hci-button hci-button-primary" disabled={operation.busy || !version}>
          Save draft campaign
        </button>
        <button
          className={button}
          type="button"
          disabled={operation.busy}
          onClick={() => {
            if (
              (!title && !purpose && !consent) ||
              window.confirm("Discard this unsaved campaign?")
            )
              onClose();
          }}
        >
          Cancel
        </button>
      </form>
    </Panel>
  );
}

function Audience({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [extra, setExtra] = useState(0);
  const [adjustmentReference, setAdjustmentReference] = useState("");
  const people = useEmployees({ page, page_size: 25, search });
  const actions = useDeliveryActions();
  const operation = useOperation();
  return (
    <Panel title={`Allocate: ${campaign.title}`}>
      <p>
        Choose up to 100 employees per allocation. Existing allocations are preserved; technical
        eligibility is checked by the server.
      </p>
      <Field label="Find employees">
        <input
          className="hci-input"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </Field>
      <HciAsyncView result={asLoad(people)} subject="eligible audience directory">
        {(value) => (
          <>
            {value.data.map((person) => (
              <label className="hci-check" key={person.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(person.id)}
                  disabled={
                    operation.busy || (!selected.includes(person.id) && selected.length >= 100)
                  }
                  onChange={(e) =>
                    setSelected((old) =>
                      e.target.checked ? [...old, person.id] : old.filter((id) => id !== person.id),
                    )
                  }
                />
                {person.name} · {person.job_title || "Role not set"}
              </label>
            ))}
            <PageButtons page={page} more={page < value.meta.total_pages} onPage={setPage} />
          </>
        )}
      </HciAsyncView>
      {campaign.duration_minutes !== null && (
        <details>
          <summary>Document an approved timing adjustment for this selected cohort</summary>
          <Field label="Additional minutes for newly assigned people">
            <input
              className="hci-input"
              type="number"
              min={0}
              max={180}
              value={extra}
              onChange={(event) => setExtra(Number(event.target.value))}
            />
          </Field>
          <Field label="Timing adjustment review reference">
            <input
              className="hci-input"
              maxLength={1000}
              value={adjustmentReference}
              onChange={(event) => setAdjustmentReference(event.target.value)}
            />
          </Field>
          <p className="hci-helper">
            Applies only to new assignments in this allocation. For different individual
            adjustments, allocate the reviewed people separately. Existing assignments stay
            unchanged.
          </p>
        </details>
      )}
      <Notice state={operation.state} />
      <button
        className="hci-button hci-button-primary"
        disabled={
          !selected.length ||
          operation.busy ||
          extra < 0 ||
          extra > 180 ||
          (extra > 0 && !adjustmentReference.trim())
        }
        onClick={() =>
          void operation.run(
            () =>
              actions.assign(
                campaign.id,
                campaign.revision,
                selected,
                extra > 0
                  ? selected.map((employee_id) => ({
                      employee_id,
                      extra_minutes: extra,
                      review_reference: adjustmentReference,
                    }))
                  : [],
              ),
            () => setSelected([]),
          )
        }
      >
        Allocate to {selected.length} employees
      </button>
      <button className={button} disabled={operation.busy} onClick={onClose}>
        Close allocation
      </button>
    </Panel>
  );
}
