import { useEffect } from "react";
import { candidateNoticeView } from "../../model/stationCandidate";
import { looksArabic } from "../../model/employeeLanguage";
import { stationOutcome } from "../../queries/station";
import { useCandidateExams } from "../../queries/stationCandidate";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/**
 * What happens to a candidate's answers, shown once per sign-in
 * before his first exam. The words come from the server (the list response);
 * one "I understand" moves on to the exam list.
 */
export function StationCandidateNotice({
  candidateName,
  onAccepted,
  onCodeRequired,
  onSignOut,
  onSessionEnded,
  onDevice,
}: {
  candidateName: string;
  onAccepted: () => void;
  onCodeRequired: (notice?: string) => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
}) {
  const { t } = useStationLanguage();
  // Filled by the unlock call; read again only if it is somehow missing.
  const list = useCandidateExams();
  const notice = candidateNoticeView(list.data?.notice);

  const failure = list.error;
  useEffect(() => {
    if (!failure) return;
    const outcome = stationOutcome(failure, "code");
    if (outcome.action === "codeRequired") onCodeRequired(outcome.message);
    else if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "pairing" || outcome.action === "disabled")
      onDevice(outcome.action);
  }, [failure, onCodeRequired, onSessionEnded, onDevice]);

  if (!notice) {
    if (list.isError)
      return (
        <section className="xs-paper xs-narrow" aria-labelledby="xs-cnotice-error">
          <h1 id="xs-cnotice-error" className="xs-title">
            {t.station.examsDidntLoad}
          </h1>
          <p className="xs-lead">{stationMessage(t, stationOutcome(list.error, "code").message)}</p>
          <div className="xs-row">
            <button type="button" className="xs-primary" onClick={() => void list.refetch()}>
              {t.station.tryAgain}
            </button>
            <button type="button" className="xs-link" onClick={onSignOut}>
              {t.station.signOut}
            </button>
          </div>
        </section>
      );
    return (
      <p className="xs-quiet" role="status">
        {t.station.loadingExams}
      </p>
    );
  }

  // The server sends the notice in English and Arabic. If an Arabic sentence is
  // missing, the English one is shown marked as English (left to right).
  const arabic = t.lang === "ar";
  const line = (english: string, translated: string) =>
    arabic && translated
      ? { text: translated, dir: "rtl" as const, lang: "ar" }
      : arabic && !looksArabic(english)
        ? { text: english, dir: "ltr" as const, lang: "en" }
        : { text: english, dir: "auto" as const, lang: undefined };
  const rows = [
    [t.station.noticeKeep, line(notice.collected, notice.ar.collected)],
    [t.station.noticeWho, line(notice.whoSees, notice.ar.whoSees)],
    [t.station.noticeDeleted, line(notice.deletion, notice.ar.deletion)],
  ] as const;

  return (
    <section className="xs-paper xs-narrow xs-cnotice" aria-labelledby="xs-cnotice-title">
      <p className="xs-hello">{t.station.signedInAs(candidateName)}</p>
      <h1 id="xs-cnotice-title" className="xs-title" dir="auto">
        {arabic ? t.station.noticeHeading : notice.heading}
      </h1>
      <dl className="xs-cnotice-list">
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd dir={value.dir} lang={value.lang}>
              {value.text}
            </dd>
          </div>
        ))}
      </dl>
      <div className="xs-row">
        <button type="button" className="xs-primary" autoFocus onClick={onAccepted}>
          {t.station.understand}
        </button>
        <button type="button" className="xs-link" onClick={onSignOut}>
          {t.station.signOut}
        </button>
      </div>
    </section>
  );
}
