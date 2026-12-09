import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ContentVersionDetail } from "./ContentVersionDetail";
import { DraftEditor } from "./DraftEditor";
import { SourceFigure, SourceAudio } from "./Figure";
import { AccessBoundary, Field, Notice, QueryRefreshNotice } from "./HostParts";
import { asStableLoad, paging, useHciActions, useQuestions, useVersion } from "../queries/data";
import { useOperation } from "../queries/forms";
import { useHciSession } from "../queries/HciSession";
import {
  hasHci,
  type ContentItem,
  type ContentVersion,
  type HciPage,
  type Instrument,
} from "../model/contracts";
import { HciAsyncView } from "./parts";
import { SourceScoringSetup } from "./SourceScoringSetup";
import { AnswerKeyEditor } from "./AnswerKeyEditor";
import { ValidationPanel, CoveragePanel } from "./ValidationPanel";

export function ContentVersionPage({ versionId }: { versionId: string }) {
  return (
    <AccessBoundary capability="hci.content.view">
      <VersionBody key={versionId} id={versionId} />
    </AccessBoundary>
  );
}
function VersionBody({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const version = useVersion(id);
  const questions = useQuestions(id, { page, page_size: 10 });
  const loadedVersion = asStableLoad(version);
  const loadedQuestions = asStableLoad(questions);
  if (loadedVersion.status !== "ready")
    return (
      <HciAsyncView result={loadedVersion} subject="content version">
        {() => null}
      </HciAsyncView>
    );
  if (loadedQuestions.status !== "ready")
    return (
      <HciAsyncView result={loadedQuestions} subject="questions">
        {() => null}
      </HciAsyncView>
    );
  return (
    <>
      <QueryRefreshNotice query={version} subject="content version" />
      <QueryRefreshNotice query={questions} subject="questions" />
      <VersionView
        version={loadedVersion.data}
        questions={loadedQuestions.data}
        page={page}
        setPage={setPage}
        reload={() => {
          void version.refetch();
          void questions.refetch();
        }}
      />
      <SourceScoringSetup version={loadedVersion.data} />
      <AnswerKeyEditor versionId={id} />
      <ValidationPanel versionId={id} />
      {loadedVersion.data.source.bank_type === "expanded_technical" && (
        <CoveragePanel versionId={id} />
      )}
    </>
  );
}
function VersionView({
  version,
  questions,
  page,
  setPage,
  reload,
}: {
  version: ContentVersion & { instrument: Instrument };
  questions: HciPage<ContentItem, { revision: number }>;
  page: number;
  setPage: (value: number) => void;
  reload: () => void;
}) {
  const { context } = useHciSession();
  const actions = useHciActions();
  const operation = useOperation();
  const navigate = useNavigate();
  const [editorOpen, setEditorOpen] = useState(false);
  const [assessorOpen, setAssessorOpen] = useState(false);
  const [sourceReview, setSourceReview] = useState<number | null>(null);
  const [rightsReview, setRightsReview] = useState<number | null>(null);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [cloneLabel, setCloneLabel] = useState("");
  const canManage = hasHci(context.data, "hci.content.manage", true);
  const canPublish = hasHci(context.data, "hci.content.publish", true);
  const canAssessor = hasHci(context.data, "hci.assessor.view");
  const canUpload = hasHci(context.data, "hci.assessor.manage", true);
  const matchingPreview = questions.meta.revision === version.revision;
  const locked = operation.busy || editorOpen || !matchingPreview;
  const source = version.source;
  const ordinary = {
    version: {
      id: version.id,
      instrumentTitle: version.instrument.title,
      versionLabel: version.label,
      state: version.status,
      module: version.instrument.module,
      classification: version.instrument.classification,
    },
    provenance: [
      { label: "Original document", value: source.document_name || "Not recorded" },
      { label: "Original path", value: source.document_path || "Not recorded" },
      { label: "Source version", value: source.source_version || "Not recorded" },
      { label: "Original SHA-256", value: source.sha256 || "Not recorded" },
      {
        label: "Scientific references",
        value: source.scientific_references.join("\n") || "Not recorded",
      },
      {
        label: "Validation and limitations",
        value: source.validation_note || "No validation claim recorded",
      },
      ...(version.approval_reference
        ? [{ label: "Approval reference", value: version.approval_reference }]
        : []),
      ...(version.content_sha256
        ? [{ label: "Published content SHA-256", value: version.content_sha256 }]
        : []),
    ],
    questions: questions.data.map((item, index) => ({
      id: item.original_id,
      originalId: item.original_id,
      position: (page - 1) * 10 + index + 1,
      text: item.prompt,
      typeLabel:
        item.kind === "scale"
          ? `Scale ${item.scale_min}–${item.scale_max}`
          : item.kind === "single_choice"
            ? "Single choice"
            : "Written response",
    })),
  };
  return (
    <>
      <Link
        to="/hci/content/instruments/$instrumentId"
        params={{ instrumentId: version.instrument_id }}
        className="hci-back"
      >
        All versions of this instrument
      </Link>
      {source.instructions ? (
        <details className="hci-panel">
          <summary>Original instructions</summary>
          <p className="hci-source-text">
            <bdi>{source.instructions}</bdi>
          </p>
        </details>
      ) : null}
      {!matchingPreview ? (
        <div className="hci-alert" role="alert">
          <div>
            <p>
              This content changed while you were reading it. Refresh the preview before reviewing
              this version.
            </p>
            <button type="button" className="hci-button" onClick={reload}>
              Refresh content preview
            </button>
          </div>
        </div>
      ) : null}
      <ContentVersionDetail
        backLink={(props) => <Link to="/hci/content" {...props} />}
        result={{ status: "ready", data: ordinary }}
        questionsPaging={{
          ...paging(questions.meta, page, setPage),
          hasNext: !editorOpen && page < questions.meta.total_pages,
          hasPrevious: !editorOpen && page > 1,
        }}
        renderQuestion={(row) => {
          const item = questions.data.find((question) => question.original_id === row.originalId);
          return item ? <QuestionDetails item={item} /> : null;
        }}
        sourceReview={{
          acknowledged:
            sourceReview === version.revision ||
            (version.status === "published" && Boolean(version.approval_reference)),
          onChange:
            canPublish &&
            (version.status === "in_review" || version.status === "approved") &&
            matchingPreview
              ? (value) => setSourceReview(value ? version.revision : null)
              : undefined,
        }}
        stateActions={
          <>
            {canManage && version.status === "draft" ? (
              <button
                type="button"
                className="hci-button hci-button-primary"
                disabled={locked}
                onClick={() =>
                  void operation.run(() =>
                    actions.changeVersionState(version.id, "submit", version.revision),
                  )
                }
              >
                Submit for review
              </button>
            ) : null}
            {canPublish && (version.status === "in_review" || version.status === "approved") ? (
              <>
                <button
                  type="button"
                  className="hci-button"
                  disabled={locked}
                  onClick={() =>
                    void operation.run(() =>
                      actions.changeVersionState(version.id, "return", version.revision, note),
                    )
                  }
                >
                  Return to draft
                </button>
                <form
                  className="hci-form hci-review-fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void operation.run(() =>
                      actions.publishVersion(version.id, {
                        expected_revision: version.revision,
                        source_fidelity_confirmed: sourceReview === version.revision,
                        rights_confirmed: rightsReview === version.revision,
                        approval_reference: reference,
                        review_note: note,
                      }),
                    );
                  }}
                >
                  <label className="hci-check">
                    <input
                      type="checkbox"
                      required
                      checked={rightsReview === version.revision}
                      disabled={locked}
                      onChange={(e) => setRightsReview(e.target.checked ? version.revision : null)}
                    />
                    <span>I have confirmed the organisation’s rights to use this source.</span>
                  </label>
                  <Field label="Approval reference">
                    <input
                      className="hci-input"
                      required
                      maxLength={1000}
                      value={reference}
                      disabled={locked}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </Field>
                  <Field label="Review note">
                    <textarea
                      className="hci-input"
                      maxLength={4000}
                      value={note}
                      disabled={locked}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </Field>
                  <button
                    type="submit"
                    className="hci-button hci-button-primary"
                    disabled={
                      locked ||
                      sourceReview !== version.revision ||
                      rightsReview !== version.revision
                    }
                  >
                    Publish content version
                  </button>
                  {version.status === "in_review" && (
                    <button
                      type="button"
                      className="hci-button"
                      disabled={
                        locked ||
                        sourceReview !== version.revision ||
                        rightsReview !== version.revision ||
                        !reference.trim()
                      }
                      onClick={() =>
                        void operation.run(() =>
                          actions.approveVersion(version.id, {
                            expected_revision: version.revision,
                            source_fidelity_confirmed: sourceReview === version.revision,
                            rights_confirmed: rightsReview === version.revision,
                            approval_reference: reference,
                            review_note: note,
                          }),
                        )
                      }
                    >
                      Approve without publishing
                    </button>
                  )}
                </form>
              </>
            ) : null}
            {canPublish && version.status === "published" ? (
              <button
                type="button"
                className="hci-button"
                disabled={locked}
                onClick={() => {
                  if (
                    window.confirm(
                      "Retire this published content version? Its source and questions will remain immutable.",
                    )
                  )
                    void operation.run(() =>
                      actions.changeVersionState(version.id, "retire", version.revision),
                    );
                }}
              >
                Retire version
              </button>
            ) : null}
            {canManage && version.instrument.is_active ? (
              <form
                className="hci-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void operation.run(
                    () => actions.cloneVersion(version.id, cloneLabel),
                    (result) =>
                      void navigate({
                        to: "/hci/content/$versionId",
                        params: { versionId: result.id },
                      }),
                  );
                }}
              >
                <Field label="New draft label">
                  <input
                    className="hci-input"
                    required
                    maxLength={80}
                    value={cloneLabel}
                    disabled={locked}
                    onChange={(e) => setCloneLabel(e.target.value)}
                  />
                </Field>
                <button className="hci-button" type="submit" disabled={locked}>
                  Copy into a new draft
                </button>
              </form>
            ) : null}
            {editorOpen ? (
              <p>
                Close the draft editor before changing question pages, the version state or
                uploading restricted material.
              </p>
            ) : null}
            <Notice
              state={operation.state}
              onReload={() => {
                operation.reset();
                reload();
              }}
            />
          </>
        }
        draftEditor={
          canManage && (version.status === "draft" || editorOpen) ? (
            editorOpen ? (
              <>
                {version.status !== "draft" ? (
                  <p className="hci-text">
                    The server version is no longer a draft. Your local edits are kept here; saving
                    requires an editable version.
                  </p>
                ) : null}
                <DraftEditor
                  id={version.id}
                  instrumentId={version.instrument_id}
                  close={() => setEditorOpen(false)}
                />
              </>
            ) : (
              <button type="button" className="hci-button" onClick={() => setEditorOpen(true)}>
                Edit source and questions
              </button>
            )
          ) : undefined
        }
        assessorMaterial={
          canAssessor
            ? {
                isOpen: assessorOpen,
                control: (
                  <button
                    type="button"
                    className="hci-button"
                    aria-expanded={assessorOpen}
                    onClick={() => setAssessorOpen(!assessorOpen)}
                  >
                    {assessorOpen ? "Close" : "Open"} restricted scoring controls
                  </button>
                ),
                render: () => (
                  <AssessorUpload
                    key={`${version.id}:${version.revision}`}
                    version={version}
                    canUpload={canUpload && version.status === "draft" && !editorOpen}
                  />
                ),
              }
            : undefined
        }
      />
    </>
  );
}
function QuestionDetails({ item }: { item: ContentItem }) {
  return (
    <>
      {item.dimension ? (
        <p>
          Dimension: <bdi>{item.dimension}</bdi>
        </p>
      ) : null}
      {item.stimulus_text && (
        <p
          className="hci-source-text"
          lang={item.stimulus_language ?? "en"}
          dir={item.stimulus_language === "ar" ? "rtl" : "ltr"}
        >
          {item.stimulus_text}
        </p>
      )}
      {item.audio_asset_id && <SourceAudio id={item.audio_asset_id} label={item.original_id} />}
      {item.topic && <p>Source topic: {item.topic}</p>}
      {item.competency && <p>Source competency: {item.competency}</p>}
      {item.stimulus_asset_id ? (
        <SourceFigure
          key={item.stimulus_asset_id}
          id={item.stimulus_asset_id}
          label={`Question ${item.original_id}`}
        />
      ) : item.media_required ? (
        <p role="status">Required source figure has not been attached.</p>
      ) : null}
      {item.choices.length ? (
        <ul className="hci-choice-list" aria-label="Original response options">
          {item.choices.map((choice) => (
            <li key={choice.id}>
              <bdi>{choice.id}</bdi>: <bdi>{choice.text}</bdi>
              {choice.stimulus_asset_id ? (
                <SourceFigure
                  id={choice.stimulus_asset_id}
                  label={`Question ${item.original_id}, choice ${choice.id}`}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {item.source_note ? (
        <p className="hci-source-text">
          <bdi>{item.source_note}</bdi>
        </p>
      ) : null}
    </>
  );
}
function AssessorUpload({ version, canUpload }: { version: ContentVersion; canUpload: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const actions = useHciActions();
  const operation = useOperation();
  return (
    <div className="hci-form">
      <p>
        {version.assessor_ready
          ? "Scoring package reviewed for this draft revision."
          : "Restricted scoring package needs review."}
      </p>
      <p className="hci-text">
        Answer keys and scoring text are never displayed in the web interface. Store the original
        assessor package privately. Upload its approved JSON definition here (up to 1 MB).
      </p>
      {canUpload ? (
        <form
          className="hci-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (file)
              void operation.run(
                async () => {
                  if (file.size > 1024 * 1024)
                    throw new Error("Choose a scoring package no larger than 1 MB.");
                  return actions.uploadAssessor(version.id, file, version.revision);
                },
                () => setFile(null),
              );
          }}
        >
          <Field label="Restricted scoring package">
            <input
              type="file"
              required
              accept="application/json,.json"
              disabled={operation.busy}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
          <button type="submit" className="hci-button" disabled={operation.busy || !file}>
            Upload reviewed scoring package
          </button>
          <Notice state={operation.state} />
        </form>
      ) : (
        <p className="hci-text">
          Restricted packages can be updated by an authorised assessor on an editable draft.
        </p>
      )}
    </div>
  );
}
