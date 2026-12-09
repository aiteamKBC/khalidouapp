import { useState } from "react";
import { Field, Notice, QueryRefreshNotice } from "./HostParts";
import { HciAsyncView } from "./parts";
import { SourceFigure, SourceAudio } from "./Figure";
import { asStableLoad, useDraft, useHciActions } from "../queries/data";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import {
  hasHci,
  seniorityOptions,
  type ContentItem,
  type DraftDefinition,
  type DraftEditorData,
} from "../model/contracts";
import { useCatalogOptions } from "../queries/governance";
import { useHciSession } from "../queries/HciSession";
import { DepartmentPicker } from "./DepartmentPicker";

export function DraftEditor({
  id,
  instrumentId,
  close,
}: {
  id: string;
  instrumentId: string;
  close: () => void;
}) {
  const query = useDraft(id, true);
  return (
    <>
      <QueryRefreshNotice query={query} subject="draft editor" />
      <HciAsyncView result={asStableLoad(query)} subject="draft editor">
        {(draft) => (
          <DraftForm
            key={draft.id}
            original={draft}
            instrumentId={instrumentId}
            close={close}
            reload={() => {
              close();
            }}
          />
        )}
      </HciAsyncView>
    </>
  );
}
function blankItem(): ContentItem {
  return {
    original_id: "",
    prompt: "",
    kind: "free_text",
    dimension: null,
    choices: [],
    scale_min: null,
    scale_max: null,
    stimulus_asset_id: null,
    media_required: false,
    source_note: "",
  };
}
function DraftForm({
  original,
  instrumentId,
  close,
  reload,
}: {
  original: DraftEditorData;
  instrumentId: string;
  close: () => void;
  reload: () => void;
}) {
  const [draft, setDraft] = useState<DraftDefinition>(() => ({
    label: original.label,
    source: structuredClone(original.source),
    items: structuredClone(original.items),
  }));
  const [dirty, setDirty] = useState(false);
  const [baseRevision] = useState(original.revision);
  const [index, setIndex] = useState(0);
  const [uploadCount, setUploadCount] = useState(0);
  const { context } = useHciSession();
  const [questionDepartment, setQuestionDepartment] = useState({ id: "", name: "" });
  const [departmentNames, setDepartmentNames] = useState<Record<string, string>>(() =>
    Object.fromEntries((original.departments ?? []).map((row) => [row.id, row.name])),
  );
  const catalog = useCatalogOptions(
    "hci.content.view",
    draft.source.bank_type === "expanded_technical",
  );
  const actions = useHciActions();
  const operation = useOperation();
  useUnsavedChanges(dirty);
  const busy = operation.busy || uploadCount > 0;
  function update(next: DraftDefinition) {
    setDraft(next);
    setDirty(true);
    operation.reset();
  }
  function itemChange(next: ContentItem) {
    update({
      ...draft,
      items: draft.items.map((item, position) => (position === index ? next : item)),
    });
  }
  const item = draft.items[index];
  return (
    <form
      className="hci-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy)
          void operation.run(
            () =>
              actions.saveVersion(original.id, {
                ...draft,
                source: {
                  ...draft.source,
                  scientific_references: draft.source.scientific_references.filter(
                    (reference) => reference.trim().length > 0,
                  ),
                },
                expected_revision: baseRevision,
              }),
            () => {
              setDirty(false);
              close();
            },
          );
      }}
    >
      <p className="hci-text">
        Copy the original wording, IDs, response options and scale bounds. Saving a draft resets its
        restricted scoring review.
      </p>
      <fieldset disabled={busy}>
        <legend>Source record</legend>
        <Field label="Source bank type">
          <select
            className="hci-input"
            value={draft.source.bank_type ?? "original"}
            onChange={(event) =>
              update({
                ...draft,
                source: {
                  ...draft.source,
                  bank_type: event.target.value as "original" | "expanded_technical",
                },
              })
            }
          >
            <option value="original">Original scientific instrument / role form</option>
            <option value="expanded_technical">Additional expanded software technical bank</option>
          </select>
        </Field>
        <p className="hci-helper">
          Keep the original TEC source separate from expanded technical questions. Selecting a bank
          type does not validate, publish or automatically assign it.
        </p>
        <Field label="Version label">
          <input
            className="hci-input"
            required
            maxLength={80}
            value={draft.label}
            onChange={(e) => update({ ...draft, label: e.target.value })}
          />
        </Field>
        <Field label="Original document name">
          <input
            className="hci-input"
            maxLength={500}
            value={draft.source.document_name}
            onChange={(e) =>
              update({ ...draft, source: { ...draft.source, document_name: e.target.value } })
            }
          />
        </Field>
        <Field label="Original folder and document path">
          <input
            className="hci-input"
            maxLength={1600}
            value={draft.source.document_path}
            onChange={(e) =>
              update({ ...draft, source: { ...draft.source, document_path: e.target.value } })
            }
          />
        </Field>
        <Field label="Source edition / version">
          <input
            className="hci-input"
            maxLength={120}
            value={draft.source.source_version}
            onChange={(e) =>
              update({ ...draft, source: { ...draft.source, source_version: e.target.value } })
            }
          />
        </Field>
        <Field label="Original document SHA-256">
          <input
            className="hci-input"
            pattern="[a-f0-9]{64}"
            maxLength={64}
            value={draft.source.sha256 ?? ""}
            onChange={(e) =>
              update({ ...draft, source: { ...draft.source, sha256: e.target.value || null } })
            }
          />
        </Field>
        <Field label="Scientific references (one per line)">
          <textarea
            className="hci-input"
            value={draft.source.scientific_references.join("\n")}
            onChange={(e) =>
              update({
                ...draft,
                source: { ...draft.source, scientific_references: e.target.value.split("\n") },
              })
            }
          />
        </Field>
        <Field label="Original instructions">
          <textarea
            className="hci-input"
            maxLength={20000}
            value={draft.source.instructions}
            onChange={(e) =>
              update({ ...draft, source: { ...draft.source, instructions: e.target.value } })
            }
          />
        </Field>
        <Field label="Validation and limitations note">
          <textarea
            className="hci-input"
            maxLength={4000}
            value={draft.source.validation_note}
            onChange={(e) =>
              update({ ...draft, source: { ...draft.source, validation_note: e.target.value } })
            }
          />
        </Field>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Original questions ({draft.items.length})</legend>
        {draft.items.length ? (
          <div className="hci-row-actions">
            <button
              type="button"
              className="hci-button"
              disabled={index === 0}
              onClick={() => setIndex(index - 1)}
            >
              Previous question
            </button>
            <span>
              Question {index + 1} of {draft.items.length}
            </span>
            <button
              type="button"
              className="hci-button"
              disabled={index === draft.items.length - 1}
              onClick={() => setIndex(index + 1)}
            >
              Next question
            </button>
          </div>
        ) : (
          <p>No questions added yet.</p>
        )}
        {item ? (
          <div className="hci-editor-item" key={index}>
            <Field
              label={
                item.original_id.startsWith("source-task:")
                  ? "Source task application ID"
                  : "Original question ID"
              }
            >
              <input
                className="hci-input"
                required
                maxLength={120}
                value={item.original_id}
                onChange={(e) => itemChange({ ...item, original_id: e.target.value })}
              />
            </Field>
            <Field label="Original question wording">
              <textarea
                className="hci-input"
                maxLength={8000}
                value={item.prompt}
                onChange={(e) => itemChange({ ...item, prompt: e.target.value })}
              />
            </Field>
            <Field label="Response format">
              <select
                className="hci-input"
                value={item.kind}
                onChange={(e) => {
                  const kind = e.target.value as ContentItem["kind"];
                  if (
                    (item.choices.length || item.scale_min !== null) &&
                    !window.confirm(
                      "Changing format removes this question’s existing choices or scale bounds. Continue?",
                    )
                  )
                    return;
                  itemChange({
                    ...item,
                    kind,
                    choices: [],
                    scale_min: null,
                    scale_max: null,
                    response_format: "text",
                  });
                }}
              >
                <option value="free_text">Written response</option>
                <option value="single_choice">Single choice</option>
                <option value="numeric_entry">Exact numerical response</option>
                <option value="scale">Scale</option>
              </select>
            </Field>
            <Field label="Source dimension">
              <input
                className="hci-input"
                maxLength={240}
                value={item.dimension ?? ""}
                onChange={(e) => itemChange({ ...item, dimension: e.target.value || null })}
              />
            </Field>
            <details className="hci-panel">
              <summary>Source language, stimulus and response media</summary>
              <Field label="Approved original Arabic question wording (optional)">
                <textarea
                  className="hci-input"
                  lang="ar"
                  dir="rtl"
                  maxLength={8000}
                  value={item.prompt_ar ?? ""}
                  onChange={(event) => itemChange({ ...item, prompt_ar: event.target.value })}
                />
              </Field>
              <Field label="Original reading / English stimulus">
                <textarea
                  className="hci-input"
                  dir="ltr"
                  maxLength={8000}
                  value={item.stimulus_text ?? ""}
                  onChange={(event) => itemChange({ ...item, stimulus_text: event.target.value })}
                />
              </Field>
              <Field label="Stimulus language">
                <select
                  className="hci-input"
                  value={item.stimulus_language ?? "en"}
                  onChange={(event) =>
                    itemChange({ ...item, stimulus_language: event.target.value as "en" | "ar" })
                  }
                >
                  <option value="en">English (LTR)</option>
                  <option value="ar">Arabic (RTL)</option>
                </select>
              </Field>
              {item.kind === "free_text" && (
                <Field label="Human-marked response entry">
                  <select
                    className="hci-input"
                    value={item.response_format ?? "text"}
                    onChange={(event) =>
                      itemChange({
                        ...item,
                        response_format: event.target.value as ContentItem["response_format"],
                      })
                    }
                  >
                    <option value="text">Written response</option>
                    <option value="speaking_audio">Speaking audio upload (WAV)</option>
                    <option value="work_sample">Work sample upload (UTF-8 text)</option>
                  </select>
                </Field>
              )}
              <label className="hci-check">
                <input
                  type="checkbox"
                  checked={item.audio_required ?? false}
                  onChange={(event) =>
                    itemChange({ ...item, audio_required: event.target.checked })
                  }
                />
                This source question requires listening audio
              </label>
              <AssetField
                instrumentId={instrumentId}
                value={item.audio_asset_id ?? null}
                media="audio"
                label="listening question"
                onBusy={(delta) => setUploadCount((count) => count + delta)}
                onChange={(value) => itemChange({ ...item, audio_asset_id: value })}
              />
              <Field label="Original listening transcript (kept out of the normal exam payload)">
                <textarea
                  className="hci-input"
                  maxLength={20000}
                  value={item.audio_transcript ?? ""}
                  onChange={(event) =>
                    itemChange({ ...item, audio_transcript: event.target.value })
                  }
                />
              </Field>
              <label className="hci-check">
                <input
                  type="checkbox"
                  checked={item.transcript_accessible ?? false}
                  onChange={(event) =>
                    itemChange({ ...item, transcript_accessible: event.target.checked })
                  }
                />
                Permit the transcript only for assignments with a documented accessibility
                adjustment
              </label>
            </details>
            <details className="hci-panel">
              <summary>Question-bank metadata and review provenance</summary>
              <label className="hci-check">
                <input
                  type="checkbox"
                  checked={item.is_active ?? true}
                  onChange={(event) => itemChange({ ...item, is_active: event.target.checked })}
                />
                Active in new forms from this source version
              </label>
              <p className="hci-helper">
                Approval and publication follow the immutable source version above. Retiring an
                expanded-bank item affects new forms only; assigned forms remain unchanged. Original
                scientific forms must remain complete.
              </p>
              <fieldset>
                <legend>Reviewed seniority eligibility</legend>
                {seniorityOptions.map((option) => (
                  <label className="hci-check" key={option.value}>
                    <input
                      type="checkbox"
                      checked={(
                        item.seniority_levels ?? ["junior", "mid", "senior", "lead"]
                      ).includes(option.value)}
                      onChange={(event) => {
                        const current = item.seniority_levels ?? [
                          "junior",
                          "mid",
                          "senior",
                          "lead",
                        ];
                        itemChange({
                          ...item,
                          seniority_levels: event.target.checked
                            ? [...current, option.value]
                            : current.filter((value) => value !== option.value),
                        });
                      }}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
              <p className="hci-helper">
                Department restrictions: an empty list inherits the explicitly configured department
                policy. These restrictions never grant technical eligibility by themselves.
              </p>
              <ul>
                {(item.department_ids ?? []).map((id) => (
                  <li key={id}>
                    {departmentNames[id] ?? "Previously selected department"}
                    <button
                      className="hci-button"
                      type="button"
                      onClick={() =>
                        itemChange({
                          ...item,
                          department_ids: item.department_ids?.filter((value) => value !== id),
                        })
                      }
                    >
                      Remove department restriction
                    </button>
                  </li>
                ))}
              </ul>
              {hasHci(context.data, "hci.departments.view") && (
                <>
                  <DepartmentPicker
                    value={questionDepartment.id}
                    name={questionDepartment.name}
                    activeOnly
                    onChange={(id, name) => setQuestionDepartment({ id, name })}
                  />
                  <button
                    className="hci-button"
                    type="button"
                    disabled={
                      !questionDepartment.id ||
                      (item.department_ids?.length ?? 0) >= 10 ||
                      item.department_ids?.includes(questionDepartment.id)
                    }
                    onClick={() => {
                      itemChange({
                        ...item,
                        department_ids: [...(item.department_ids ?? []), questionDepartment.id],
                      });
                      setDepartmentNames((old) => ({
                        ...old,
                        [questionDepartment.id]: questionDepartment.name,
                      }));
                    }}
                  >
                    Restrict question to this department
                  </button>
                </>
              )}
              <Field label="Original question version">
                <input
                  className="hci-input"
                  maxLength={80}
                  value={item.item_version ?? ""}
                  onChange={(event) => itemChange({ ...item, item_version: event.target.value })}
                />
              </Field>
              <Field label="Source topic">
                <input
                  className="hci-input"
                  maxLength={240}
                  value={item.topic ?? ""}
                  onChange={(event) => itemChange({ ...item, topic: event.target.value })}
                />
              </Field>
              <Field label="Source competency">
                <input
                  className="hci-input"
                  maxLength={240}
                  value={item.competency ?? ""}
                  onChange={(event) => itemChange({ ...item, competency: event.target.value })}
                />
              </Field>
              <Field label="Actual item validation stage">
                <select
                  className="hci-input"
                  value={item.validation_status ?? "draft"}
                  onChange={(event) =>
                    itemChange({ ...item, validation_status: event.target.value })
                  }
                >
                  {["draft", "expert_reviewed", "pilot", "validated"].map((value) => (
                    <option key={value} value={value}>
                      {value.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Actual reviewer / validation evidence reference">
                <input
                  className="hci-input"
                  required={Boolean(item.validation_status && item.validation_status !== "draft")}
                  maxLength={1000}
                  value={item.reviewer_reference ?? ""}
                  onChange={(event) =>
                    itemChange({ ...item, reviewer_reference: event.target.value })
                  }
                />
              </Field>
              {draft.source.bank_type === "expanded_technical" && (
                <>
                  <Field label="Technical category">
                    <select
                      className="hci-input"
                      required
                      value={item.category ?? ""}
                      onChange={(event) => itemChange({ ...item, category: event.target.value })}
                    >
                      <option value="">Choose a source category</option>
                      {["fundamentals", "role", "stack", "scenarios"].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Intended question difficulty">
                    <select
                      className="hci-input"
                      required
                      value={item.difficulty ?? ""}
                      onChange={(event) => itemChange({ ...item, difficulty: event.target.value })}
                    >
                      <option value="">Choose a source difficulty</option>
                      {["easy", "medium", "hard"].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Configured technical specialization">
                    <select
                      className="hci-input"
                      required
                      value={item.specialization ?? ""}
                      onChange={(event) =>
                        itemChange({ ...item, specialization: event.target.value, stack: null })
                      }
                    >
                      <option value="">Choose a specialization</option>
                      {catalog.data?.configuration.specializations.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Configured technology stack">
                    <select
                      className="hci-input"
                      required
                      value={item.stack ?? ""}
                      onChange={(event) => itemChange({ ...item, stack: event.target.value })}
                    >
                      <option value="">Choose a stack</option>
                      {catalog.data?.configuration.specializations
                        .find((row) => row.id === item.specialization)
                        ?.stacks.filter((row) => row.active)
                        .map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.label}
                          </option>
                        ))}
                    </select>
                  </Field>
                  <p className="hci-helper">
                    Intended difficulty is an author/reviewer label, not empirical calibration.
                    Record actual pilot and item-analysis evidence separately.
                  </p>
                </>
              )}
            </details>
            {item.kind === "scale" ? (
              <div className="hci-form-fields">
                <Field label="Original lower bound">
                  <input
                    className="hci-input"
                    type="number"
                    required
                    min={-1000}
                    max={1000}
                    value={item.scale_min ?? ""}
                    onChange={(e) =>
                      itemChange({
                        ...item,
                        scale_min: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </Field>
                <Field label="Original upper bound">
                  <input
                    className="hci-input"
                    type="number"
                    required
                    min={-1000}
                    max={1000}
                    value={item.scale_max ?? ""}
                    onChange={(e) =>
                      itemChange({
                        ...item,
                        scale_max: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>
            ) : null}
            {item.kind === "single_choice" ? (
              <fieldset>
                <legend>Original choices</legend>
                {item.choices.map((choice, choiceIndex) => (
                  <div className="hci-editor-item" key={choiceIndex}>
                    <Field label={`Choice ${choiceIndex + 1} ID`}>
                      <input
                        required
                        className="hci-input"
                        maxLength={120}
                        value={choice.id}
                        onChange={(e) =>
                          itemChange({
                            ...item,
                            choices: item.choices.map((row, position) =>
                              position === choiceIndex ? { ...row, id: e.target.value } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label={`Choice ${choiceIndex + 1} wording`}>
                      <textarea
                        className="hci-input"
                        maxLength={2000}
                        value={choice.text}
                        onChange={(e) =>
                          itemChange({
                            ...item,
                            choices: item.choices.map((row, position) =>
                              position === choiceIndex ? { ...row, text: e.target.value } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label={`Choice ${choiceIndex + 1} approved Arabic wording`}>
                      <textarea
                        className="hci-input"
                        lang="ar"
                        dir="rtl"
                        maxLength={2000}
                        value={choice.text_ar ?? ""}
                        onChange={(event) =>
                          itemChange({
                            ...item,
                            choices: item.choices.map((row, position) =>
                              position === choiceIndex
                                ? { ...row, text_ar: event.target.value }
                                : row,
                            ),
                          })
                        }
                      />
                    </Field>
                    <AssetField
                      instrumentId={instrumentId}
                      value={choice.stimulus_asset_id}
                      label={`choice ${choiceIndex + 1}`}
                      onBusy={(delta) => setUploadCount((count) => count + delta)}
                      onChange={(value) =>
                        itemChange({
                          ...item,
                          choices: item.choices.map((row, position) =>
                            position === choiceIndex ? { ...row, stimulus_asset_id: value } : row,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="hci-button"
                      onClick={() =>
                        itemChange({
                          ...item,
                          choices: item.choices.filter((_, position) => position !== choiceIndex),
                        })
                      }
                    >
                      Remove choice {choiceIndex + 1}
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="hci-button"
                  disabled={item.choices.length >= 20}
                  onClick={() =>
                    itemChange({
                      ...item,
                      choices: [...item.choices, { id: "", text: "", stimulus_asset_id: null }],
                    })
                  }
                >
                  Add source choice
                </button>
              </fieldset>
            ) : null}
            <label className="hci-check">
              <input
                type="checkbox"
                checked={item.media_required}
                onChange={(e) => itemChange({ ...item, media_required: e.target.checked })}
              />
              <span>The original question requires a source figure</span>
            </label>
            <AssetField
              instrumentId={instrumentId}
              value={item.stimulus_asset_id}
              label="question"
              onBusy={(delta) => setUploadCount((count) => count + delta)}
              onChange={(value) => itemChange({ ...item, stimulus_asset_id: value })}
            />
            <Field label="Source note">
              <textarea
                className="hci-input"
                maxLength={2000}
                value={item.source_note}
                onChange={(e) => itemChange({ ...item, source_note: e.target.value })}
              />
            </Field>
            <button
              type="button"
              className="hci-button"
              onClick={() => {
                if (window.confirm("Remove this question from the draft?")) {
                  update({
                    ...draft,
                    items: draft.items.filter((_, position) => position !== index),
                  });
                  setIndex(Math.max(0, index - 1));
                }
              }}
            >
              Remove this question
            </button>
          </div>
        ) : null}
        <button
          type="button"
          className="hci-button"
          disabled={draft.items.length >= 400}
          onClick={() => {
            update({ ...draft, items: [...draft.items, blankItem()] });
            setIndex(draft.items.length);
          }}
        >
          Add original question
        </button>
      </fieldset>
      <div className="hci-row-actions">
        <button type="submit" className="hci-button hci-button-primary" disabled={busy}>
          Save draft
        </button>
        <button
          type="button"
          className="hci-button"
          disabled={busy}
          onClick={() => {
            if (!dirty || window.confirm("Discard your unsaved changes?")) close();
          }}
        >
          Close editor
        </button>
      </div>
      <Notice
        state={operation.state}
        onReload={() => {
          if (!dirty || window.confirm("Discard your unsaved changes and reload?")) reload();
        }}
      />
    </form>
  );
}
function AssetField({
  instrumentId,
  value,
  label,
  onChange,
  onBusy,
  media = "figure",
}: {
  instrumentId: string;
  value: string | null;
  label: string;
  onChange: (value: string | null) => void;
  onBusy: (delta: number) => void;
  media?: "figure" | "audio";
}) {
  const actions = useHciActions();
  const operation = useOperation();
  return (
    <div className="hci-field">
      <label>
        Upload original {label} {media} ({media === "audio" ? "PCM WAV" : "PNG / JPEG"}, up to 8 MB)
        <input
          type="file"
          accept={media === "audio" ? ".wav,audio/wav" : "image/png,image/jpeg"}
          disabled={operation.busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            void operation.run(
              async () => {
                if (file.size > 8 * 1024 * 1024)
                  throw new Error("Choose source media no larger than 8 MB.");
                onBusy(1);
                try {
                  return await actions.uploadAsset(instrumentId, file);
                } finally {
                  onBusy(-1);
                }
              },
              (asset) => onChange(asset.id),
            );
          }}
        />
      </label>
      {value ? (
        <>
          <p>
            Attached source asset: <bdi>{value}</bdi>
          </p>
          {media === "audio" ? (
            <SourceAudio key={value} id={value} label={`Original ${label} audio`} />
          ) : (
            <SourceFigure key={value} id={value} label={`Original ${label} figure`} />
          )}
          <button
            className="hci-button"
            type="button"
            disabled={operation.busy}
            onClick={() => onChange(null)}
          >
            Detach figure from draft
          </button>
        </>
      ) : (
        <p className="hci-text">No source figure attached.</p>
      )}
      <Notice state={operation.state} />
    </div>
  );
}
