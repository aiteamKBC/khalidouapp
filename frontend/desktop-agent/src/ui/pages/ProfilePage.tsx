import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { useT, type MessageKey } from "../../i18n";
import type { Profile } from "../../types/spec022";
import {
  ABOUT_ME_MAX,
  CORRECTION_FIELDS,
  checkCorrection,
  textLength,
} from "../../../electron/services/agentInputValidation";
import { JobDescriptionPanel } from "./JobDescriptionPanel";
import { InlineMessage, LanguageToggle, Section, StatePill } from "./Spec022Common";
import { spec022ErrorText } from "./spec022Errors";
import "./spec022.css";

const STATUS_KEYS: Record<string, MessageKey> = {
  active: "pr.work.status.active",
  inactive: "pr.work.status.inactive",
  on_leave: "pr.work.status.on_leave",
};

/** Known statuses in the screen language; anything else as the server sent it. */
function statusLabel(t: (key: MessageKey) => string, status: string | null | undefined): string {
  if (!status) return "";
  const key = STATUS_KEYS[status];
  return key ? t(key) : status;
}

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase() ?? "")
    .join("");
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useT();
  return (
    <dl className="pg-dl s22-dl">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value === null || value === undefined || value === "" ? <span className="pg-muted">{t("common.notSet")}</span> : value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ProfilePage({
  identity,
  jobDescriptionWaiting,
  onChanged,
}: {
  identity: string;
  jobDescriptionWaiting: boolean;
  onChanged: () => void;
}) {
  const { t, dir, language, date } = useT();
  const ids = useId();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<{ code?: string; message?: string } | null>(null);
  const [aboutMe, setAboutMe] = useState("");
  const [aboutNotice, setAboutNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [savingAbout, setSavingAbout] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [correction, setCorrection] = useState({ field: "job_title", value: "", comment: "" });
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [correctionNotice, setCorrectionNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [sendingCorrection, setSendingCorrection] = useState(false);
  const [docsNotice, setDocsNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!identity) return;
    const result = await window.khaliduo?.getProfile();
    if (!result) return;
    if (result.success && result.data) {
      setProfile(result.data);
      setAboutMe(result.data.about_me?.text ?? "");
      setPhotoFailed(false);
      setError(null);
    } else {
      setError({ code: result.code, message: result.message });
    }
  }, [identity]);

  useEffect(() => {
    setProfile(null);
    void load();
  }, [load]);

  async function saveAbout() {
    if (!window.khaliduo || savingAbout) return;
    if (textLength(aboutMe.trim()) > ABOUT_ME_MAX) {
      setAboutNotice({ kind: "error", text: t("pr.about.tooLong") });
      return;
    }
    setSavingAbout(true);
    setAboutNotice(null);
    try {
      const result = await window.khaliduo.updateProfile({ aboutMe });
      if (result.success) {
        setAboutNotice({ kind: "success", text: t("pr.about.saved") });
        await load();
      } else {
        setAboutNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
      }
    } finally {
      setSavingAbout(false);
    }
  }

  async function sendCorrection() {
    if (!window.khaliduo || sendingCorrection) return;
    if (!correction.value.trim()) {
      setCorrectionError(t("pr.corr.valueRequired"));
      document.getElementById(`${ids}-corr-value`)?.focus();
      return;
    }
    // Same rules and unit (code points) as the main-process validator.
    const checked = checkCorrection({
      field: correction.field,
      requestedValue: correction.value,
      comment: correction.comment || undefined,
    });
    if (!checked.ok) {
      const text = spec022ErrorText({ code: checked.error }, t, language);
      if (checked.error === "VALUE_TOO_LONG") {
        setCorrectionError(text);
        document.getElementById(`${ids}-corr-value`)?.focus();
      } else {
        setCorrectionNotice({ kind: "error", text });
      }
      return;
    }
    setCorrectionError(null);
    setSendingCorrection(true);
    setCorrectionNotice(null);
    try {
      const result = await window.khaliduo.requestProfileCorrection({
        field: correction.field,
        requestedValue: correction.value,
        comment: correction.comment || undefined,
      });
      if (result.success) {
        setCorrection({ field: correction.field, value: "", comment: "" });
        setCorrectionNotice({ kind: "success", text: t("pr.corr.sent") });
        await load();
      } else {
        setCorrectionNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
      }
    } finally {
      setSendingCorrection(false);
    }
  }

  async function saveDocument(versionId: string, number: number, title: string | null | undefined) {
    const result = await window.khaliduo?.saveJobDescriptionPdf({ versionId, number, title: title ?? undefined });
    if (!result) return;
    if (!result.success) setDocsNotice({ kind: "error", text: spec022ErrorText(result, t, language) });
    else if (result.data?.saved) setDocsNotice({ kind: "success", text: t("pr.docs.saved") });
  }

  const changed = useCallback(() => {
    void load();
    onChanged();
  }, [load, onChanged]);

  const header = (
    <header className="pg-head pg-head-row">
      <div>
        <h1 id={`${ids}-title`}>{t("pr.title")}</h1>
        <p>{t("pr.subtitle")}</p>
      </div>
      <LanguageToggle />
    </header>
  );

  if (!profile) {
    return (
      <section className="app-page pg-page s22-page" dir={dir} lang={language} aria-labelledby={`${ids}-title`}>
        {header}
        {error ? (
          <p className="k-error" role="alert">
            {spec022ErrorText(error, t, language, "common.offline")}{" "}
            <button type="button" className="pg-link" onClick={() => void load()}>
              {t("common.retry")}
            </button>
          </p>
        ) : (
          <p className="pg-muted" role="status">
            {t("common.loading")}
          </p>
        )}
      </section>
    );
  }

  const { identity: person, work, professional, device } = profile;
  const schedule = work?.schedule;
  const stack = Array.isArray(professional?.stack) ? professional?.stack.join(", ") : professional?.stack;
  const aboutLength = textLength(aboutMe);
  const canEditAbout = profile.editable?.about_me !== false;
  const documents = profile.documents ?? profile.job_description?.documents ?? [];
  const jdWaiting = jobDescriptionWaiting || Boolean(profile.job_description?.pending);

  return (
    <section className="app-page pg-page s22-page" dir={dir} lang={language} aria-labelledby={`${ids}-title`}>
      {header}

      {jdWaiting ? (
        <div className="s22-callout" role="status">
          <i className="ri-file-text-line" aria-hidden="true" />
          <p>{t("pr.banner")}</p>
          <button
            type="button"
            className="pg-btn pg-btn-sm"
            onClick={() => {
              const target = document.getElementById(`${ids}-jd`);
              target?.scrollIntoView({ block: "start" });
              target?.focus({ preventScroll: true });
            }}
          >
            {t("pr.banner.open")}
          </button>
        </div>
      ) : null}

      <section className="tp-card pg-card s22-identity" aria-labelledby={`${ids}-name`}>
        <span className="s22-avatar" aria-hidden={person.photo_url && !photoFailed ? undefined : true}>
          {person.photo_url && !photoFailed ? (
            <img
              src={person.photo_url}
              alt={t("pr.identity.photoAlt", { name: person.name })}
              onError={() => setPhotoFailed(true)}
            />
          ) : (
            initialsOf(person.name)
          )}
        </span>
        <div className="s22-identity-copy">
          <h2 id={`${ids}-name`}>{person.name}</h2>
          {person.job_title ? <p className="s22-identity-title">{person.job_title}</p> : null}
          <dl className="s22-facts">
            <div>
              <dt>{t("pr.identity.code")}</dt>
              <dd>{person.employee_code || t("common.notSet")}</dd>
            </div>
            <div>
              <dt>{t("pr.identity.email")}</dt>
              <dd dir="ltr">{person.email || t("common.notSet")}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="s22-columns">
        <div className="s22-column">
          <Section id={`${ids}-work`} title={t("pr.work.heading")}>
            <Facts
              rows={[
                [t("pr.work.teams"), (work?.teams ?? []).map((team) => team.name).join(", ")],
                [t("pr.work.leaders"), (work?.team_leaders ?? []).map((leader) => leader.name).join(", ")],
                [t("pr.work.joined"), date(work?.join_date)],
                [
                  t("pr.work.service"),
                  work?.service ? t("pr.work.serviceValue", { years: work.service.years, months: work.service.months }) : "",
                ],
                [t("pr.work.status"), statusLabel(t, work?.status)],
                [t("pr.work.timeZone"), work?.time_zone ?? ""],
                [
                  t("pr.work.schedule"),
                  schedule
                    ? [
                        schedule.shift_start && schedule.shift_end ? `${schedule.shift_start}–${schedule.shift_end}` : "",
                        schedule.weekly_minutes
                          ? t("pr.work.weekly", { hours: Math.round((schedule.weekly_minutes / 60) * 10) / 10 })
                          : "",
                      ]
                        .filter(Boolean)
                        .join(", ")
                    : "",
                ],
                [
                  t("pr.work.leave"),
                  work?.leave && work.leave.allowance_days !== null && work.leave.allowance_days !== undefined
                    ? t("pr.work.leaveValue", {
                        balance: work.leave.balance_days ?? 0,
                        allowance: work.leave.allowance_days,
                      })
                    : "",
                ],
              ]}
            />
          </Section>

          <Section id={`${ids}-pro`} title={t("pr.pro.heading")}>
            <Facts
              rows={[
                [t("pr.pro.specialisation"), professional?.specialisation ?? ""],
                [t("pr.pro.seniority"), professional?.seniority ?? ""],
                [t("pr.pro.stack"), stack ?? ""],
              ]}
            />
          </Section>

          <Section id={`${ids}-device`} title={t("pr.device.heading")}>
            {device ? (
              <Facts
                rows={[
                  [t("pr.device.name"), device.name ?? ""],
                  [t("pr.device.version"), device.agent_version ?? ""],
                ]}
              />
            ) : (
              <p className="pg-empty">{t("pr.device.none")}</p>
            )}
          </Section>
        </div>

        <div className="s22-column">
          <Section id={`${ids}-about`} title={t("pr.about.heading")}>
            <form
              className="s22-inline-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveAbout();
              }}
            >
              <label htmlFor={`${ids}-about-text`}>{t("pr.about.label")}</label>
              <textarea
                dir="auto"
                id={`${ids}-about-text`}
                rows={5}
                aria-invalid={textLength(aboutMe.trim()) > ABOUT_ME_MAX ? true : undefined}
                disabled={!canEditAbout}
                aria-describedby={`${ids}-about-count`}
                value={aboutMe}
                onChange={(event) => setAboutMe(event.target.value)}
              />
              <div className="s22-form-foot">
                <span id={`${ids}-about-count`} className="pg-muted">
                  {t("common.characters", { count: aboutLength, max: "1,000" })}
                </span>
                {profile.about_me?.updated_at ? (
                  <span className="pg-muted">{t("pr.about.updated", { date: date(profile.about_me.updated_at) })}</span>
                ) : null}
              </div>
              {aboutNotice ? <InlineMessage kind={aboutNotice.kind}>{aboutNotice.text}</InlineMessage> : null}
              {canEditAbout ? (
                <div className="s22-actions">
                  <button type="submit" className="pg-btn pg-btn-primary pg-btn-sm" disabled={savingAbout}>
                    {savingAbout ? t("common.saving") : t("common.save")}
                  </button>
                </div>
              ) : null}
            </form>
          </Section>

          <Section id={`${ids}-docs`} title={t("pr.docs.heading")}>
            {documents.length === 0 ? (
              <p className="pg-empty">{t("pr.docs.empty")}</p>
            ) : (
              <>
              {docsNotice ? <InlineMessage kind={docsNotice.kind}>{docsNotice.text}</InlineMessage> : null}
              <ul className="s22-rows">
                {documents.map((doc) => (
                  <li key={doc.version_id} className="s22-row">
                    <div className="s22-row-main">
                      <strong>{t("pr.docs.item", { number: doc.number })}</strong>
                      <span>
                        {doc.job_title ? `${doc.job_title}, ` : ""}
                        {doc.approved_at ? t("pr.docs.approved", { date: date(doc.approved_at) }) : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="pg-btn pg-btn-xs"
                      aria-label={`${t("pr.docs.save")}: ${t("pr.docs.item", { number: doc.number })}`}
                      onClick={() => void saveDocument(doc.version_id, doc.number, doc.job_title)}
                    >
                      <i className="ri-file-pdf-2-line" aria-hidden="true" />
                      {t("pr.docs.save")}
                    </button>
                  </li>
                ))}
              </ul>
              </>
            )}
          </Section>
        </div>
      </div>

      <section className="tp-card pg-card s22-section s22-jd-card" id={`${ids}-jd`} tabIndex={-1} aria-labelledby={`${ids}-jd-title`}>
        <div className="pg-card-head">
          <div>
            <h2 id={`${ids}-jd-title`}>{t("jd.heading")}</h2>
          </div>
        </div>
        <JobDescriptionPanel identity={identity} headingId={`${ids}-jd-title`} onChanged={changed} />
      </section>

      <Section id={`${ids}-corr`} title={t("pr.corr.heading")} description={t("pr.corr.intro")}>
        <form
          className="s22-inline-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void sendCorrection();
          }}
        >
          <div className="pg-grid">
            <label>
              {t("pr.corr.field")}
              <select
                value={correction.field}
                onChange={(event) => setCorrection({ ...correction, field: event.target.value })}
              >
                {CORRECTION_FIELDS.map((field) => (
                  <option key={field} value={field}>
                    {t(`pr.field.${field}` as MessageKey)}
                  </option>
                ))}
              </select>
            </label>
            <div className="s22-field">
              <label htmlFor={`${ids}-corr-value`}>{t("pr.corr.value")}</label>
              <input
                id={`${ids}-corr-value`}
                required
                aria-invalid={correctionError ? true : undefined}
                aria-describedby={correctionError ? `${ids}-corr-error` : undefined}
                value={correction.value}
                onChange={(event) => {
                  setCorrection({ ...correction, value: event.target.value });
                  if (correctionError && event.target.value.trim()) setCorrectionError(null);
                }}
              />
              {correctionError ? (
                <small id={`${ids}-corr-error`} className="k-error">
                  {correctionError}
                </small>
              ) : null}
            </div>
            <label className="pg-wide">
              {t("pr.corr.comment")}
              <textarea
                rows={2}
                value={correction.comment}
                onChange={(event) => setCorrection({ ...correction, comment: event.target.value })}
              />
            </label>
          </div>
          {correctionNotice ? <InlineMessage kind={correctionNotice.kind}>{correctionNotice.text}</InlineMessage> : null}
          <div className="s22-actions">
            <button type="submit" className="pg-btn pg-btn-sm" disabled={sendingCorrection}>
              {sendingCorrection ? t("common.sending") : t("pr.corr.send")}
            </button>
          </div>
        </form>
        {profile.corrections && profile.corrections.length > 0 ? (
          <>
            <h3 className="s22-subhead">{t("pr.corr.list")}</h3>
            <ul className="s22-rows">
              {profile.corrections.map((item) => (
                <li key={item.id} className="s22-row">
                  <div className="s22-row-main">
                    <strong>
                      {(CORRECTION_FIELDS as readonly string[]).includes(item.field)
                        ? t(`pr.field.${item.field}` as MessageKey)
                        : item.field}
                    </strong>
                    <span>
                      {item.requested_value}
                      {item.created_at ? `, ${date(item.created_at)}` : ""}
                    </span>
                  </div>
                  <StatePill tone={item.status === "done" ? "ok" : "wait"}>
                    {item.status === "done" ? t("pr.corr.status.done") : t("pr.corr.status.open")}
                  </StatePill>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Section>
    </section>
  );
}
