// Read-only Profile sections shared by the employee portal and the admin view.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { formatDay, formatNumber, type ProfileStrings } from "../i18n";
import {
  hoursAndMinutes,
  initials,
  orderedDays,
  safeDownloadPath,
  type Profile,
  type ProfileCorrection,
  type ProfileDocument,
} from "../model/profile";

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const orNotSet = (t: ProfileStrings, value: ReactNode) =>
  value === null || value === undefined || value === "" ? (
    <span className="pf-empty">{t.notSet}</span>
  ) : (
    value
  );

export function Photo({ t, name, url }: { t: ProfileStrings; name: string; url: string | null }) {
  return url ? (
    <img className="pf-photo" src={url} alt={t.identity.photoAlt(name)} />
  ) : (
    <div className="pf-photo" role="img" aria-label={t.identity.photoAlt(name)}>
      <span aria-hidden="true">{initials(name)}</span>
    </div>
  );
}

export function IdentityBand({
  t,
  profile,
  headingLevel = 1,
  photoTools,
  tools,
}: {
  t: ProfileStrings;
  profile: Profile;
  headingLevel?: 1 | 2;
  photoTools?: ReactNode;
  tools?: ReactNode;
}) {
  const { identity, work } = profile;
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const team = work.teams[0]?.name;
  return (
    <section className="pf-band" aria-labelledby="pf-name">
      <div>
        <Photo t={t} name={identity.name} url={identity.photo_url} />
      </div>
      <div className="min-w-0">
        {/* <bdi> isolates a Latin name inside an Arabic page without turning the
            whole line LTR, so the name block stays aligned beside the avatar. */}
        <Heading id="pf-name" className="pf-name">
          <bdi>{identity.name}</bdi>
        </Heading>
        <p className="pf-title">
          {identity.job_title ? (
            <bdi>{identity.job_title}</bdi>
          ) : (
            <span className="pf-empty">{t.identity.noTitle}</span>
          )}
          {team ? (
            <>
              <span aria-hidden="true">{t.dir === "rtl" ? "، " : ", "}</span>
              <bdi>{team}</bdi>
            </>
          ) : null}
        </p>
        {work.service ? (
          <p className="pf-tenure">
            {t.work.serviceText(work.service.years, work.service.months)}
            {work.join_date ? (
              <span className="pf-meta">
                {" "}
                ({t.work.joined} {formatDay(t, work.join_date)})
              </span>
            ) : null}
          </p>
        ) : null}
        <dl className="pf-ids">
          <div>
            <dt>{t.identity.code}</dt>
            <dd>
              <bdi dir="ltr">{identity.employee_code}</bdi>
            </dd>
          </div>
          <div>
            <dt>{t.identity.email}</dt>
            <dd>
              <bdi dir="ltr">{identity.email}</bdi>
            </dd>
          </div>
        </dl>
        {photoTools}
      </div>
      {tools ? <div className="pf-band-tools">{tools}</div> : null}
    </section>
  );
}

export function WorkSection({ t, profile }: { t: ProfileStrings; profile: Profile }) {
  const { work } = profile;
  const schedule = work.schedule;
  const days = orderedDays(schedule.working_days);
  const weekly = hoursAndMinutes(schedule.weekly_minutes);
  const hours =
    schedule.shift_start && schedule.shift_end
      ? t.work.hours(schedule.shift_start, schedule.shift_end)
      : schedule.type === "flexible"
        ? t.work.anyHour
        : null;
  return (
    <section className="pf-section" aria-labelledby="pf-work">
      <h2 id="pf-work">{t.sections.work}</h2>
      <dl className="pf-facts">
        <Fact label={t.work.teams}>
          {work.teams.length ? (
            <ul className="pf-chips">
              {work.teams.map((team) => (
                <li key={team.id} dir="auto">
                  {team.name}
                </li>
              ))}
            </ul>
          ) : (
            orNotSet(t, null)
          )}
        </Fact>
        <Fact label={t.work.leaders}>
          {orNotSet(
            t,
            work.team_leaders.map((leader) => leader.name).join(t.dir === "rtl" ? "، " : ", "),
          )}
        </Fact>
        <Fact label={t.work.joined}>{orNotSet(t, formatDay(t, work.join_date))}</Fact>
        <Fact label={t.work.status}>{t.work.statusNames[work.status] ?? work.status}</Fact>
        <Fact label={t.work.timeZone}>
          <span dir="ltr">{work.time_zone}</span>
        </Fact>
        <Fact label={t.work.schedule}>
          {t.work.scheduleType[schedule.type] ?? schedule.type}
          {hours ? (
            <>
              <br />
              <span className="pf-meta">{hours}</span>
            </>
          ) : null}
        </Fact>
        <Fact label={t.work.days}>
          {days.length ? (
            <ul className="pf-chips">
              {days.map((day) => (
                <li key={day}>{t.work.dayNames[day]}</li>
              ))}
            </ul>
          ) : (
            orNotSet(t, null)
          )}
        </Fact>
        <Fact label={t.work.weekly}>
          {orNotSet(t, weekly ? t.work.weeklyText(weekly.hours, weekly.minutes) : null)}
        </Fact>
        {work.leave ? (
          <Fact label={t.work.leave(work.leave.year)}>
            {t.work.leaveText(
              formatNumber(t, work.leave.balance_days),
              formatNumber(t, work.leave.allowance_days),
            )}
          </Fact>
        ) : null}
      </dl>
    </section>
  );
}

export function ProfessionalSection({ t, profile }: { t: ProfileStrings; profile: Profile }) {
  const { professional } = profile;
  return (
    <section className="pf-section" aria-labelledby="pf-professional">
      <h2 id="pf-professional">{t.sections.professional}</h2>
      <dl className="pf-facts">
        <Fact label={t.professional.specialisation}>
          <span dir="auto">{orNotSet(t, professional.specialisation)}</span>
        </Fact>
        <Fact label={t.professional.seniority}>
          <span dir="auto">{orNotSet(t, professional.seniority)}</span>
        </Fact>
        <Fact label={t.professional.stack}>
          <span dir="auto">{orNotSet(t, professional.stack)}</span>
        </Fact>
      </dl>
    </section>
  );
}

export function AboutText({ t, profile }: { t: ProfileStrings; profile: Profile }) {
  return (
    <section className="pf-section" aria-labelledby="pf-about">
      <h2 id="pf-about">{t.sections.about}</h2>
      {profile.about_me.text ? (
        <p className="pf-about-text" dir="auto">
          {profile.about_me.text}
        </p>
      ) : (
        <p className="pf-empty">{t.about.empty}</p>
      )}
    </section>
  );
}

export function DeviceSection({
  t,
  profile,
  own,
}: {
  t: ProfileStrings;
  profile: Profile;
  own: boolean;
}) {
  return (
    <section className="pf-section" aria-labelledby="pf-device">
      <h2 id="pf-device">{t.sections.device}</h2>
      {profile.device ? (
        <p className="m-0">
          <span dir="auto">{profile.device.name}</span>
          <br />
          <span className="pf-meta" dir="ltr">
            {t.device.version(profile.device.agent_version)}
          </span>
        </p>
      ) : (
        <p className="pf-empty m-0">{own ? t.device.none : t.device.noneOther}</p>
      )}
    </section>
  );
}

export type DocumentDownload = {
  run: (document: ProfileDocument) => void;
  /** The document being prepared, if any. */
  pending: string | null;
  failed: boolean;
};

export function DocumentsSection({
  t,
  documents,
  download,
  timeZone,
}: {
  t: ProfileStrings;
  documents: ProfileDocument[];
  /** The company zone on HR screens; the viewer's zone otherwise. */
  timeZone?: string | null;
  /** PDFs need the signed-in session, so they are fetched, never plain links. */
  download: DocumentDownload;
}) {
  return (
    <section className="pf-section" aria-labelledby="pf-documents">
      <h2 id="pf-documents">{t.sections.documents}</h2>
      {documents.length === 0 ? (
        <p className="pf-empty m-0">{t.documents.empty}</p>
      ) : (
        <ul className="pf-list">
          {documents.map((document) => {
            const href = safeDownloadPath(document.download_path);
            // In the reader's language; the server's `title` is English.
            const title = document.job_title
              ? `${t.sections.jobDescription}: ${document.job_title}`
              : t.sections.jobDescription;
            const approved = formatDay(t, document.approved_at, timeZone);
            return (
              <li key={document.version_id}>
                <div className="pf-list-main">
                  <span className="pf-list-value" dir="auto">
                    {title}
                  </span>
                  <span className="pf-meta">{t.documents.version(document.number)}</span>
                </div>
                {approved ? <div className="pf-meta">{t.documents.approved(approved)}</div> : null}
                {href ? (
                  <button
                    type="button"
                    className="pf-btn mt-1"
                    data-download-path={href}
                    disabled={download.pending !== null}
                    aria-busy={download.pending === document.version_id || undefined}
                    onClick={() => download.run(document)}
                  >
                    {download.pending === document.version_id
                      ? t.documents.downloading
                      : t.documents.download(t.sections.jobDescription)}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {download.failed ? (
        <p role="alert" className="pf-meta mb-0">
          {t.documents.failed}
        </p>
      ) : null}
    </section>
  );
}

export function CorrectionsList({
  t,
  corrections,
  emptyText,
  timeZone,
}: {
  t: ProfileStrings;
  corrections: ProfileCorrection[];
  emptyText: string;
  /** The company zone on HR screens; the viewer's zone otherwise. */
  timeZone?: string | null;
}) {
  if (!corrections.length) return <p className="pf-empty m-0">{emptyText}</p>;
  return (
    <ul className="pf-list">
      {corrections.map((item) => (
        <li key={item.id}>
          <div className="pf-list-main">
            <span className="pf-list-value" title={item.requested_value}>
              <strong>{t.fields[item.field] ?? item.field}</strong>{" "}
              <span dir="auto">{item.requested_value}</span>
            </span>
            <span className="pf-pill" data-state={item.status}>
              {item.status === "open" ? t.corrections.open : t.corrections.done}
            </span>
          </div>
          <div className="pf-meta">
            {t.corrections.sent(formatDay(t, item.created_at, timeZone) ?? "")}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** HR's short job description status (the employee sees agent W's full section). */
export function JobDescriptionSummary({ t, profile }: { t: ProfileStrings; profile: Profile }) {
  const jd = profile.job_description;
  const inForce = jd?.in_force?.number;
  const pending = jd?.pending?.number;
  const waitingForHr = jd?.waiting_for_hr === true;
  const jdId = typeof jd?.job_description_id === "string" ? jd.job_description_id : null;
  return (
    <section className="pf-section" aria-labelledby="pf-jd">
      <div className="pf-section-head">
        <h2 id="pf-jd">{t.sections.jobDescription}</h2>
        {jdId ? (
          <Link className="pf-btn" to="/people/job-descriptions/$id" params={{ id: jdId }}>
            {t.jd.openOne}
          </Link>
        ) : (
          <Link className="pf-btn" to="/people/job-descriptions">
            {t.jd.open}
          </Link>
        )}
      </div>
      {inForce || pending || waitingForHr ? (
        <ul className="pf-list">
          {inForce ? <li>{t.jd.inForce(inForce)}</li> : null}
          {pending ? <li>{t.jd.pending(pending)}</li> : null}
          {waitingForHr && !pending ? <li>{t.jd.waitingForHr}</li> : null}
        </ul>
      ) : (
        <p className="pf-empty m-0">{t.jd.none}</p>
      )}
    </section>
  );
}
