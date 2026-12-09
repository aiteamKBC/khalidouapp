import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { WorkspaceCatalog } from "./WorkspacePages";
import { AccessBoundary, Field, Notice, Panel } from "./HostParts";
import { HciAsyncView, HciContentStatus, HciEmpty, HciHeading, HciPager } from "./parts";
import { asLoad, paging, useHciActions, useInstruments, useVersions } from "../queries/data";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { useHciSession } from "../queries/HciSession";
import {
  classificationForModule,
  emptySource,
  hasHci,
  moduleOptions,
  versionStateOptions,
  type ModuleCode,
} from "../model/contracts";

export function ContentLibraryPage() {
  const [creating, setCreating] = useState(false);
  const { context } = useHciSession();
  return (
    <>
      <WorkspaceCatalog />
      {hasHci(context.data, "hci.content.manage", true) && (
        <div className="hc-surface">
          <button className="hci-button" onClick={() => setCreating(!creating)}>
            {creating ? "Close new assessment" : "Create an assessment"}
          </button>
          {creating && (
            <Panel title="New instrument">
              <InstrumentForm close={() => setCreating(false)} />
            </Panel>
          )}
        </div>
      )}
    </>
  );
}
function InstrumentForm({ close }: { close: () => void }) {
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [module, setModule] = useState<ModuleCode>("M1");
  const actions = useHciActions();
  const operation = useOperation();
  const navigate = useNavigate();
  const markClean = useUnsavedChanges(Boolean(code || title));
  return (
    <form
      className="hci-form"
      onSubmit={(e) => {
        e.preventDefault();
        void operation.run(
          () =>
            actions.createInstrument({
              code,
              title,
              module,
              classification: classificationForModule[module],
            }),
          (result) => {
            markClean();
            setCode("");
            setTitle("");
            close();
            void navigate({
              to: "/hci/content/instruments/$instrumentId",
              params: { instrumentId: result.id },
            });
          },
        );
      }}
    >
      <Field label="Instrument code">
        <input
          autoFocus
          className="hci-input"
          required
          pattern="[A-Z][A-Z0-9_-]*"
          maxLength={40}
          value={code}
          disabled={operation.busy}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
      </Field>
      <Field label="Instrument title">
        <input
          className="hci-input"
          required
          maxLength={240}
          value={title}
          disabled={operation.busy}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field label="Module">
        <select
          className="hci-input"
          value={module}
          disabled={operation.busy}
          onChange={(e) => setModule(e.target.value as ModuleCode)}
        >
          {moduleOptions.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </Field>
      <p>
        Classification: {classificationForModule[module]}. Fixed by the module’s privacy
        requirements.
      </p>
      <div className="hci-row-actions">
        <button type="submit" className="hci-button hci-button-primary" disabled={operation.busy}>
          Create instrument
        </button>
        <button type="button" className="hci-button" disabled={operation.busy} onClick={close}>
          Cancel
        </button>
      </div>
      <Notice state={operation.state} />
    </form>
  );
}
export function InstrumentPage({ instrumentId }: { instrumentId: string }) {
  return (
    <AccessBoundary capability="hci.content.view">
      <InstrumentBody key={instrumentId} id={instrumentId} />
    </AccessBoundary>
  );
}
function InstrumentBody({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const [label, setLabel] = useState("");
  const query = useVersions(id, { page, page_size: 25 });
  const actions = useHciActions();
  const operation = useOperation();
  const { context } = useHciSession();
  const navigate = useNavigate();
  const canEdit = hasHci(context.data, "hci.content.manage", true);
  return (
    <>
      <Link to="/hci/content" className="hci-back">
        Back to content library
      </Link>
      <HciAsyncView result={asLoad(query)} subject="instrument versions">
        {(result) => (
          <>
            <header className="hci-identity">
              <HciHeading>
                <bdi>{result.meta.instrument.title}</bdi>
              </HciHeading>
              <p>
                <bdi>{result.meta.instrument.code}</bdi> · {result.meta.instrument.module} ·{" "}
                {result.meta.instrument.classification} ·{" "}
                {result.meta.instrument.is_active ? "Active" : "Archived"}
              </p>
            </header>
            {canEdit ? (
              <Panel title="Instrument management">
                <button
                  type="button"
                  className="hci-button"
                  disabled={operation.busy}
                  onClick={() =>
                    void operation.run(() =>
                      actions.setInstrumentStatus(
                        id,
                        !result.meta.instrument.is_active,
                        result.meta.instrument.revision,
                      ),
                    )
                  }
                >
                  {result.meta.instrument.is_active ? "Archive instrument" : "Restore instrument"}
                </button>
                {result.meta.instrument.is_active ? (
                  <form
                    className="hci-inline-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void operation.run(
                        () =>
                          actions.createVersion(id, { label, source: emptySource(), items: [] }),
                        (version) => {
                          setLabel("");
                          void navigate({
                            to: "/hci/content/$versionId",
                            params: { versionId: version.id },
                          });
                        },
                      );
                    }}
                  >
                    <Field label="New version label">
                      <input
                        className="hci-input"
                        required
                        maxLength={80}
                        value={label}
                        disabled={operation.busy}
                        onChange={(e) => setLabel(e.target.value)}
                        placeholder="Use the source edition"
                      />
                    </Field>
                    <button
                      type="submit"
                      className="hci-button hci-button-primary"
                      disabled={operation.busy}
                    >
                      Create draft version
                    </button>
                  </form>
                ) : null}
                <Notice
                  state={operation.state}
                  onReload={() => {
                    operation.reset();
                    void query.refetch();
                  }}
                />
              </Panel>
            ) : null}
            <Panel title="Versions">
              {result.data.length === 0 ? (
                <HciEmpty title="No versions yet" />
              ) : (
                <ul className="hci-rows" aria-label="Versions">
                  {result.data.map((version) => (
                    <li key={version.id} className="hci-row">
                      <div className="hci-row-main">
                        <Link
                          to="/hci/content/$versionId"
                          params={{ versionId: version.id }}
                          className="hci-row-link"
                        >
                          <bdi>{version.label}</bdi>
                        </Link>
                        <HciContentStatus state={version.status} />
                      </div>
                      <p>
                        {version.item_count} questions · Version {version.sequence}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <HciPager label="Version pages" paging={paging(result.meta, page, setPage)} />
          </>
        )}
      </HciAsyncView>
    </>
  );
}
