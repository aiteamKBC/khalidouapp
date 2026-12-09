import { useEffect, useMemo, useState } from "react";
import {
  useAssessmentEditor,
  useOwnAssessment,
  useOwnAssessments,
  useOwnFigure,
  useParticipantActions,
  participantAccessDenied,
} from "../queries/participant";
import { useUnsavedChanges } from "../queries/forms";
import { DimensionResults } from "./EmployeeDevelopment";
import type { Assignment } from "../model/delivery";
import { assessmentDate } from "../model/presentation";
import { ClipboardList } from "lucide-react";
import "./participant.css";
import { ParticipantAudio, ResponseUpload } from "./ResponseMedia";
import { OwnDevelopment } from "./OwnDevelopment";

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Could not complete the request. Try again.";

export default function ParticipantAssessments({ token }: { token: string }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const [view, setView] = useState("all");
  const [tab, setTab] = useState("assessments");
  const list = useOwnAssessments(token, page, view, tab === "assessments" && !selected);
  if (selected)
    return (
      <AssessmentDetail
        key={selected}
        token={token}
        id={selected}
        onBack={() => {
          setSelected("");
          void list.refetch();
        }}
      />
    );
  if (tab === "development")
    return (
      <section className="hci-participant kh-design">
        <h2>My development plan</h2>
        <button onClick={() => setTab("assessments")}>Back to my assessments</button>
        <OwnDevelopment token={token} onAssessment={setSelected} />
      </section>
    );
  return (
    <section className="hci-participant kh-design">
      <h2>My assessments</h2>
      <button onClick={() => setTab("development")}>View my agreed development plan</button>
      <label>
        Show assessments
        <select
          value={view}
          onChange={(event) => {
            setView(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All assessments</option>
          <option value="available">Available now</option>
          <option value="upcoming">Upcoming</option>
          <option value="completed">Completed or closed</option>
        </select>
      </label>
      <p>
        Assigned assessments use the privacy information shown before participation. Time and
        screenshot tracking follow workplace policy.
      </p>
      {list.isPending ? (
        <p role="status">Loading assessments…</p>
      ) : list.isError ? (
        <div role="alert">
          <p>{message(list.error)}</p>
          <button onClick={() => void list.refetch()}>Retry assessments</button>
        </div>
      ) : (
        <>
          {!list.data?.length && <p>No assessments on this page.</p>}
          {list.data?.map((row) => (
            <article className="assessment-card" key={row.id}>
              <div className="assessment-card-heading">
                <span className="assessment-icon" aria-hidden="true">
                  <ClipboardList size={22} />
                </span>
                <h3>{row.title}</h3>
                <span className="assessment-status">{row.status.replaceAll("_", " ")}</span>
              </div>
              <p>{row.purpose}</p>
              {row.assessment_plan_id && (
                <p>
                  Package session {(row.session_order ?? 0) + 1}: {row.session_title}
                </p>
              )}
              {row.collection_enabled &&
                row.notification &&
                (row.status === "assigned" || row.status === "in_progress") && (
                  <p>
                    {row.notification_days_remaining
                      ? `Reminder: this assessment closes within ${row.notification_days_remaining} day(s).`
                      : "An assessment is available for your review."}
                  </p>
                )}
              <p>Due {assessmentDate(row.closes_at)}</p>
              <div className="assessment-card-footer">
                <span>
                  {row.status === "in_progress"
                    ? "Continue from your saved answers."
                    : row.status === "assigned"
                      ? "Read the instructions before you begin."
                      : "Review the available submission details."}
                </span>
                <button onClick={() => setSelected(row.id)}>Open assessment</button>
              </div>
            </article>
          ))}
          <div className="assessment-actions">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous page
            </button>
            <span>Page {page}</span>
            <button disabled={(list.data?.length ?? 0) < 25} onClick={() => setPage(page + 1)}>
              Next page
            </button>
          </div>
        </>
      )}
    </section>
  );
}
function AssessmentDetail({
  token,
  id,
  onBack,
}: {
  token: string;
  id: string;
  onBack: () => void;
}) {
  const query = useOwnAssessment(token, id);
  const [reset, setReset] = useState(0);
  if (query.isPending) return <p role="status">Loading assessment…</p>;
  const denied = participantAccessDenied(query.error);
  if (!query.data || denied)
    return (
      <section className="hci-participant kh-design">
        <p role="alert">{message(query.error)}</p>
        <button onClick={() => void query.refetch()}>Retry assessment</button>
        <button onClick={onBack}>Back to assessments</button>
      </section>
    );
  return (
    <section className="hci-participant kh-design">
      {query.isError && (
        <p role="alert">
          Could not refresh the assessment. Your unsaved answers remain on this page.
        </p>
      )}
      <AssessmentEditor
        key={`${id}:${query.data.status}:${reset}`}
        token={token}
        initial={query.data}
        onBack={onBack}
        onChanged={() => void query.refetch()}
        onReload={() => {
          if (window.confirm("Load the server version and discard unsaved answers on this page?"))
            void query.refetch().then((result) => {
              if (!result.isError) setReset((old) => old + 1);
            });
        }}
      />
    </section>
  );
}
function AssessmentEditor({
  token,
  initial,
  onBack,
  onChanged,
  onReload,
}: {
  token: string;
  initial: Assignment;
  onBack: () => void;
  onChanged: () => void;
  onReload: () => void;
}) {
  const editor = useAssessmentEditor(token, initial);
  const write = useParticipantActions(token);
  const [consent, setConsent] = useState(false);
  const [captureAccepted, setCaptureAccepted] = useState(initial.capture_notice_accepted ?? false);
  const [language, setLanguage] = useState("en");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [, refreshClock] = useState(0);
  const clock = useMemo(
    () => ({ server: Date.parse(initial.server_time), monotonic: performance.now() }),
    [initial.id, initial.server_time],
  );
  useUnsavedChanges(editor.dirty);
  useEffect(() => {
    const timer = window.setInterval(() => refreshClock((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [initial.id]);
  const remaining = initial.deadline
    ? Math.max(
        0,
        Date.parse(initial.deadline) -
          clock.server -
          Math.max(0, performance.now() - clock.monotonic),
      )
    : null;
  const expired = remaining === 0;
  const items = initial.items ?? [];
  const item = items[index];
  const paused = initial.collection_enabled === false;
  const locked = busy || initial.status !== "in_progress" || expired || paused;
  async function perform(action: "start" | "withdraw") {
    setBusy(true);
    setError("");
    try {
      await write(initial.id, action, {
        expected_revision: editor.revision.current,
        ...(action === "start"
          ? { consent, language, capture_notice_accepted: captureAccepted }
          : {}),
      });
      onChanged();
    } catch (value) {
      setError(message(value));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        disabled={busy}
        onClick={() => {
          if (!editor.dirty || window.confirm("Leave with answers that have not yet been saved?"))
            onBack();
        }}
      >
        Back to assessments
      </button>
      <h2>{initial.title}</h2>
      <p>{initial.purpose}</p>
      <div className="assessment-metadata">
        <span className="assessment-status">{initial.status.replaceAll("_", " ")}</span>
        <span>Due {assessmentDate(initial.closes_at)}</span>
      </div>
      {initial.privacy_notice && (
        <aside className="assessment-card" aria-label="Assessment privacy">
          <h3>Confidential and identity-linked</h3>
          <p>{initial.privacy_notice}</p>
          {initial.responses_retained_until && (
            <p>
              Assessment responses stop being available after{" "}
              {assessmentDate(initial.responses_retained_until)}. Retention cleanup removes saved
              responses separately from workplace screenshot retention.
            </p>
          )}
        </aside>
      )}
      {initial.care_support_contact && (
        <aside className="assessment-card" aria-label="Support contact">
          <h3>Support is available</h3>
          <p>{initial.care_support_contact}</p>
        </aside>
      )}
      {paused && (initial.status === "assigned" || initial.status === "in_progress") && (
        <p role="status">
          Assessment collection is paused. Previously saved answers remain protected. You can still
          decline or withdraw.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {initial.status === "assigned" ? (
        <div className="assessment-card">
          <h3>Before you begin</h3>
          {initial.instructions && (
            <details open>
              <summary>Assessment instructions</summary>
              <p className="assessment-instructions">{initial.instructions}</p>
            </details>
          )}
          <label>
            Assessment language
            <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy}>
              {(initial.available_languages ?? ["en"]).map((value) => (
                <option key={value} value={value}>
                  {value === "ar" ? "Arabic" : "English"}
                </option>
              ))}
            </select>
          </label>
          <p>{initial.consent_text}</p>
          <p>
            Available {assessmentDate(initial.opens_at)} – {assessmentDate(initial.closes_at)}.{" "}
            {initial.duration_minutes
              ? `Time limit: ${initial.duration_minutes} minutes.`
              : "No separate timed limit."}
          </p>
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{" "}
            I understand the purpose and voluntarily agree to participate.
          </label>
          {initial.classification === "restricted" && (
            <label>
              <input
                type="checkbox"
                checked={captureAccepted}
                onChange={(event) => setCaptureAccepted(event.target.checked)}
              />
              I understand that my answers are linked to my profile and may be visible in continuing
              workplace screenshots.
            </label>
          )}
          <div className="assessment-actions">
            <button
              className="assessment-primary"
              disabled={
                !consent ||
                busy ||
                paused ||
                (initial.classification === "restricted" && !captureAccepted)
              }
              onClick={() => void perform("start")}
            >
              Start assessment
            </button>
            <button
              disabled={busy}
              onClick={() => {
                if (window.confirm("Decline this voluntary assessment?")) void perform("withdraw");
              }}
            >
              Decline assessment
            </button>
          </div>
        </div>
      ) : null}
      {initial.status === "in_progress" && (
        <>
          {initial.duration_minutes !== null && remaining !== null && (
            <p>
              Time remaining: {Math.floor(remaining / 60000)}:
              {String(Math.floor(remaining / 1000) % 60).padStart(2, "0")}
            </p>
          )}
          {expired && (
            <p role="alert">
              The deadline has passed. Saved answers are retained; this is not automatically a zero
              score.
            </p>
          )}
          <details>
            <summary>Assessment instructions</summary>
            <p className="assessment-instructions">{initial.instructions}</p>
          </details>
          <p>
            Question {index + 1} of {items.length} ·{" "}
            {Object.values(editor.answers).filter((value) => value !== null && value !== "").length}{" "}
            answered
          </p>
          <progress
            className="assessment-progress"
            value={index + 1}
            max={Math.max(items.length, 1)}
            aria-label="Question position"
          />
          {reviewing && (
            <section className="assessment-card" aria-label="Review answers before submission">
              <h3>Review your answers</h3>
              <p>
                Check unanswered questions before submitting. Blank objective questions count as
                incorrect; N/A scale responses remain unscored. No answer keys are shown.
              </p>
              <ol>
                {items.map((question, position) => {
                  const answer = editor.answers[question.original_id];
                  const blank = answer === null || answer === undefined || answer === "";
                  const display =
                    typeof answer === "string" && answer.startsWith("attachment:")
                      ? "Private response file attached"
                      : question.kind === "single_choice"
                        ? question.choices.find((choice) => choice.id === answer)?.text
                        : answer;
                  return (
                    <li key={question.original_id}>
                      <strong>{question.original_id}</strong>:{" "}
                      {blank ? "Not answered / N/A" : String(display)}{" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setIndex(position);
                          setReviewing(false);
                        }}
                      >
                        Edit question {position + 1}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {!reviewing && item && (
            <fieldset className="assessment-card" disabled={locked}>
              <legend>
                {item.original_id} · {item.dimension || "Assessment question"}
              </legend>
              <p
                lang={initial.language === "ar" ? "ar" : "en"}
                dir={initial.language === "ar" ? "rtl" : "ltr"}
              >
                {item.prompt}
              </p>
              {item.stimulus_text && (
                <p
                  lang={item.stimulus_language ?? "en"}
                  dir={item.stimulus_language === "ar" ? "rtl" : "ltr"}
                >
                  {item.stimulus_text}
                </p>
              )}
              {item.audio_asset_id && (
                <ParticipantAudio
                  key={item.audio_asset_id}
                  token={token}
                  id={initial.id}
                  asset={item.audio_asset_id}
                  transcript={item.audio_transcript}
                />
              )}
              {item.stimulus_asset_id && (
                <ParticipantFigure
                  key={item.stimulus_asset_id}
                  token={token}
                  id={initial.id}
                  asset={item.stimulus_asset_id}
                />
              )}
              {item.kind === "scale" ? (
                <label>
                  Response ({item.scale_min}–{item.scale_max})
                  <select
                    value={editor.answers[item.original_id] ?? ""}
                    onChange={(e) =>
                      editor.answer(
                        item.original_id,
                        e.target.value ? Number(e.target.value) : null,
                      )
                    }
                  >
                    <option value="">N/A / prefer not to answer</option>
                    {Array.from(
                      { length: (item.scale_max ?? 10) - (item.scale_min ?? 1) + 1 },
                      (_, i) => (item.scale_min ?? 1) + i,
                    ).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ) : item.kind === "single_choice" ? (
                <>
                  {item.choices.map((choice) => (
                    <label key={choice.id}>
                      <input
                        type="radio"
                        name={item.original_id}
                        value={choice.id}
                        checked={editor.answers[item.original_id] === choice.id}
                        onChange={() => editor.answer(item.original_id, choice.id)}
                      />
                      {choice.text}
                      {choice.stimulus_asset_id && (
                        <ParticipantFigure
                          key={choice.stimulus_asset_id}
                          token={token}
                          id={initial.id}
                          asset={choice.stimulus_asset_id}
                        />
                      )}
                    </label>
                  ))}
                  <button type="button" onClick={() => editor.answer(item.original_id, null)}>
                    Leave this question blank
                  </button>
                </>
              ) : item.kind === "free_text" &&
                item.response_format &&
                item.response_format !== "text" ? (
                <ResponseUpload
                  key={item.original_id}
                  token={token}
                  id={initial.id}
                  item={item.original_id}
                  format={item.response_format}
                  value={String(editor.answers[item.original_id] ?? "")}
                  onChange={(value) => editor.answer(item.original_id, value)}
                />
              ) : (
                <label>
                  {item.kind === "numeric_entry"
                    ? "Numerical response (exact number or fraction)"
                    : "Your response"}
                  <textarea
                    maxLength={item.kind === "numeric_entry" ? 120 : 10000}
                    value={String(editor.answers[item.original_id] ?? "")}
                    onChange={(e) => editor.answer(item.original_id, e.target.value)}
                  />
                </label>
              )}
            </fieldset>
          )}
          <div className="assessment-actions">
            <button
              disabled={index === 0 || busy}
              onClick={() => {
                setReviewing(false);
                setIndex(index - 1);
              }}
            >
              Previous question
            </button>
            <button
              disabled={index >= items.length - 1 || busy}
              onClick={() => {
                setReviewing(false);
                setIndex(index + 1);
              }}
            >
              Next question
            </button>
          </div>
          <p role={editor.status === "error" || editor.status === "conflict" ? "alert" : "status"}>
            {editor.status === "saving"
              ? "Saving answers…"
              : editor.message || "Answers save automatically after changes."}
            {editor.dirty && " Unsaved changes remain on this page."}
          </p>
          {editor.status === "conflict" ? (
            <button onClick={onReload}>Load server version</button>
          ) : (
            <button
              disabled={locked || editor.status === "saving"}
              onClick={() => void editor.persist().catch(() => undefined)}
            >
              Save answers now
            </button>
          )}
          <div className="assessment-actions">
            <button
              className="assessment-primary"
              disabled={locked || editor.status === "conflict"}
              onClick={() => {
                if (!reviewing) {
                  setReviewing(true);
                  return;
                }
                if (
                  !window.confirm(
                    "Submit this assessment? Submitted answers cannot be edited. Blank objective questions score zero; N/A scale responses remain unscored.",
                  )
                )
                  return;
                setBusy(true);
                void editor
                  .persist(true)
                  .then(onChanged)
                  .catch(() => undefined)
                  .finally(() => setBusy(false));
              }}
            >
              {reviewing ? "Submit assessment" : "Review and submit assessment"}
            </button>
            <button
              disabled={busy || editor.status === "saving"}
              onClick={() => {
                if (
                  window.confirm(
                    "Withdraw and remove saved answers and results for this assessment?",
                  )
                )
                  void perform("withdraw");
              }}
            >
              Withdraw assessment
            </button>
          </div>
        </>
      )}
      {initial.status === "submitted" && (
        <>
          <p>Assessment submitted. Your answers are frozen.</p>
          {initial.result ? (
            <DimensionResults result={initial.result} />
          ) : (
            <p>Results are not shared for this campaign, or require assessor review.</p>
          )}
          <button
            disabled={busy}
            onClick={() => {
              if (window.confirm("Withdraw and remove your answers and results?"))
                void perform("withdraw");
            }}
          >
            Withdraw submitted assessment
          </button>
        </>
      )}
      {initial.status === "withdrawn" && (
        <p>You withdrew. Your saved answers and results have been removed.</p>
      )}
    </>
  );
}
function ParticipantFigure({ token, id, asset }: { token: string; id: string; asset: string }) {
  const query = useOwnFigure(token, id, asset);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!query.data) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return query.isError ? (
    <span role="alert">
      Source figure unavailable.{" "}
      <button type="button" onClick={() => void query.refetch()}>
        Retry figure
      </button>
    </span>
  ) : url ? (
    <img src={url} alt="Original assessment visual stimulus" style={{ maxWidth: "100%" }} />
  ) : (
    <span role="status">Loading source figure…</span>
  );
}
