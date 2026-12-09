import { useRef, useState } from "react";
import { asLoad, paging, useEmployees, useInstruments, useVersions } from "../queries/data";
import {
  useAssessmentTemplates,
  useCalendar,
  useGovernanceActions,
  usePlan,
  usePlans,
  useSuggestedWindow,
} from "../queries/governance";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { useHciSession } from "../queries/HciSession";
import { hasHci } from "../model/contracts";
import type { AssessmentPlan } from "../model/governance";
import { assessmentDate } from "../model/presentation";
import { AccessBoundary, Field, Notice, Panel } from "./HostParts";
import { HciAsyncView, HciHeading, HciPager } from "./parts";

export function CalendarPage() {
  return (
    <AccessBoundary capability="hci.campaigns.view">
      <CalendarBody />
    </AccessBoundary>
  );
}
function CalendarBody() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [page, setPage] = useState(1);
  const [planPage, setPlanPage] = useState(1);
  const [selected, setSelected] = useState("");
  const [composer, setComposer] = useState(false);
  const start = new Date(`${month || "2026-12"}-01T00:00:00Z`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const calendar = useCalendar(start.toISOString(), end.toISOString(), page);
  const plans = usePlans(planPage);
  const { context } = useHciSession();
  const canManage = hasHci(context.data, "hci.campaigns.manage", true);
  return (
    <>
      <HciHeading>Calendar & assessment packages</HciHeading>
      <p className="hci-text">
        Plan onboarding across short sessions. Monthly organisational feedback combines M4 and M5
        while keeping every source instrument and score separate.
      </p>
      {canManage && (
        <button className="hci-button" onClick={() => setComposer(!composer)}>
          {composer ? "Close package builder" : "Create assessment package"}
        </button>
      )}
      {composer && (
        <PackageComposer
          onCreated={(id) => {
            setSelected(id);
            setComposer(false);
          }}
        />
      )}
      <Panel title="Assessment calendar">
        <Field label="Calendar month (UTC window)">
          <input
            className="hci-input"
            type="month"
            required
            value={month}
            onChange={(event) => {
              if (event.target.value) {
                setMonth(event.target.value);
                setPage(1);
              }
            }}
          />
        </Field>
        <HciAsyncView result={asLoad(calendar)} subject="assessment calendar">
          {(value) => (
            <>
              {!value.data.length && <p>No assessment windows overlap this month.</p>}
              <ul className="hci-list">
                {value.data.map((row) => (
                  <li className="hci-panel" key={row.id}>
                    <h3>{row.title}</h3>
                    <p>
                      {row.session_title || "Individual assessment"} · {row.status}
                    </p>
                    <p>
                      {assessmentDate(row.opens_at)}–{assessmentDate(row.closes_at)}
                    </p>
                    <p className="hci-helper">Scheduling timezone: {row.timezone}</p>
                  </li>
                ))}
              </ul>
              <HciPager paging={paging(value.meta, page, setPage)} label="Page navigation" />
            </>
          )}
        </HciAsyncView>
      </Panel>
      <Panel title="Assessment packages">
        <HciAsyncView result={asLoad(plans)} subject="assessment packages">
          {(value) => (
            <>
              {!value.data.length && <p>No packages have been created.</p>}
              <div className="hci-actions">
                {value.data.map((row) => (
                  <button className="hci-button" key={row.id} onClick={() => setSelected(row.id)}>
                    {row.title} · {row.session_count} sessions · {row.status}
                  </button>
                ))}
              </div>
              <HciPager
                paging={paging(value.meta, planPage, setPlanPage)}
                label="Page navigation"
              />
            </>
          )}
        </HciAsyncView>
      </Panel>
      {selected && <PackageDetail key={selected} id={selected} canManage={canManage} />}
    </>
  );
}
function PackageComposer({ onCreated }: { onCreated: (id: string) => void }) {
  const templates = useAssessmentTemplates();
  const [kind, setKind] = useState("onboarding");
  const currentKind = useRef(kind);
  currentKind.current = kind;
  const suggested = useSuggestedWindow(kind);
  const [title, setTitle] = useState("");
  const [instrumentPage, setInstrumentPage] = useState(1);
  const [instrumentId, setInstrumentId] = useState("");
  const [versionId, setVersionId] = useState("");
  const [session, setSession] = useState("");
  const [chosen, setChosen] = useState<
    {
      version: string;
      code: string;
      label: string;
      session: string;
      requestKey: string;
      classification: string;
      duration: number | null;
    }[]
  >([]);
  const instruments = useInstruments({ page: instrumentPage, page_size: 25, active: true });
  const versions = useVersions(instrumentId, { page: 1, page_size: 100 });
  const [purpose, setPurpose] = useState("");
  const [consent, setConsent] = useState("");
  const [instructions, setInstructions] = useState("");
  const [opens, setOpens] = useState("");
  const [closes, setCloses] = useState("");
  const [retention, setRetention] = useState(30);
  const [governance, setGovernance] = useState("");
  const [adaptation, setAdaptation] = useState("");
  const [care, setCare] = useState("");
  const [contact, setContact] = useState("");
  const [requestKey] = useState(() => crypto.randomUUID());
  const actions = useGovernanceActions();
  const operation = useOperation();
  useUnsavedChanges(Boolean(title || chosen.length || purpose || consent));
  const template = templates.data?.templates.find((row) => row.kind === kind);
  const timezone = templates.data?.scheduling.timezone ?? "Europe/London";
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const localInput = (value: string) => {
    const date = new Date(value);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  };
  return (
    <Panel title="Create a reviewed assessment package">
      <HciAsyncView result={asLoad(templates)} subject="assessment templates">
        {(value) => (
          <form
            className="hci-form"
            onSubmit={(event) => {
              event.preventDefault();
              const grouped = new Map<string, typeof chosen>();
              for (const item of chosen)
                grouped.set(item.session, [...(grouped.get(item.session) ?? []), item]);
              void operation.run(
                () =>
                  actions.createPlan({
                    title,
                    kind,
                    request_key: requestKey,
                    sessions: [...grouped.entries()].map(([name, items]) => ({
                      title: name,
                      assessments: items.map((item) => ({
                        version_id: item.version,
                        title: `${title} · ${item.code}`,
                        purpose,
                        consent_text: consent,
                        opens_at: new Date(opens).toISOString(),
                        closes_at: new Date(closes).toISOString(),
                        timezone,
                        retention_days: retention,
                        duration_minutes: item.duration,
                        disclose_results: true,
                        governance_reference: governance,
                        privacy_mode:
                          item.classification === "anonymous"
                            ? "confidential_identified"
                            : "source",
                        privacy_adaptation_reference: adaptation,
                        administration_instructions: instructions,
                        care_protocol_reference: care,
                        care_support_contact: contact,
                        request_key: item.requestKey,
                      })),
                    })),
                  }),
                (row) => {
                  setTitle("");
                  setChosen([]);
                  setPurpose("");
                  setConsent("");
                  onCreated(row.id);
                },
              );
            }}
          >
            <Field label="Assessment template">
              <select
                className="hci-input"
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value);
                  setChosen([]);
                }}
              >
                {value.templates.map((row) => (
                  <option key={row.kind} value={row.kind}>
                    {row.title}
                  </option>
                ))}
              </select>
            </Field>
            <p>{template?.note}</p>
            <button
              type="button"
              className="hci-button"
              disabled={suggested.isFetching || operation.busy}
              onClick={() => {
                const requestedKind = kind;
                void suggested.refetch().then((result) => {
                  if (result.data && currentKind.current === requestedKind) {
                    setOpens(localInput(result.data.opens_at));
                    setCloses(localInput(result.data.closes_at));
                  }
                });
              }}
            >
              Use configured scheduling defaults
            </button>
            {suggested.isError && (
              <p role="alert">
                Could not load the configured window. Retry the scheduling button or choose an
                explicit window below.
              </p>
            )}
            <p className="hci-helper">
              Required: {template?.required_codes.join(", ") || "A reviewed alternate form"}.
              Optional: {template?.optional_codes.join(", ") || "None"}.
            </p>
            <Field label="Package title">
              <input
                className="hci-input"
                required
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </Field>
            <Panel title="Choose published source versions">
              <HciAsyncView result={asLoad(instruments)} subject="source instruments">
                {(source) => (
                  <>
                    <Field label="Source instrument">
                      <select
                        className="hci-input"
                        value={instrumentId}
                        onChange={(event) => {
                          setInstrumentId(event.target.value);
                          setVersionId("");
                        }}
                      >
                        <option value="">Choose an instrument</option>
                        {source.data
                          .filter((row) =>
                            [
                              ...(template?.required_codes ?? []),
                              ...(template?.optional_codes ?? []),
                            ].includes(row.code),
                          )
                          .map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.code} · {row.title}
                            </option>
                          ))}
                      </select>
                    </Field>
                    <HciPager
                      paging={paging(source.meta, instrumentPage, setInstrumentPage)}
                      label="Page navigation"
                    />
                  </>
                )}
              </HciAsyncView>
              {instrumentId && (
                <HciAsyncView result={asLoad(versions)} subject="source versions">
                  {(source) => (
                    <Field label="Published version">
                      <select
                        className="hci-input"
                        value={versionId}
                        onChange={(event) => setVersionId(event.target.value)}
                      >
                        <option value="">Choose a published version</option>
                        {source.data
                          .filter((row) => row.status === "published")
                          .map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.label} · {row.item_count} questions
                            </option>
                          ))}
                      </select>
                    </Field>
                  )}
                </HciAsyncView>
              )}
              <Field label="Session name">
                <input
                  className="hci-input"
                  maxLength={240}
                  list="hci-package-sessions"
                  value={session}
                  onChange={(event) => setSession(event.target.value)}
                />
              </Field>
              <datalist id="hci-package-sessions">
                {template?.sessions.map((name) => (
                  <option value={name} key={name} />
                ))}
              </datalist>
              <button
                type="button"
                className="hci-button"
                disabled={
                  !versionId ||
                  !session.trim() ||
                  chosen.length >= 20 ||
                  chosen.some((row) => row.version === versionId)
                }
                onClick={() => {
                  const instrument = instruments.data?.data.find((row) => row.id === instrumentId);
                  const version = versions.data?.data.find((row) => row.id === versionId);
                  if (instrument && version) {
                    setChosen((old) => [
                      ...old,
                      {
                        version: versionId,
                        code: instrument.code,
                        label: version.label,
                        session: session.trim(),
                        requestKey: crypto.randomUUID(),
                        classification: instrument.classification,
                        duration: instrument.code === "TEC" ? 60 : null,
                      },
                    ]);
                    setVersionId("");
                  }
                }}
              >
                Add assessment to session
              </button>
              <ul>
                {chosen.map((row) => (
                  <li key={row.version}>
                    {row.session}: {row.code} · {row.label}{" "}
                    <button
                      type="button"
                      className="hci-button"
                      onClick={() =>
                        setChosen((old) => old.filter((item) => item.version !== row.version))
                      }
                    >
                      Remove {row.code}
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
            <Field label="Development purpose">
              <textarea
                className="hci-input"
                required
                maxLength={2000}
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
              />
            </Field>
            <Field label="Participant consent text">
              <textarea
                className="hci-input"
                required
                maxLength={4000}
                value={consent}
                onChange={(event) => setConsent(event.target.value)}
              />
            </Field>
            <Field label="Reviewed administration instructions">
              <textarea
                className="hci-input"
                required
                maxLength={8000}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </Field>
            <p className="hci-helper">
              Responses in this package are confidential and identity-linked. Work-device
              screenshots continue; review the source privacy adaptation before collecting
              originally anonymous instruments.
            </p>
            <div className="hci-form-fields">
              <Field label={`Opens (${localZone})`}>
                <input
                  className="hci-input"
                  type="datetime-local"
                  required
                  value={opens}
                  onChange={(event) => setOpens(event.target.value)}
                />
              </Field>
              <Field label={`Closes (${localZone})`}>
                <input
                  className="hci-input"
                  type="datetime-local"
                  required
                  value={closes}
                  onChange={(event) => setCloses(event.target.value)}
                />
              </Field>
              <Field label="Response retention (days)">
                <input
                  className="hci-input"
                  type="number"
                  required
                  min={1}
                  max={3650}
                  value={retention}
                  onChange={(event) => setRetention(Number(event.target.value))}
                />
              </Field>
            </div>
            <p className="hci-helper">
              Scheduling timezone: {timezone}. Suggested monthly opening days: organisational
              feedback {value.scheduling.monthly_organisation_day}; development{" "}
              {value.scheduling.monthly_development_day}. Default completion window:{" "}
              {value.scheduling.completion_days} calendar days, including weekends.
            </p>
            <Field label="Confidential administration governance reference">
              <input
                className="hci-input"
                required
                maxLength={1000}
                value={governance}
                onChange={(event) => setGovernance(event.target.value)}
              />
            </Field>
            <Field label="Source privacy adaptation reference (M4/M5)">
              <input
                className="hci-input"
                maxLength={1000}
                value={adaptation}
                onChange={(event) => setAdaptation(event.target.value)}
              />
            </Field>
            <Field label="Optional well-being care protocol reference">
              <input
                className="hci-input"
                maxLength={1000}
                value={care}
                onChange={(event) => setCare(event.target.value)}
              />
            </Field>
            <Field label="Optional well-being support contact">
              <input
                className="hci-input"
                maxLength={1000}
                value={contact}
                onChange={(event) => setContact(event.target.value)}
              />
            </Field>
            <button className="hci-button" disabled={operation.busy || !chosen.length}>
              Save draft package
            </button>
            <Notice state={operation.state} />
          </form>
        )}
      </HciAsyncView>
    </Panel>
  );
}
function PackageDetail({ id, canManage }: { id: string; canManage: boolean }) {
  const plan = usePlan(id);
  const actions = useGovernanceActions();
  const operation = useOperation();
  return (
    <HciAsyncView result={asLoad(plan)} subject="assessment package">
      {(value) => (
        <Panel title={value.title}>
          <p>
            {value.kind.replaceAll("_", " ")} · {value.status} · {value.session_count} sessions
          </p>
          <ul>
            {value.assessments?.map((row) => (
              <li key={row.id}>
                {row.session_title}: {row.title} · {row.status}
              </li>
            ))}
          </ul>
          {canManage && value.status === "draft" && <PackageAudience plan={value} />}
          {canManage && value.status === "active" && value.kind !== "purposeful_retest" && (
            <PackageRecurrence key={`${value.id}:${value.revision}`} plan={value} />
          )}
          {canManage && <CopyPackage plan={value} />}
          {canManage && value.status !== "closed" && (
            <button
              className="hci-button"
              disabled={operation.busy}
              onClick={() => {
                if (
                  window.confirm(
                    "Close every session and stop future recurring cycles for this package? Saved responses remain subject to their recorded retention.",
                  )
                )
                  void operation.run(() => actions.closePlan(value.id, value.revision));
              }}
            >
              Close package and stop recurring cycles
            </button>
          )}
          <Notice state={operation.state} />
        </Panel>
      )}
    </HciAsyncView>
  );
}
function PackageAudience({ plan }: { plan: AssessmentPlan }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const roster = useEmployees({ page, page_size: 25, search });
  const actions = useGovernanceActions();
  const operation = useOperation();
  return (
    <>
      <h3>Confirm the audience</h3>
      <p className="hci-helper">
        All selected employees receive each assessment. Use a separate technical package for a
        specifically eligible cohort. The server checks every source, consent setup and technical
        track before launch.
      </p>
      <Field label="Search employees">
        <input
          className="hci-input"
          maxLength={120}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      </Field>
      <HciAsyncView result={asLoad(roster)} subject="package audience">
        {(audience) => (
          <>
            {audience.data.map((row) => (
              <label className="hci-check" key={row.id}>
                <input
                  type="checkbox"
                  checked={people.includes(row.id)}
                  disabled={operation.busy || (!people.includes(row.id) && people.length >= 100)}
                  onChange={(event) =>
                    setPeople((old) =>
                      event.target.checked
                        ? [...old, row.id]
                        : old.filter((person) => person !== row.id),
                    )
                  }
                />
                {row.name} · {row.employee_code}
              </label>
            ))}
            <HciPager
              paging={paging(audience.meta, page, setPage)}
              label="Package audience pages"
            />
          </>
        )}
      </HciAsyncView>
      <p>{people.length} selected</p>
      <button
        className="hci-button"
        disabled={operation.busy || !people.length || people.length > 100}
        onClick={() => void operation.run(() => actions.launchPlan(plan.id, plan.revision, people))}
      >
        Launch reviewed package
      </button>
      <Notice state={operation.state} />
    </>
  );
}
function PackageRecurrence({ plan }: { plan: AssessmentPlan }) {
  const enabled = Boolean(plan.assessments?.some((row) => row.repeat_months));
  const [annual, setAnnual] = useState(
    Boolean(
      plan.assessments?.some((row) => row.instrument_code === "ASP" && row.repeat_months === 12),
    ),
  );
  const actions = useGovernanceActions();
  const operation = useOperation();
  return (
    <details>
      <summary>Prescribed recurring assessment cycles</summary>
      <p>
        Monthly feedback repeats all seven M4/M5 instruments together; monthly development repeats
        the reviewed M2/M3 package. Quarterly PCO follows the recorded baseline. Each new cycle
        requires fresh voluntary participation.
      </p>
      {plan.kind === "onboarding" && (
        <>
          <p>
            For onboarding, only PCO repeats every three months. Create the separate monthly
            development package for its scheduled opening day.
          </p>
          <label className="hci-check">
            <input
              type="checkbox"
              checked={annual}
              onChange={(event) => setAnnual(event.target.checked)}
            />
            Also repeat the optional ASP review annually, where included
          </label>
        </>
      )}
      <p className="hci-helper">
        Monthly packages must use their reviewed opening day. Source retirement or incomplete
        governance pauses that source instead of substituting unreviewed content.
      </p>
      <ul>
        {plan.assessments
          ?.filter((row) => row.next_cycle_at)
          .map((row) => (
            <li key={row.id}>
              {row.instrument_code}: {assessmentDate(row.next_cycle_at!)}
            </li>
          ))}
      </ul>
      <button
        className="hci-button"
        disabled={operation.busy}
        onClick={() =>
          void operation.run(() => actions.repeatPlan(plan.id, plan.revision, !enabled, annual))
        }
      >
        {enabled ? "Stop recurring package cycles" : "Enable prescribed package cycles"}
      </button>
      <Notice state={operation.state} />
    </details>
  );
}
function CopyPackage({ plan }: { plan: AssessmentPlan }) {
  const [title, setTitle] = useState("");
  const [opens, setOpens] = useState("");
  const [closes, setCloses] = useState("");
  const [key] = useState(() => crypto.randomUUID());
  const [created, setCreated] = useState("");
  const actions = useGovernanceActions();
  const operation = useOperation();
  return (
    <details>
      <summary>Reuse this package as an assessment template</summary>
      <p>
        Keep its source versions and session structure in a new draft with a new common window. No
        employee allocations, answers or results are copied. Review the carried-forward consent and
        governance references before launch.
      </p>
      <form
        className="hci-form"
        onSubmit={(event) => {
          event.preventDefault();
          void operation.run(
            () =>
              actions.copyPlan(plan.id, {
                title,
                opens_at: new Date(opens).toISOString(),
                closes_at: new Date(closes).toISOString(),
                request_key: key,
              }),
            (result) => setCreated(result.title),
          );
        }}
      >
        <Field label="New package title">
          <input
            className="hci-input"
            required
            maxLength={200}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <Field label={`New opening (${Intl.DateTimeFormat().resolvedOptions().timeZone})`}>
          <input
            className="hci-input"
            type="datetime-local"
            required
            value={opens}
            onChange={(event) => setOpens(event.target.value)}
          />
        </Field>
        <Field label="New deadline (same displayed timezone)">
          <input
            className="hci-input"
            type="datetime-local"
            required
            value={closes}
            onChange={(event) => setCloses(event.target.value)}
          />
        </Field>
        <button className="hci-button" disabled={operation.busy || Boolean(created)}>
          Create new package from template
        </button>
        <Notice state={operation.state} />
        {created && (
          <p role="status">
            Created draft: {created}. Open it from the package list above to confirm its audience
            and launch.
          </p>
        )}
      </form>
    </details>
  );
}
