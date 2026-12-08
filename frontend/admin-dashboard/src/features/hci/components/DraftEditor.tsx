import { useState } from "react";
import { Field, Notice, QueryRefreshNotice } from "./HostParts";
import { HciAsyncView } from "./parts";
import { SourceFigure } from "./Figure";
import { asStableLoad, useDraft, useHciActions } from "../queries/data";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import type { ContentItem, DraftDefinition, DraftEditorData } from "../model/contracts";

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
            <Field label="Original question ID">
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
                  itemChange({ ...item, kind, choices: [], scale_min: null, scale_max: null });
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
}: {
  instrumentId: string;
  value: string | null;
  label: string;
  onChange: (value: string | null) => void;
  onBusy: (delta: number) => void;
}) {
  const actions = useHciActions();
  const operation = useOperation();
  return (
    <div className="hci-field">
      <label>
        Upload original {label} figure (PNG / JPEG, up to 8 MB)
        <input
          type="file"
          accept="image/png,image/jpeg"
          disabled={operation.busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            void operation.run(
              async () => {
                if (file.size > 8 * 1024 * 1024)
                  throw new Error("Choose an image no larger than 8 MB.");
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
          <SourceFigure key={value} id={value} label={`Original ${label} figure`} />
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
