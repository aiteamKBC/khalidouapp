// The portal's "Profile" tab (spec 022): the employee's own record, About me,
// job description, documents and correction requests. English or Arabic.
import { useEffect, useId, useRef, useState } from "react";
import { JobDescriptionSection } from "@/features/job-descriptions/employee/JobDescriptionSection";
import { formatDay, type ProfileStrings } from "../i18n";
import {
  ABOUT_ME_MAX,
  checkAboutMe,
  cleanAboutMe,
  jobDescriptionWaiting,
  type Profile,
} from "../model/profile";
import { useDocumentDownload, usePortalProfile, usePortalProfileActions } from "../queries/profile";
import { CorrectionDialog } from "./CorrectionDialog";
import { LanguageSwitch, useProfileLanguage } from "./ProfileLanguage";
import {
  CorrectionsList,
  DeviceSection,
  DocumentsSection,
  IdentityBand,
  ProfessionalSection,
  WorkSection,
} from "./ProfileSections";
import "./profile.css";

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

export default function EmployeeProfile({ token }: { token: string }) {
  const { language, setLanguage, t } = useProfileLanguage();
  const profile = usePortalProfile(token);
  const actions = usePortalProfileActions(token);
  const pdf = useDocumentDownload(token);
  const [dialog, setDialog] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (profile.isPending)
    return (
      <div className="pf" dir={t.dir} lang={t.lang}>
        <p role="status" className="pf-section pf-empty">
          {t.loading}
        </p>
      </div>
    );
  if (profile.isError || !profile.data)
    return (
      <div className="pf" dir={t.dir} lang={t.lang}>
        <div role="alert" className="pf-section">
          <p className="m-0">{t.loadFailed}</p>
          <button type="button" className="pf-btn mt-2" onClick={() => void profile.refetch()}>
            {t.retry}
          </button>
        </div>
      </div>
    );

  const data = profile.data;
  return (
    <div className="pf" dir={t.dir} lang={t.lang}>
      <IdentityBand
        t={t}
        profile={data}
        headingLevel={2}
        tools={<LanguageSwitch t={t} language={language} onChange={setLanguage} />}
        photoTools={
          data.editable.photo ? (
            <PhotoTools
              t={t}
              hasPhoto={Boolean(data.identity.photo_url)}
              busy={actions.update.isPending}
              onSave={(photo) =>
                actions.update.mutate(
                  { photo_url: photo },
                  { onSuccess: () => setNotice(t.identity.photoSaved) },
                )
              }
            />
          ) : null
        }
      />
      <p className="sr-only" role="status" aria-live="polite">
        {notice ?? ""}
      </p>

      {jobDescriptionWaiting(data) ? <p className="pf-waiting">{t.jd.waiting}</p> : null}

      <div className="pf-grid">
        <div className="pf-col">
          <WorkSection t={t} profile={data} />
          <ProfessionalSection t={t} profile={data} />
          {/* A card like the other sections; the document keeps its own paper look inside. */}
          <div className="pf-section pf-jd-card">
            <JobDescriptionSection source="portal" language={language} />
          </div>
          <DocumentsSection
            t={t}
            documents={data.documents ?? []}
            download={{
              run: (document) => pdf.mutate(document),
              pending: pdf.isPending ? (pdf.variables?.version_id ?? null) : null,
              failed: pdf.isError,
            }}
          />
        </div>
        <div className="pf-col">
          <AboutMeEditor
            t={t}
            profile={data}
            busy={actions.update.isPending}
            failed={actions.update.isError}
            onSave={(text) => actions.update.mutate({ about_me: text })}
          />
          <DeviceSection t={t} profile={data} own />
          <section className="pf-section" aria-labelledby="pf-corrections">
            <h2 id="pf-corrections">{t.sections.corrections}</h2>
            <p className="pf-meta mt-0">{t.corrections.intro}</p>
            <button
              type="button"
              className="pf-btn mb-2"
              data-primary="true"
              onClick={() => {
                actions.correction.reset();
                setDialog(true);
              }}
            >
              {t.corrections.request}
            </button>
            <CorrectionsList
              t={t}
              corrections={data.corrections ?? []}
              emptyText={t.corrections.empty}
            />
          </section>
        </div>
      </div>

      {dialog ? (
        <CorrectionDialog
          t={t}
          open
          busy={actions.correction.isPending}
          failed={actions.correction.isError}
          onClose={() => setDialog(false)}
          onSend={(body) =>
            actions.correction.mutate(body, {
              onSuccess: () => {
                setDialog(false);
                setNotice(t.dialog.sent);
              },
            })
          }
        />
      ) : null}
    </div>
  );
}

function PhotoTools({
  t,
  hasPhoto,
  busy,
  onSave,
}: {
  t: ProfileStrings;
  hasPhoto: boolean;
  busy: boolean;
  onSave: (photo: string | null) => void;
}) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      <div className="pf-photo-actions">
        <button
          type="button"
          className="pf-btn"
          disabled={busy}
          aria-describedby={`${id}-photo-hint${error ? ` ${id}-photo-error` : ""}`}
          onClick={() => input.current?.click()}
        >
          {t.identity.changePhoto}
        </button>
        <input
          ref={input}
          id={`${id}-photo`}
          type="file"
          tabIndex={-1}
          aria-hidden="true"
          accept={PHOTO_TYPES.join(",")}
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (!PHOTO_TYPES.includes(file.type) || file.size > PHOTO_MAX_BYTES) {
              setError(t.identity.photoTooBig);
              return;
            }
            const reader = new FileReader();
            reader.onload = () => {
              setError(null);
              onSave(String(reader.result));
            };
            reader.readAsDataURL(file);
          }}
        />
        {hasPhoto ? (
          <button type="button" className="pf-btn" disabled={busy} onClick={() => onSave(null)}>
            {t.identity.removePhoto}
          </button>
        ) : null}
        <span id={`${id}-photo-hint`} className="pf-hint">
          {t.identity.photoHint}
        </span>
      </div>
      {error ? (
        <p id={`${id}-photo-error`} role="alert" className="pf-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function AboutMeEditor({
  t,
  profile,
  busy,
  failed,
  onSave,
}: {
  t: ProfileStrings;
  profile: Profile;
  busy: boolean;
  failed: boolean;
  onSave: (text: string | null) => void;
}) {
  const id = useId();
  const saved = profile.about_me.text;
  const [draft, setDraft] = useState(saved ?? "");
  const [justSaved, setJustSaved] = useState(false);
  const check = checkAboutMe(draft, saved);
  useEffect(() => setDraft(saved ?? ""), [saved]);
  const updated = formatDay(t, profile.about_me.updated_at);

  if (!profile.editable.about_me)
    return (
      <section className="pf-section" aria-labelledby="pf-about">
        <h2 id="pf-about">{t.sections.about}</h2>
        <p className="pf-about-text" dir="auto">
          {saved || <span className="pf-empty">{t.about.empty}</span>}
        </p>
      </section>
    );

  return (
    <section className="pf-section" aria-labelledby="pf-about">
      <h2 id="pf-about">{t.sections.about}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (check.tooLong || !check.changed || busy) return;
          onSave(cleanAboutMe(draft));
          setJustSaved(true);
        }}
      >
        <label htmlFor={`${id}-about`} className="pf-meta">
          {t.about.label}
        </label>
        <textarea
          id={`${id}-about`}
          className="pf-textarea mt-1"
          dir="auto"
          value={draft}
          aria-invalid={check.tooLong}
          aria-describedby={`${id}-about-hint ${id}-about-count${check.tooLong ? ` ${id}-about-error` : ""}`}
          onChange={(event) => setDraft(event.target.value)}
        />
        <p id={`${id}-about-hint`} className="pf-hint m-0">
          {t.about.hint}
        </p>
        {check.tooLong ? (
          <p id={`${id}-about-error`} className="pf-error">
            {t.about.tooLong(-check.remaining)}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="pf-error">
            {t.errors.save}
          </p>
        ) : null}
        <div className="pf-about-foot">
          <span id={`${id}-about-count`} className="pf-counter" data-over={check.tooLong} dir="ltr">
            {t.about.counter(check.count, ABOUT_ME_MAX)}
          </span>
          <span className="flex items-center gap-2">
            <span id={`${id}-about-state`} role="status" className="pf-status">
              {justSaved && !busy && !failed && !check.changed ? t.about.saved : ""}
            </span>
            {!check.changed && !justSaved ? (
              <span id={`${id}-about-nochange`} className="pf-hint">
                {t.about.noChanges}
              </span>
            ) : null}
            <button
              type="submit"
              className="pf-btn"
              data-primary="true"
              disabled={busy || check.tooLong || !check.changed}
              aria-describedby={!check.changed && !justSaved ? `${id}-about-nochange` : undefined}
            >
              {busy ? t.about.saving : t.about.save}
            </button>
          </span>
        </div>
        {updated ? <p className="pf-meta mb-0 mt-1">{t.about.updated(updated)}</p> : null}
      </form>
    </section>
  );
}
