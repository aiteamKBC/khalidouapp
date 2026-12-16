// Admin view of an employee's Profile (spec 022). HR and general admins see
// everything; a team leader sees his team members' work details only (the
// server leaves out the job description, documents and corrections).
import { Link } from "@tanstack/react-router";
import { BackButton } from "@/components/ui/back-button";
import { useAuth } from "@/lib/auth";
import {
  errorStatus,
  useAdminProfile,
  useCompanyTimeZone,
  useDocumentDownload,
} from "../queries/profile";
import { LanguageSwitch, useProfileLanguage } from "./ProfileLanguage";
import {
  AboutText,
  CorrectionsList,
  DeviceSection,
  DocumentsSection,
  IdentityBand,
  JobDescriptionSummary,
  ProfessionalSection,
  WorkSection,
} from "./ProfileSections";
import "./profile.css";

export function AdminProfile({ employeeId }: { employeeId: string }) {
  const { user } = useAuth();
  const { language, setLanguage, t } = useProfileLanguage();
  const profile = useAdminProfile(user?.id, employeeId);
  const pdf = useDocumentDownload();
  // HR timestamps read in the company zone, like the other HR screens.
  const timeZone = useCompanyTimeZone(profile.data?.viewer === "hr");
  const status = profile.isError ? errorStatus(profile.error) : null;

  return (
    <div className="pf mx-auto w-full max-w-6xl" dir={t.dir} lang={t.lang}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <BackButton fallbackHref="/people" />
        <LanguageSwitch t={t} language={language} onChange={setLanguage} />
      </div>
      {profile.isPending ? (
        <p role="status" className="pf-section pf-empty">
          {t.loading}
        </p>
      ) : profile.isError || !profile.data ? (
        <div role="alert" className="pf-section">
          <h1 className="pf-name">{t.admin.title}</h1>
          <p className="mt-2">
            {status === 403 ? t.admin.notAllowed : status === 404 ? t.admin.notFound : t.loadFailed}
          </p>
          {status !== 403 && status !== 404 ? (
            <button type="button" className="pf-btn" onClick={() => void profile.refetch()}>
              {t.retry}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <IdentityBand t={t} profile={profile.data} headingLevel={1} />
          {profile.data.viewer === "leader" ? (
            <p className="pf-meta mt-3">{t.admin.leaderNote}</p>
          ) : null}
          <div className="pf-grid">
            <div className="pf-col">
              <WorkSection t={t} profile={profile.data} />
              <ProfessionalSection t={t} profile={profile.data} />
              {profile.data.viewer === "hr" ? (
                <>
                  <JobDescriptionSummary t={t} profile={profile.data} />
                  <DocumentsSection
                    t={t}
                    documents={profile.data.documents ?? []}
                    timeZone={timeZone}
                    download={{
                      run: (document) => pdf.mutate(document),
                      pending: pdf.isPending ? (pdf.variables?.version_id ?? null) : null,
                      failed: pdf.isError,
                    }}
                  />
                </>
              ) : null}
            </div>
            <div className="pf-col">
              <AboutText t={t} profile={profile.data} />
              <DeviceSection t={t} profile={profile.data} own={false} />
              {profile.data.viewer === "hr" ? (
                <section className="pf-section" aria-labelledby="pf-corrections">
                  <div className="pf-section-head">
                    <h2 id="pf-corrections">{t.sections.corrections}</h2>
                    <Link className="pf-btn" to="/people/queue">
                      {t.queue.title}
                    </Link>
                  </div>
                  <CorrectionsList
                    t={t}
                    corrections={profile.data.corrections ?? []}
                    emptyText={t.corrections.emptyOther}
                    timeZone={timeZone}
                  />
                </section>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
