import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useT, type MessageKey } from "../../i18n";
import type { AssessmentsSummary, Catalogue, CatalogueExam, ExamRequestRow, SummaryExam } from "../../types/spec022";
import { EXAM_NOTE_MAX, textLength } from "../../../electron/services/agentInputValidation";
import { examDeviceNotice, readExamDevice } from "../../examDevice";
import { InlineMessage, LanguageToggle, Section, StatePill } from "./Spec022Common";
import { OwnResultsSection } from "./OwnResultsSection";
import { spec022ErrorText } from "./spec022Errors";
import "./spec022.css";

const STATE_ORDER = ["in_progress", "ready", "scheduled", "waiting_hr", "closed", "done"];
const OPEN_REQUEST = new Set(["pending_leader", "pending_hr", "approved"]);
const REFUSALS = new Set([
  "OWN_DEVICE_EXAMS_OFF",
  "EMPLOYEE_NOT_ACTIVE",
  "DEVICE_NOT_ASSIGNED",
  "DEVICE_CHANGE_PENDING",
  "TRACKER_TOO_OLD",
  "EXAM_DEVICE_NOT_CONFIRMED",
  "NETWORK",
  "NOT_SIGNED_IN",
]);

function stateTone(state: string): "ok" | "wait" | "bad" | "muted" {
  if (state === "ready" || state === "in_progress") return "ok";
  if (state === "waiting_hr" || state === "scheduled") return "wait";
  if (state === "closed") return "bad";
  return "muted";
}

function requestTone(status: string): "ok" | "wait" | "bad" | "muted" {
  if (status === "approved" || status === "completed") return "ok";
  if (status === "pending_leader" || status === "pending_hr") return "wait";
  if (status === "declined") return "bad";
  return "muted";
}

function newRequestKey() {
  return crypto.randomUUID().replace(/-/g, "");
}

export function AssessmentsPage({ identity, onChanged }: { identity: string; onChanged: () => void }) {
  const { t, dir, language, date, dateTime } = useT();
  const ids = useId();
  const [summary, setSummary] = useState<AssessmentsSummary | null>(null);
  const [loadError, setLoadError] = useState<{ code?: string; message?: string } | null>(null);
  const [examWindowOpen, setExamWindowOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  // main is still opening a window started earlier (another Start, or before this page mounted).
  const [openingInMain, setOpeningInMain] = useState(false);
  const examWindowOpenRef = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState<{ instrumentId: string; note: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const refusalRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    if (!identity) return;
    const result = await window.khaliduo?.assessmentsSummary();
    if (!result) return;
    if (result.success && result.data) {
      setSummary({
        exams: result.data.exams ?? [],
        requests: result.data.requests ?? [],
        due: result.data.due ?? [],
        results: result.data.results ?? [],
        badge: result.data.badge ?? 0,
        time_zone: result.data.time_zone ?? null,
        exam_device: readExamDevice(result.data.exam_device),
      });
      setLoadError(null);
    } else {
      setLoadError({ code: result.code, message: result.message });
    }
  }, [identity]);

  useEffect(() => {
    setSummary(null);
    setCatalogue(null);
    setCatalogueOpen(false);
    setRefusal(null);
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    let active = true;
    const apply = (state: { open: boolean; opening?: boolean }) => {
      const wasOpen = examWindowOpenRef.current;
      examWindowOpenRef.current = state.open;
      setExamWindowOpen(state.open);
      setOpeningInMain(Boolean(state.opening) && !state.open);
      if (wasOpen && !state.open) {
        void load();
        onChanged();
      }
    };
    const unsubscribe = window.khaliduo?.onExamWindowState?.((state) => {
      if (active) apply(state);
    });
    // The page may mount while the window is already open (or still opening).
    void window.khaliduo
      ?.getExamWindowState?.()
      .then((state) => {
        if (active && state) apply(state);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [load, onChanged]);

  useEffect(() => {
    if (refusal) refusalRef.current?.focus();
  }, [refusal]);

  async function startExam() {
    if (!window.khaliduo || opening) return;
    setOpening(true);
    setRefusal(null);
    try {
      const result = await window.khaliduo.openExamWindow({ language });
      if (!result.success && result.code === "OPENING") setOpeningInMain(true);
      else if (!result.success) setRefusal(result.code && REFUSALS.has(result.code) ? result.code : "UNKNOWN");
    } finally {
      setOpening(false);
    }
  }

  async function openExamLink() {
    await window.khaliduo?.openExamWindow({ language, mode: "link" });
  }

  async function openPortal() {
    const result = await window.khaliduo?.openPortalAssessments();
    if (result && !result.success) setNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
  }

  async function toggleCatalogue() {
    if (catalogueOpen) {
      setCatalogueOpen(false);
      return;
    }
    setCatalogueOpen(true);
    setCatalogueError(null);
    const result = await window.khaliduo?.assessmentsCatalogue();
    if (result?.success && result.data) setCatalogue(result.data);
    else setCatalogueError(spec022ErrorText(result, t, language, "common.offline"));
  }

  async function sendRequest() {
    if (!requesting || !window.khaliduo || busy) return;
    // Same rule and unit as the main-process validator (code points, trimmed).
    if (textLength(requesting.note.trim()) > EXAM_NOTE_MAX) {
      setNotice({ kind: "error", text: t("err.noteTooLong") });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await window.khaliduo.requestExam({
        instrumentId: requesting.instrumentId,
        note: requesting.note,
        requestKey: requesting.key,
      });
      if (result.success) {
        setRequesting(null);
        setCatalogueOpen(false);
        setCatalogue(null);
        setNotice({ kind: "success", text: t("as.requests.sent") });
        await load();
        onChanged();
      } else {
        setNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
      }
    } finally {
      setBusy(false);
    }
  }

  async function cancelRequest(row: ExamRequestRow) {
    if (!window.khaliduo || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await window.khaliduo.cancelExamRequest({ requestId: row.id, expectedRevision: row.revision });
      if (result.success) {
        setNotice({ kind: "success", text: t("as.requests.cancelled") });
        await load();
        onChanged();
      } else {
        setNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
      }
    } finally {
      setBusy(false);
    }
  }

  // Exam windows and due dates are HR's times in the company time zone (contracts.md).
  const zone = summary?.time_zone ?? null;

  function windowText(exam: SummaryExam) {
    const from = exam.available_from ? dateTime(exam.available_from, zone) : "";
    const until = exam.available_until ? dateTime(exam.available_until, zone) : "";
    if (from && until) return t("as.exams.windowFromUntil", { from, until });
    if (from) return t("as.exams.windowFrom", { from });
    if (until) return t("as.exams.windowUntil", { until });
    return t("as.exams.windowAny");
  }

  const exams = [...(summary?.exams ?? [])].sort(
    (a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state),
  );
  const startable = exams.filter((exam) => exam.state === "ready" || exam.state === "in_progress");
  // This computer cannot get a ticket (the server would refuse it): the Ready
  // card offers the HR-code path instead of a Start that fails.
  const deviceNotice = examDeviceNotice(summary?.exam_device);
  const stateLabel = (state: string) =>
    STATE_ORDER.includes(state) ? t(`as.state.${state}` as MessageKey) : state.replaceAll("_", " ");
  const statusLabel = (status: string) =>
    ["pending_leader", "pending_hr", "approved", "declined", "cancelled", "completed"].includes(status)
      ? t(`as.status.${status}` as MessageKey)
      : status.replaceAll("_", " ");
  const dueKind = (kind: string) =>
    ["questionnaire", "survey", "checkin"].includes(kind) ? t(`as.due.kind.${kind}` as MessageKey) : kind;

  const catalogueExams: { group: string; exam: CatalogueExam }[] = catalogue
    ? [
        ...catalogue.subjects.flatMap((subject) =>
          subject.exams.map((exam) => ({
            group: (language === "ar" && subject.name_ar) || subject.name,
            exam,
          })),
        ),
        ...catalogue.unlevelled.map((exam) => ({ group: "", exam })),
      ]
    : [];

  return (
    <section className="app-page pg-page s22-page" dir={dir} lang={language} aria-labelledby={`${ids}-title`}>
      <header className="pg-head pg-head-row">
        <div>
          <h1 id={`${ids}-title`}>{t("as.title")}</h1>
          <p>{t("as.subtitle")}</p>
        </div>
        <LanguageToggle />
      </header>

      {notice ? <InlineMessage kind={notice.kind}>{notice.text}</InlineMessage> : null}

      {examWindowOpen ? (
        <div className="s22-callout" role="status">
          <i className="ri-window-line" aria-hidden="true" />
          <p>{t("as.window.open")}</p>
          <button type="button" className="pg-btn pg-btn-sm" onClick={() => void startExam()}>
            {t("as.window.focus")}
          </button>
        </div>
      ) : null}

      {openingInMain && !examWindowOpen && !opening ? (
        <p className="pg-muted" role="status">
          {t("as.window.opening")}
        </p>
      ) : null}

      {refusal ? (
        <div className="s22-refusal" role="alert" tabIndex={-1} ref={refusalRef}>
          <p className="s22-refusal-why">{t(`as.refusal.${refusal}` as MessageKey)}</p>
          <p>{t("as.refusal.fallback")}</p>
          <button type="button" className="pg-btn pg-btn-sm" onClick={() => void openExamLink()}>
            <i className="ri-external-link-line" aria-hidden="true" />
            {t("as.refusal.openLink")}
          </button>
        </div>
      ) : null}

      {loadError && !summary ? (
        <p className="k-error" role="alert">
          {spec022ErrorText(loadError, t, language, "common.offline")}{" "}
          <button type="button" className="pg-link" onClick={() => void load()}>
            {t("common.retry")}
          </button>
        </p>
      ) : !summary ? (
        <p className="pg-muted" role="status">
          {t("common.loading")}
        </p>
      ) : (
        <>
          {deviceNotice === "unchosen" ? (
            <section className="s22-callout s22-callout-stack" aria-labelledby={`${ids}-device`}>
              <i className="ri-computer-line" aria-hidden="true" />
              <div className="s22-callout-copy">
                <h2 id={`${ids}-device`}>{t("as.device.unchosen.title")}</h2>
                <p>{t("as.device.unchosen.body")}</p>
              </div>
            </section>
          ) : deviceNotice === "elsewhere" ? (
            <p className="s22-callout s22-callout-quiet">
              <i className="ri-computer-line" aria-hidden="true" />
              <span>{t("as.device.elsewhere")}</span>
            </p>
          ) : null}

          {startable.length > 0 && !examWindowOpen ? (
            <section className="s22-ready" aria-labelledby={`${ids}-ready`}>
              <h2 id={`${ids}-ready`} className="s22-ready-eyebrow">
                {t("as.ready.heading")}
              </h2>
              <ul className="s22-ready-list">
                {startable.map((exam) => (
                  <li key={exam.request_id} className="s22-ready-item">
                    <div className="s22-ready-copy">
                      <h3>{exam.test_name}</h3>
                      <dl className="s22-facts">
                        <div>
                          <dt>{t("as.exams.timeAllowed")}</dt>
                          <dd>{exam.minutes ? t("common.minutes", { count: exam.minutes }) : t("common.noLimit")}</dd>
                        </div>
                        <div>
                          <dt>{t("as.exams.window")}</dt>
                          <dd>{windowText(exam)}</dd>
                        </div>
                      </dl>
                    </div>
                    {deviceNotice ? (
                      <button
                        type="button"
                        className="pg-btn s22-start"
                        aria-label={`${t("as.refusal.openLink")}: ${exam.test_name}`}
                        onClick={() => void openExamLink()}
                      >
                        <i className="ri-external-link-line" aria-hidden="true" />
                        {t("as.refusal.openLink")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="pg-btn pg-btn-primary s22-start"
                        disabled={opening}
                        aria-label={`${exam.state === "in_progress" ? t("as.ready.continue") : t("as.ready.start")}: ${exam.test_name}`}
                        onClick={() => void startExam()}
                      >
                        <i className="ri-play-circle-line" aria-hidden="true" />
                        {opening
                          ? t("as.ready.opening")
                          : exam.state === "in_progress"
                            ? t("as.ready.continue")
                            : t("as.ready.start")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="s22-ready-note">{deviceNotice ? t("as.ready.codeNote") : t("as.ready.note")}</p>
            </section>
          ) : null}

          <Section id={`${ids}-exams`} title={t("as.exams.heading")}>
            {exams.length === 0 ? (
              <p className="pg-empty">{t("as.exams.empty")}</p>
            ) : (
              <ul className="s22-rows">
                {exams.map((exam) => (
                  <li key={exam.request_id} className="s22-row">
                    <div className="s22-row-main">
                      <strong>{exam.test_name}</strong>
                      <span>
                        {exam.minutes ? t("common.minutes", { count: exam.minutes }) : t("common.noLimit")}
                        {", "}
                        {windowText(exam)}
                        {exam.due_at ? `, ${t("as.exams.due", { date: date(exam.due_at, zone) })}` : ""}
                      </span>
                    </div>
                    <StatePill tone={stateTone(exam.state)}>{stateLabel(exam.state)}</StatePill>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section id={`${ids}-due`} title={t("as.due.heading")} description={t("as.due.note")}>
            {summary.due.length === 0 ? (
              <p className="pg-empty">{t("as.due.empty")}</p>
            ) : (
              <ul className="s22-rows">
                {summary.due.map((item, index) => (
                  <li key={`${item.kind}-${index}`} className="s22-row">
                    <div className="s22-row-main">
                      <strong>{item.title}</strong>
                      <span>
                        {dueKind(item.kind)}
                        {item.due_at ? `, ${t("as.exams.due", { date: date(item.due_at, zone) })}` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="pg-btn pg-btn-sm"
                      aria-label={`${t("as.due.open")}: ${item.title}`}
                      onClick={() => void openPortal()}
                    >
                      {t("as.due.open")}
                      <i className="ri-external-link-line" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            id={`${ids}-requests`}
            title={t("as.requests.heading")}
            action={
              <button
                type="button"
                className="pg-btn pg-btn-sm"
                aria-expanded={catalogueOpen}
                aria-controls={`${ids}-catalogue`}
                onClick={() => void toggleCatalogue()}
              >
                {catalogueOpen ? t("as.requests.hideCatalogue") : t("as.requests.ask")}
              </button>
            }
          >
            {catalogueOpen ? (
              <div id={`${ids}-catalogue`} className="s22-catalogue">
                <h3>{t("as.catalogue.heading")}</h3>
                {catalogueError ? (
                  <p className="k-error" role="alert">
                    {catalogueError}
                  </p>
                ) : !catalogue ? (
                  <p className="pg-muted" role="status">
                    {t("common.loading")}
                  </p>
                ) : catalogueExams.length === 0 ? (
                  <p className="pg-empty">{t("as.catalogue.empty")}</p>
                ) : (
                  <ul className="s22-rows">
                    {catalogueExams.map(({ group, exam }) => {
                      const available = exam.state === "available" && !exam.open_request;
                      const isOpen = requesting?.instrumentId === exam.instrument_id;
                      return (
                        <li key={exam.instrument_id} className="s22-row s22-row-stack">
                          <div className="s22-row-line">
                            <div className="s22-row-main">
                              <strong>{exam.title}</strong>
                              <span>
                                {[group, exam.level ? t("as.catalogue.level", { level: exam.level }) : "", exam.time_limit_minutes ? t("common.minutes", { count: exam.time_limit_minutes }) : ""]
                                  .filter(Boolean)
                                  .join(", ")}
                              </span>
                              {exam.limit && !available ? <span>{exam.limit}</span> : null}
                            </div>
                            {exam.open_request ? (
                              <StatePill tone="wait">{t("as.catalogue.requested")}</StatePill>
                            ) : exam.state === "passed" ? (
                              <StatePill tone="ok">{t("as.results.passed")}</StatePill>
                            ) : available ? (
                              <button
                                type="button"
                                className="pg-btn pg-btn-sm"
                                aria-expanded={isOpen}
                                onClick={() =>
                                  setRequesting(
                                    isOpen ? null : { instrumentId: exam.instrument_id, note: "", key: newRequestKey() },
                                  )
                                }
                              >
                                {t("as.catalogue.request")}
                              </button>
                            ) : (
                              <StatePill tone="muted">{t("as.catalogue.locked")}</StatePill>
                            )}
                          </div>
                          {isOpen && requesting ? (
                            <form
                              className="s22-inline-form"
                              onSubmit={(event) => {
                                event.preventDefault();
                                void sendRequest();
                              }}
                            >
                              <label>
                                {t("as.catalogue.noteLabel")}
                                <textarea
                                  rows={2}
                                  value={requesting.note}
                                  aria-invalid={textLength(requesting.note.trim()) > EXAM_NOTE_MAX}
                                  onChange={(event) => setRequesting({ ...requesting, note: event.target.value })}
                                />
                              </label>
                              <p className="pg-muted" aria-live="polite">
                                {t("common.characters", { count: textLength(requesting.note), max: "1,000" })}
                              </p>
                              <div className="s22-actions">
                                <button type="submit" className="pg-btn pg-btn-primary pg-btn-sm" disabled={busy}>
                                  {busy ? t("common.sending") : t("as.catalogue.send")}
                                </button>
                                <button type="button" className="pg-btn pg-btn-sm" onClick={() => setRequesting(null)}>
                                  {t("common.cancel")}
                                </button>
                              </div>
                            </form>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}
            {summary.requests.length === 0 ? (
              <p className="pg-empty">{t("as.requests.empty")}</p>
            ) : (
              <ul className="s22-rows">
                {summary.requests.map((row) => (
                  <li key={row.id} className="s22-row">
                    <div className="s22-row-main">
                      <strong>{row.exam?.title ?? ""}</strong>
                      <span>
                        {date(row.created_at)}
                        {row.status === "declined" && row.decline_reason
                          ? `, ${t("as.requests.declined", { reason: row.decline_reason })}`
                          : ""}
                      </span>
                    </div>
                    <StatePill tone={requestTone(row.status)}>{statusLabel(row.status)}</StatePill>
                    {OPEN_REQUEST.has(row.status) ? (
                      <button
                        type="button"
                        className="pg-btn pg-btn-xs"
                        disabled={busy}
                        aria-label={`${t("as.requests.cancel")}: ${row.exam?.title ?? ""}`}
                        onClick={() => void cancelRequest(row)}
                      >
                        {t("as.requests.cancel")}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section id={`${ids}-results`} title={t("as.results.heading")}>
            {summary.results.length === 0 ? (
              <p className="pg-empty">{t("as.results.empty")}</p>
            ) : (
              <ul className="s22-rows">
                {summary.results.map((result) => (
                  <li key={result.attempt_id} className="s22-row s22-row-stack">
                    <div className="s22-row-line">
                      <div className="s22-row-main">
                        <strong>{result.exam?.title ?? ""}</strong>
                        <span>
                          {result.released_at ? t("as.results.released", { date: date(result.released_at) }) : ""}
                          {result.score_total !== null && result.score_total !== undefined
                            ? `, ${t("as.results.score", { score: result.score_total })}`
                            : ""}
                        </span>
                      </div>
                      {result.passed === true ? (
                        <StatePill tone="ok">{t("as.results.passed")}</StatePill>
                      ) : result.passed === false ? (
                        <StatePill tone="bad">{t("as.results.notPassed")}</StatePill>
                      ) : null}
                      <button
                        type="button"
                        className="pg-btn pg-btn-xs"
                        aria-label={`${t("as.results.details")}: ${result.exam?.title ?? ""}`}
                        onClick={() => void openPortal()}
                      >
                        {t("as.results.details")}
                      </button>
                    </div>
                    {result.feedback ? (
                      <p className="s22-feedback">
                        <span>{t("as.results.feedback")}: </span>
                        {result.feedback}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      <OwnResultsSection identity={identity} zone={zone} />
    </section>
  );
}
