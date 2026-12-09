import { useState } from "react";
import { useHciSession } from "../queries/HciSession";
import { hasHci } from "../model/contracts";
import type { ActiveCatalog, CatalogConfiguration, CatalogVersion } from "../model/governance";
import {
  useCatalog,
  useCatalogDefaults,
  useCatalogs,
  useGovernanceActions,
} from "../queries/governance";
import { asStableLoad, paging } from "../queries/data";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { AccessBoundary, Field, Notice, Panel } from "./HostParts";
import { HciAsyncView, HciHeading, HciPager } from "./parts";

export function SettingsPage() {
  return (
    <AccessBoundary capability="hci.settings.view">
      <SettingsBody />
    </AccessBoundary>
  );
}
function SettingsBody() {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const defaults = useCatalogDefaults();
  const versions = useCatalogs(page);
  const current = useCatalog(selected);
  return (
    <>
      <HciHeading>Assessment settings</HciHeading>
      <p className="hci-text">
        Review tracks, technology stacks, exam distributions and calendar defaults. Published
        versions are preserved; existing assigned forms keep their original settings.
      </p>
      <Panel title="Configuration versions">
        <HciAsyncView result={asStableLoad(versions)} subject="configuration versions">
          {(value) => (
            <>
              <div className="hci-actions">
                <button className="hci-button" onClick={() => setSelected("")}>
                  Start from current settings
                </button>
                {value.data.map((row) => (
                  <button className="hci-button" key={row.id} onClick={() => setSelected(row.id)}>
                    {row.label} · {row.status}
                  </button>
                ))}
              </div>
              <HciPager paging={paging(value.meta, page, setPage)} label="Page navigation" />
            </>
          )}
        </HciAsyncView>
      </Panel>
      {selected ? (
        <HciAsyncView result={asStableLoad(current)} subject="configuration version">
          {(value) => (
            <ConfigurationEditor
              key={value.id}
              original={value}
              onSaved={() => void current.refetch()}
            />
          )}
        </HciAsyncView>
      ) : (
        <HciAsyncView result={asStableLoad(defaults)} subject="current configuration">
          {(value) => (
            <ConfigurationEditor
              key={value.id ?? "defaults"}
              original={value}
              onSaved={setSelected}
            />
          )}
        </HciAsyncView>
      )}
    </>
  );
}
function ConfigurationEditor({
  original,
  onSaved,
}: {
  original: CatalogVersion | ActiveCatalog;
  onSaved: (id: string) => void;
}) {
  const existing = "label" in original ? original : null;
  const [base, setBase] = useState(existing);
  const [configuration, setConfiguration] = useState<CatalogConfiguration>(() =>
    structuredClone(original.configuration),
  );
  const [label, setLabel] = useState(existing?.label ?? "Assessment configuration");
  const [reference, setReference] = useState("");
  const [trackId, setTrackId] = useState("");
  const [trackLabel, setTrackLabel] = useState("");
  const [stackText, setStackText] = useState<Record<string, string>>({});
  const [reminderDay, setReminderDay] = useState(3);
  const [blueprintIndex, setBlueprintIndex] = useState(0);
  const actions = useGovernanceActions();
  const operation = useOperation();
  const { context } = useHciSession();
  const canEdit = hasHci(context.data, "hci.settings.manage") && (!base || base.status === "draft");
  const dirty =
    JSON.stringify(configuration) !==
      JSON.stringify(base?.configuration ?? original.configuration) ||
    label !== (base?.label ?? "Assessment configuration");
  useUnsavedChanges(dirty && canEdit);
  const change = (edit: (draft: CatalogConfiguration) => void) =>
    setConfiguration((old) => {
      const next = structuredClone(old);
      edit(next);
      return next;
    });
  const blueprint = configuration.blueprints[blueprintIndex];
  return (
    <Panel title={base ? `${base.label} · ${base.status}` : "New configuration draft"}>
      {!base && (
        <p className="hci-helper">
          These are proposals until an authorised reviewer saves and publishes a version. Reading
          this page does not change departments or employee profiles.
        </p>
      )}
      <form
        className="hci-form"
        onInvalidCapture={(event) => {
          let section = (event.target as HTMLElement).closest("details");
          while (section) {
            section.open = true;
            section = section.parentElement?.closest("details") ?? null;
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void operation.run(
            () =>
              base
                ? actions.saveCatalog(base.id, base.revision, label, configuration)
                : actions.createCatalog(label, configuration),
            (value) => {
              setBase(value);
              onSaved(value.id);
            },
          );
        }}
      >
        <fieldset className="hci-settings-fields" disabled={!canEdit || operation.busy}>
          <Field label="Version label">
            <input
              className="hci-input"
              required
              maxLength={160}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </Field>
          <details className="hci-panel">
            <summary>Specializations and stacks</summary>
            <p className="hci-helper">
              Department eligibility remains an explicit separate decision. Activating a track does
              not assign anyone an exam.
            </p>
            {configuration.specializations.map((track, index) => (
              <details className="hci-panel" key={track.id}>
                <summary>
                  {track.label} · {track.active ? "Active" : "Inactive"} · {track.stacks.length}{" "}
                  stacks
                </summary>
                <label className="hci-check">
                  <input
                    type="checkbox"
                    checked={track.active}
                    onChange={(event) =>
                      change((value) => {
                        value.specializations[index].active = event.target.checked;
                      })
                    }
                  />
                  Active specialization
                </label>
                <Field label="Specialization label">
                  <input
                    className="hci-input"
                    required
                    maxLength={160}
                    value={track.label}
                    onChange={(event) =>
                      change((value) => {
                        value.specializations[index].label = event.target.value;
                      })
                    }
                  />
                </Field>
                <p className="hci-helper">Stable ID: {track.id}</p>
                {track.stacks.map((stack, stackIndex) => (
                  <div key={stack.id}>
                    <label className="hci-check">
                      <input
                        type="checkbox"
                        checked={stack.active}
                        onChange={(event) =>
                          change((value) => {
                            value.specializations[index].stacks[stackIndex].active =
                              event.target.checked;
                          })
                        }
                      />
                      {stack.label} ({stack.id})
                    </label>
                    <Field label={`Display label for stack ${stack.id}`}>
                      <input
                        className="hci-input"
                        required
                        maxLength={160}
                        value={stack.label}
                        onChange={(event) =>
                          change((value) => {
                            value.specializations[index].stacks[stackIndex].label =
                              event.target.value;
                          })
                        }
                      />
                    </Field>
                  </div>
                ))}
                <Field label="New technology stack">
                  <input
                    className="hci-input"
                    maxLength={120}
                    value={stackText[track.id] ?? ""}
                    onChange={(event) =>
                      setStackText((old) => ({ ...old, [track.id]: event.target.value }))
                    }
                  />
                </Field>
                <button
                  type="button"
                  className="hci-button"
                  disabled={!stackText[track.id]?.trim() || track.stacks.length >= 80}
                  onClick={() => {
                    const text = stackText[track.id].trim();
                    if (!track.stacks.some((row) => row.id === text)) {
                      change((value) =>
                        value.specializations[index].stacks.push({
                          id: text,
                          label: text,
                          active: true,
                        }),
                      );
                      setStackText((old) => ({ ...old, [track.id]: "" }));
                    }
                  }}
                >
                  Add stack
                </button>
              </details>
            ))}
            <details className="hci-panel">
              <summary>Add a specialization</summary>
              <Field label="New specialization ID">
                <input
                  className="hci-input"
                  maxLength={40}
                  pattern="[a-z][a-z0-9_-]*"
                  value={trackId}
                  onChange={(event) => setTrackId(event.target.value)}
                />
              </Field>
              <Field label="New specialization label">
                <input
                  className="hci-input"
                  maxLength={160}
                  value={trackLabel}
                  onChange={(event) => setTrackLabel(event.target.value)}
                />
              </Field>
              <button
                type="button"
                className="hci-button"
                disabled={
                  !/^[a-z][a-z0-9_-]{0,39}$/.test(trackId) ||
                  !trackLabel.trim() ||
                  configuration.specializations.some((row) => row.id === trackId) ||
                  configuration.specializations.length >= 50
                }
                onClick={() => {
                  change((value) =>
                    value.specializations.push({
                      id: trackId,
                      label: trackLabel.trim(),
                      active: false,
                      stacks: [],
                    }),
                  );
                  setTrackId("");
                  setTrackLabel("");
                }}
              >
                Add inactive specialization
              </button>
            </details>
          </details>
          <details className="hci-panel">
            <summary>Technical examination</summary>
            <Field label="Blueprint">
              <select
                className="hci-input"
                value={blueprintIndex}
                onChange={(event) => setBlueprintIndex(Number(event.target.value))}
              >
                {configuration.blueprints.map((row, index) => (
                  <option key={row.id} value={index}>
                    {row.label}
                  </option>
                ))}
              </select>
            </Field>
            <p className="hci-helper">
              Standard: 60 single-choice questions, 60 minutes, score out of 10. Individual timing
              adjustments are documented at allocation.
            </p>
            <div className="hci-form-fields">
              {Object.entries(blueprint.categories).map(([key, value]) => (
                <Field
                  key={key}
                  label={`${({ fundamentals: "Common software fundamentals", role: "Role-specific knowledge", stack: "Technology stack knowledge", scenarios: "Practical scenarios" } as Record<string, string>)[key]} questions`}
                >
                  <input
                    className="hci-input"
                    type="number"
                    min={1}
                    max={60}
                    required
                    value={value}
                    onChange={(event) =>
                      change((draft) => {
                        draft.blueprints[blueprintIndex].categories[key] = Number(
                          event.target.value,
                        );
                      })
                    }
                  />
                </Field>
              ))}
            </div>
            <p role="status">
              Category total: {Object.values(blueprint.categories).reduce((a, b) => a + b, 0)} /60
            </p>
            {Object.entries(blueprint.levels).map(([level, values]) => (
              <details className="hci-panel" key={level}>
                <summary>
                  {
                    (
                      {
                        junior: "Junior",
                        mid: "Mid-level",
                        senior: "Senior",
                        lead: "Lead",
                      } as Record<string, string>
                    )[level]
                  }
                  : {values.easy} easy · {values.medium} medium · {values.hard} hard
                </summary>
                <div className="hci-form-fields">
                  {Object.entries(values).map(([difficulty, value]) => (
                    <Field key={difficulty} label={`${level} ${difficulty}`}>
                      <input
                        className="hci-input"
                        required
                        type="number"
                        min={0}
                        max={60}
                        value={value}
                        onChange={(event) =>
                          change((draft) => {
                            draft.blueprints[blueprintIndex].levels[level][difficulty] = Number(
                              event.target.value,
                            );
                          })
                        }
                      />
                    </Field>
                  ))}
                </div>
                <p>Total: {Object.values(values).reduce((a, b) => a + b, 0)} /60</p>
              </details>
            ))}
          </details>
          <details className="hci-panel">
            <summary>Calendar defaults</summary>
            <details className="hci-panel">
              <summary>Individual assessment reminders</summary>
              <p>
                Reminder days before the personal deadline:{" "}
                {configuration.scheduling.reminder_days.join(", ") || "None"}. Notifications stay
                inside the application and contain no assessment results.
              </p>
              <div className="hci-actions">
                {configuration.scheduling.reminder_days.map((day) => (
                  <button
                    key={day}
                    type="button"
                    className="hci-button"
                    onClick={() =>
                      change((value) => {
                        value.scheduling.reminder_days = value.scheduling.reminder_days.filter(
                          (item) => item !== day,
                        );
                      })
                    }
                  >
                    Remove {day}-day reminder
                  </button>
                ))}
              </div>
              <Field label="New reminder (days before deadline)">
                <input
                  className="hci-input"
                  type="number"
                  min={1}
                  max={configuration.scheduling.completion_days}
                  value={reminderDay}
                  onChange={(event) => setReminderDay(Number(event.target.value))}
                />
              </Field>
              <button
                type="button"
                className="hci-button"
                disabled={
                  reminderDay < 1 ||
                  reminderDay > configuration.scheduling.completion_days ||
                  configuration.scheduling.reminder_days.length >= 7 ||
                  configuration.scheduling.reminder_days.includes(reminderDay)
                }
                onClick={() =>
                  change((value) => {
                    value.scheduling.reminder_days.push(reminderDay);
                    value.scheduling.reminder_days.sort((a, b) => b - a);
                  })
                }
              >
                Add reviewed reminder
              </button>
            </details>
            <div className="hci-form-fields">
              <Field label="Scheduling timezone">
                <input
                  className="hci-input"
                  required
                  maxLength={80}
                  value={configuration.scheduling.timezone}
                  onChange={(event) =>
                    change((value) => {
                      value.scheduling.timezone = event.target.value;
                    })
                  }
                />
              </Field>
              <Field label="Completion window (calendar days)">
                <input
                  className="hci-input"
                  type="number"
                  min={1}
                  max={31}
                  required
                  value={configuration.scheduling.completion_days}
                  onChange={(event) =>
                    change((value) => {
                      value.scheduling.completion_days = Number(event.target.value);
                    })
                  }
                />
              </Field>
              <Field label="Monthly organisational feedback day">
                <input
                  className="hci-input"
                  type="number"
                  min={1}
                  max={28}
                  required
                  value={configuration.scheduling.monthly_organisation_day}
                  onChange={(event) =>
                    change((value) => {
                      value.scheduling.monthly_organisation_day = Number(event.target.value);
                    })
                  }
                />
              </Field>
              <Field label="Monthly development day">
                <input
                  className="hci-input"
                  type="number"
                  min={1}
                  max={28}
                  required
                  value={configuration.scheduling.monthly_development_day}
                  onChange={(event) =>
                    change((value) => {
                      value.scheduling.monthly_development_day = Number(event.target.value);
                    })
                  }
                />
              </Field>
            </div>
          </details>
          {canEdit && (
            <button className="hci-button" disabled={operation.busy}>
              Save configuration draft
            </button>
          )}
        </fieldset>
        <Notice
          state={dirty && operation.state.status === "saved" ? { status: "idle" } : operation.state}
        />
      </form>
      {base?.status === "draft" && canEdit && (
        <form
          className="hci-form"
          onSubmit={(event) => {
            event.preventDefault();
            void operation.run(
              () => actions.publishCatalog(base.id, base.revision, reference),
              (value) => setBase(value),
            );
          }}
        >
          <Field label="Configuration approval reference">
            <input
              className="hci-input"
              required
              maxLength={1000}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </Field>
          <button className="hci-button" disabled={operation.busy || dirty}>
            Publish reviewed configuration
          </button>
          <p className="hci-helper">
            Save edits first. This records your configuration decision; it does not certify
            scientific validation.
          </p>
        </form>
      )}
      {base?.status === "published" && hasHci(context.data, "hci.settings.manage") && (
        <button
          className="hci-button"
          onClick={() => {
            setBase(null);
            setLabel(`${base.label} next`.slice(0, 160));
          }}
        >
          Create next draft from this version
        </button>
      )}
    </Panel>
  );
}
