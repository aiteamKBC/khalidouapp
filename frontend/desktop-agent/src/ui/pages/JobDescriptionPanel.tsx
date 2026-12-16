import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useT } from "../../i18n";
import { compareJobDescriptions, type ComparedField } from "../../jdCompare";
import type { JdVersion, JobDescriptionView } from "../../types/spec022";
import {
  JD_COMMENT_MAX,
  checkJdComment,
} from "../../../electron/services/agentInputValidation";
import { InlineMessage, StatePill } from "./Spec022Common";
import { spec022ErrorText } from "./spec022Errors";

type FormMode = "changes" | "edit" | null;

function sectionHeadings(version: JdVersion | null): string[] {
  return (version?.content?.sections ?? []).map((section) => section.heading).filter(Boolean);
}

/** One text field of the job description, with its previous value when it changed. */
function TextBlock({ title, field, showChanges }: { title: string; field: ComparedField; showChanges: boolean }) {
  const { t } = useT();
  if (!field.value && !(showChanges && field.previous)) return null;
  const changed = showChanges && field.changed;
  return (
    <section className={`s22-jd-block${changed ? " is-changed" : ""}`}>
      <h4>{title}</h4>
      {field.value ? <p className="s22-jd-text">{changed ? <ins>{field.value}</ins> : field.value}</p> : null}
      {changed && field.previous ? (
        <p className="s22-jd-before">
          <span>{t("jd.compare.changedText")} </span>
          <del>{field.previous}</del>
        </p>
      ) : null}
    </section>
  );
}

function JdDocument({ version, previous, showChanges }: { version: JdVersion; previous: JdVersion | null; showChanges: boolean }) {
  const { t, date } = useT();
  const comparison = compareJobDescriptions(version.content ?? null, showChanges ? (previous?.content ?? null) : null);
  const content = version.content ?? {};
  return (
    <article
      className="s22-jd-doc"
      lang={version.language === "ar" ? "ar" : version.language === "en" ? "en" : undefined}
      // The document keeps its own direction: an English job description
      // stays left-to-right on the Arabic screen.
      dir={version.language === "ar" ? "rtl" : version.language === "en" ? "ltr" : "auto"}
    >
      <header className="s22-jd-doc-head">
        <h3>{version.job_title}</h3>
        <dl className="s22-facts">
          {version.department ? (
            <div>
              <dt>{t("jd.department")}</dt>
              <dd>{version.department}</dd>
            </div>
          ) : null}
          {version.effective_date || content.effective_date_text ? (
            <div>
              <dt>{t("jd.effective")}</dt>
              <dd>{content.effective_date_text || date(version.effective_date)}</dd>
            </div>
          ) : null}
          {Object.entries(content.details ?? {})
            .filter(([, value]) => typeof value === "string" && value.trim())
            .map(([name, value]) => (
              <div key={name}>
                <dt>{name.replaceAll("_", " ")}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
      </header>
      {showChanges && comparison.hasChanges ? <p className="s22-jd-legend">{t("jd.compare.legend")}</p> : null}
      <TextBlock title={t("jd.note")} field={comparison.note} showChanges={showChanges} />
      <TextBlock title={t("jd.rolePurpose")} field={comparison.rolePurpose} showChanges={showChanges} />
      {comparison.sections.map((section, index) => (
        <section
          key={`${section.heading}-${index}`}
          className={`s22-jd-block${showChanges && (section.isNew || section.textChanged) ? " is-changed" : ""}`}
        >
          <h4>
            {section.heading}
            {showChanges && section.isNew ? <span className="s22-jd-flag">{t("jd.compare.newSection")}</span> : null}
          </h4>
          {section.listLabel ? <p className="s22-jd-label">{section.listLabel}</p> : null}
          {/* Numbered like the handbook (duty 1, 2, 3...); restarts in each section. */}
          {section.items.length ? (
            <ol className="s22-jd-items">
              {section.items.map((item) => (
                <li key={item.number} value={item.number} className={item.added && showChanges ? "is-added" : undefined}>
                  {item.added && showChanges ? (
                    <ins>
                      <span className="s22-sr">{t("jd.compare.added")}: </span>
                      {item.text}
                    </ins>
                  ) : (
                    item.text
                  )}
                </li>
              ))}
            </ol>
          ) : null}
          {/* Removed items are not part of the current numbering. */}
          {showChanges && section.removedItems.length ? (
            <ul className="s22-jd-items s22-jd-removed">
              {section.removedItems.map((item, itemIndex) => (
                <li key={`removed-${itemIndex}`}>
                  <del>
                    <span className="s22-sr">{t("jd.compare.removed")}: </span>
                    {item}
                  </del>
                </li>
              ))}
            </ul>
          ) : null}
          {section.text ? (
            <p className="s22-jd-text">{showChanges && section.textChanged ? <ins>{section.text}</ins> : section.text}</p>
          ) : null}
          {showChanges && section.textChanged && section.previousText ? (
            <p className="s22-jd-before">
              <span>{t("jd.compare.changedText")} </span>
              <del>{section.previousText}</del>
            </p>
          ) : null}
        </section>
      ))}
      {showChanges
        ? comparison.removedSections.map((heading) => (
            <p key={heading} className="s22-jd-before">
              <del>{t("jd.compare.removedSection", { heading })}</del>
            </p>
          ))
        : null}
      <TextBlock title={t("jd.outputs")} field={comparison.outputs} showChanges={showChanges} />
      <TextBlock title={t("jd.skills")} field={comparison.skills} showChanges={showChanges} />
      {content.acknowledgement_text ? <p className="s22-jd-ack">{content.acknowledgement_text}</p> : null}
    </article>
  );
}

export function JobDescriptionPanel({
  identity,
  headingId,
  onChanged,
}: {
  identity: string;
  headingId: string;
  onChanged: () => void;
}) {
  const { t, date, language } = useT();
  const ids = useId();
  const [view, setView] = useState<JobDescriptionView | null>(null);
  const [error, setError] = useState<{ code?: string; message?: string } | null>(null);
  const [showChanges, setShowChanges] = useState(true);
  const [form, setForm] = useState<FormMode>(null);
  const [comment, setComment] = useState("");
  const [section, setSection] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const load = useCallback(async () => {
    if (!identity) return;
    const result = await window.khaliduo?.getJobDescription();
    if (!result) return;
    if (result.success && result.data) {
      setView(result.data);
      setError(null);
    } else {
      setError({ code: result.code, message: result.message });
    }
  }, [identity]);

  useEffect(() => {
    setView(null);
    setForm(null);
    void load();
  }, [load]);

  const pending = view?.pending ?? null;
  const inForce = view?.in_force ?? null;
  const shown = pending ?? inForce;
  const previous = pending ? (view?.previous_seen ?? null) : null;

  function openForm(mode: FormMode) {
    setForm(mode);
    setComment("");
    setSection("");
    setCommentError(null);
    setNotice(null);
  }

  function commentProblem(value: string): string | null {
    const checked = checkJdComment({ comment: value });
    if (checked.ok) return null;
    return checked.error === "COMMENT_TOO_LONG" ? t("jd.form.tooLong") : t("jd.form.tooShort");
  }

  async function sendForm() {
    if (!window.khaliduo || busy || !form) return;
    const problem = commentProblem(comment);
    setCommentError(problem);
    if (problem) {
      document.getElementById(`${ids}-comment`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const result =
        form === "changes" && pending
          ? await window.khaliduo.requestJobDescriptionChanges({ versionId: pending.id, comment, section: section || null })
          : await window.khaliduo.requestJobDescriptionEdit({ comment, section: section || null });
      if (result.success) {
        setForm(null);
        setNotice({ kind: "success", text: t("jd.form.sent") });
        await load();
        onChanged();
      } else {
        setNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
      }
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!window.khaliduo || !pending || busy) return;
    setBusy(true);
    try {
      const result = await window.khaliduo.approveJobDescription(pending.id, pending.content_hash ?? null);
      dialogRef.current?.close();
      if (result.success) {
        setNotice({ kind: "success", text: t("jd.approve.done") });
        await load();
        onChanged();
      } else {
        setNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
        // HR changed it or it is no longer waiting: show what is there now.
        if (result.code === "JD_CHANGED" || result.code === "JD_NOT_WAITING") await load();
      }
    } finally {
      setBusy(false);
    }
  }

  async function savePdf(version: JdVersion) {
    const result = await window.khaliduo?.saveJobDescriptionPdf({
      versionId: version.id,
      number: version.number,
      title: version.job_title ?? undefined,
    });
    if (!result) return;
    if (result.success) {
      if (result.data?.saved) setNotice({ kind: "success", text: t("pr.docs.saved") });
    } else {
      setNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
    }
  }

  if (error && !view) {
    return (
      <p className="k-error" role="alert">
        {spec022ErrorText(error, t, language, "common.offline")}{" "}
        <button type="button" className="pg-link" onClick={() => void load()}>
          {t("common.retry")}
        </button>
      </p>
    );
  }
  if (!view) {
    return (
      <p className="pg-muted" role="status">
        {t("common.loading")}
      </p>
    );
  }
  if (!shown) return <p className="pg-empty">{view.waiting_for_hr ? t("jd.waitingForHr") : t("jd.none")}</p>;

  const whatChanged = pending?.what_changed ?? view.what_changed ?? null;
  const headings = sectionHeadings(shown);
  const commentCount = Array.from(comment).length;

  return (
    <div className="s22-jd">
      <div className="s22-jd-status">
        <span className="s22-jd-version">{t("jd.version", { number: shown.number })}</span>
        {pending ? (
          <StatePill tone="wait">{t("jd.waiting")}</StatePill>
        ) : (
          <StatePill tone="ok">{t("jd.inForce")}</StatePill>
        )}
        {!pending && inForce?.approved_at ? (
          <span className="pg-muted">{t("jd.approvedOn", { date: date(inForce.approved_at) })}</span>
        ) : null}
      </div>

      {notice ? <InlineMessage kind={notice.kind}>{notice.text}</InlineMessage> : null}

      {view.open_request ? (
        <p className="s22-callout s22-callout-quiet">
          {t("jd.openRequest", { date: date(view.open_request.created_at) })}
        </p>
      ) : null}

      {pending && whatChanged ? (
        <section className="s22-jd-changed" aria-labelledby={`${ids}-changed`}>
          <h4 id={`${ids}-changed`}>{t("jd.whatChanged")}</h4>
          <p dir="auto">{whatChanged}</p>
        </section>
      ) : null}

      {pending && previous ? (
        <button
          type="button"
          className="pg-btn pg-btn-sm s22-jd-toggle"
          aria-pressed={showChanges}
          onClick={() => setShowChanges(!showChanges)}
        >
          <i className="ri-mark-pen-line" aria-hidden="true" />
          {t("jd.compare.show")}
        </button>
      ) : null}

      <JdDocument version={shown} previous={previous} showChanges={Boolean(pending && previous && showChanges)} />

      <div className="s22-actions s22-jd-actions">
        {pending ? (
          <>
            <button
              type="button"
              className="pg-btn pg-btn-primary"
              disabled={busy}
              onClick={() => dialogRef.current?.showModal()}
            >
              <i className="ri-check-line" aria-hidden="true" />
              {t("jd.approve")}
            </button>
            <button
              type="button"
              className="pg-btn"
              aria-expanded={form === "changes"}
              onClick={() => (form === "changes" ? setForm(null) : openForm("changes"))}
            >
              {t("jd.requestChanges")}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="pg-btn" onClick={() => void savePdf(shown)}>
              <i className="ri-file-pdf-2-line" aria-hidden="true" />
              {t("jd.savePdf")}
            </button>
            {!view.open_request ? (
              <button
                type="button"
                className="pg-btn"
                aria-expanded={form === "edit"}
                onClick={() => (form === "edit" ? setForm(null) : openForm("edit"))}
              >
                {t("jd.requestEdit")}
              </button>
            ) : null}
          </>
        )}
      </div>

      {form ? (
        <form
          className="s22-inline-form"
          aria-labelledby={headingId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void sendForm();
          }}
        >
          {headings.length ? (
            <label>
              {t("jd.form.section")}
              <select value={section} onChange={(event) => setSection(event.target.value)}>
                <option value="">{t("jd.form.anySection")}</option>
                {headings.map((heading) => (
                  <option key={heading} value={heading}>
                    {heading}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label htmlFor={`${ids}-comment`}>{t("jd.form.comment")}</label>
          <textarea
            id={`${ids}-comment`}
            rows={4}
            required
            aria-invalid={commentError ? true : undefined}
            aria-describedby={`${ids}-count${commentError ? ` ${ids}-error` : ""}`}
            value={comment}
            onChange={(event) => {
              setComment(event.target.value);
              if (commentError) setCommentError(commentProblem(event.target.value));
            }}
            onBlur={() => comment && setCommentError(commentProblem(comment))}
          />
          <div className="s22-form-foot">
            <span id={`${ids}-count`} className="pg-muted">
              {t("common.characters", { count: commentCount, max: JD_COMMENT_MAX })}
            </span>
            {commentError ? (
              <small id={`${ids}-error`} className="k-error">
                {commentError}
              </small>
            ) : null}
          </div>
          <div className="s22-actions">
            <button type="submit" className="pg-btn pg-btn-primary pg-btn-sm" disabled={busy}>
              {busy ? t("common.sending") : t("jd.form.send")}
            </button>
            <button type="button" className="pg-btn pg-btn-sm" onClick={() => setForm(null)}>
              {t("common.cancel")}
            </button>
          </div>
        </form>
      ) : null}

      {pending ? (
        <dialog ref={dialogRef} className="s22-dialog" aria-labelledby={`${ids}-confirm`} aria-describedby={`${ids}-confirm-body`}>
          <h3 id={`${ids}-confirm`}>{t("jd.approve.confirmTitle")}</h3>
          <p id={`${ids}-confirm-body`}>
            {t("jd.approve.confirmBody", { number: pending.number, title: pending.job_title ?? "" })}
          </p>
          <div className="s22-actions">
            <button type="button" className="pg-btn pg-btn-primary" disabled={busy} onClick={() => void approve()}>
              {busy ? t("common.sending") : t("jd.approve.confirm")}
            </button>
            <button type="button" className="pg-btn" autoFocus onClick={() => dialogRef.current?.close()}>
              {t("common.cancel")}
            </button>
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
