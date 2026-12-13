// E5 (survey): the monthly staff survey (no name or employee ID stored with answers). Answers stay in this page's
// memory until sent; nothing is saved as a draft and no response id comes
// back. Tracker screenshots pause while this is open. Its images are fetched
// all at once when the form loads, never when an answer is chosen.
//
// The language switch changes the whole page (direction, every label, the
// questions and the notice). Strings come from i18n/en.ts and ar.ts.
import { useMemo, useState } from "react";
import { pick, stringsFor, type Strings } from "../../i18n";
import type { Language } from "../../model/contracts";
import { capMinutes, surveyBody, type SurveyAnswers } from "../../model/employeeAssessments";
import { languageName } from "../../model/employeeLanguage";
import { sheetSummary } from "../../model/stationAnswers";
import {
  errorCode,
  errorText,
  useCapturePause,
  useEmployeeSurvey,
  useSurveyFigures,
  useSurveySubmit,
} from "../../queries/employee";
import { QuestionBody } from "../station/QuestionBody";
import { CapturePauseNotice } from "./CapturePauseNotice";
import { Localized, PlayerFrame } from "./PlayerFrame";

const NO_FIGURES: string[] = [];

function LanguageSwitch({
  t,
  language,
  onChange,
}: {
  t: Strings;
  language: Language;
  onChange: (language: Language) => void;
}) {
  return (
    <div role="radiogroup" aria-label={t.languageLabel} className="ea-toggle">
      {(["en", "ar"] as Language[]).map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={language === option}
          lang={option}
          dir={option === "ar" ? "rtl" : "ltr"}
          onClick={() => onChange(option)}
        >
          {languageName(option)}
        </button>
      ))}
    </div>
  );
}

export default function EmployeeSurvey({ token, onClose }: { token: string; onClose: () => void }) {
  const [language, setLanguage] = useState<Language>("en");
  const t = stringsFor(language);
  const survey = useEmployeeSurvey(token, language);
  const figures = useSurveyFigures(token, survey.data?.figures ?? NO_FIGURES);
  const submit = useSurveySubmit(token);
  // Keyed by section code, then question id: two sections may share an id.
  const [answers, setAnswers] = useState<SurveyAnswers>({});
  const [team, setTeam] = useState("");
  const [step, setStep] = useState(0);
  const [sent, setSent] = useState(false);
  const [already, setAlready] = useState(false);
  // Screenshots pause only while answers can be on screen: the pause ends once
  // the answers are accepted (or were already sent this month).
  // Questions show only once his desktop confirms the pause (gate "ready").
  const pause = useCapturePause(token, sent || already ? null : "survey");

  const sections = useMemo(() => survey.data?.sections ?? [], [survey.data]);
  const ids = useMemo(
    () =>
      sections.flatMap((section) =>
        section.items.map((item) => `${section.instrument_code}:${item.original_id}`),
      ),
    [sections],
  );
  const flat = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(answers).flatMap(([code, values]) =>
          Object.entries(values).map(([id, value]) => [`${code}:${id}`, value]),
        ),
      ),
    [answers],
  );
  const summary = sheetSummary(ids, flat, []);

  const renderFigure = (assetId: string, alt: string) => {
    const figure = figures[assetId];
    if (figure?.url) return <img src={figure.url} alt={alt} />;
    if (figure?.failed)
      return (
        <span role="alert" className="ea-line ea-bad">
          {t.imageFailed}{" "}
          <button type="button" className="ea-inline-link" onClick={figure.retry}>
            {t.tryAgain}
          </button>
        </span>
      );
    return (
      <span role="status" className="ea-quiet">
        {t.imageLoading}
      </span>
    );
  };

  const toggle = <LanguageSwitch t={t} language={language} onChange={setLanguage} />;
  const frame = {
    t,
    title: t.surveyTitle,
    purpose: t.purpose.staff_survey,
    onBack: onClose,
    labelledBy: "ea-survey-title",
    status: toggle,
  };

  if (survey.isPending)
    return (
      <PlayerFrame {...frame}>
        <p role="status" className="ea-quiet">
          {t.surveyLoading}
        </p>
      </PlayerFrame>
    );
  if (survey.isError)
    return (
      <PlayerFrame {...frame}>
        <div role="alert" className="ea-failed">
          <span>{language === "ar" ? t.actionFailed : errorText(survey.error)}</span>
          <button type="button" className="ea-button-ghost" onClick={() => void survey.refetch()}>
            {t.tryAgain}
          </button>
        </div>
      </PlayerFrame>
    );
  if (!survey.data)
    return (
      <PlayerFrame {...frame}>
        <p className="ea-quiet">{t.surveyClosed}</p>
      </PlayerFrame>
    );

  if (sent || already)
    return (
      <PlayerFrame {...frame} status={null}>
        <div className="ea-done" role="status">
          <h3>{already ? t.surveyAlready : t.surveyThanks}</h3>
          <p>{already ? t.surveyAlreadyBody : t.surveyThanksBody}</p>
        </div>
      </PlayerFrame>
    );

  const form = survey.data;
  const section = sections[step];
  const last = step >= sections.length - 1 || pause.gate === "limit";
  const notice = pick(form.notice, form.notice_ar, language);
  const sectionTitle = section ? pick(section.title, section.title_ar, language) : null;
  const hidden = pause.gate === "waiting" || pause.gate === "limit";

  const send = () => {
    submit.mutate(surveyBody(answers, team || null), {
      onSuccess: () => {
        setAnswers({});
        setSent(true);
      },
      onError: (failure) => {
        if (errorCode(failure) === "SURVEY_ALREADY_ANSWERED") {
          setAnswers({});
          setAlready(true);
        }
      },
    });
  };

  const footer = (
    <>
      <button
        type="button"
        className="ea-button-ghost"
        disabled={step === 0}
        onClick={() => setStep(step - 1)}
      >
        {t.previousPart}
      </button>
      <span className="ea-foot-count">{t.answeredOf(summary.answered, summary.total)}</span>
      {last ? (
        <button type="button" className="ea-button" disabled={submit.isPending} onClick={send}>
          {submit.isPending ? t.sending : t.send}
        </button>
      ) : (
        <button type="button" className="ea-button" onClick={() => setStep(step + 1)}>
          {t.nextPart}
        </button>
      )}
    </>
  );

  return (
    <PlayerFrame
      {...frame}
      progress={{
        value: step + 1,
        max: Math.max(1, sections.length),
        label: t.partOf(step + 1, sections.length),
      }}
      footer={footer}
    >
      {step === 0 && (
        <section className="ea-block" aria-label={t.privacy}>
          {/* The server's notice, word for word, in the chosen language. */}
          <Localized t={t} text={notice.text} fallback={notice.fallback} className="ea-notice" />
          {form.teams.length > 0 && (
            <label className="ea-team">
              <span>{t.yourTeam}</span>
              <select
                className="ea-select"
                value={team}
                onChange={(event) => setTeam(event.target.value)}
              >
                <option value="">{t.teamNone}</option>
                {form.teams.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      )}

      {hidden ? (
        <CapturePauseNotice
          t={t}
          gate={pause.gate as "waiting" | "limit"}
          minutes={pause.capSeconds ? capMinutes(pause.capSeconds) : null}
          saved={summary.answered > 0 ? t.surveyKeptOnPage : t.surveyComeBack}
        />
      ) : (
        section &&
        sectionTitle && (
          <section aria-labelledby={`ea-survey-${section.instrument_code}`}>
            <h3
              id={`ea-survey-${section.instrument_code}`}
              className="ea-section-title"
              lang={sectionTitle.lang}
            >
              {sectionTitle.text}
            </h3>
            <ol className="ea-question-list">
              {section.items.map((item, index) => (
                <li key={item.original_id}>
                  <QuestionBody
                    t={t}
                    item={item}
                    value={answers[section.instrument_code]?.[item.original_id]}
                    onChange={(value) =>
                      setAnswers((old) => ({
                        ...old,
                        [section.instrument_code]: {
                          ...old[section.instrument_code],
                          [item.original_id]: value,
                        },
                      }))
                    }
                    language={language}
                    renderFigure={renderFigure}
                    heading={<p className="ea-q-number">{t.questionN(index + 1)}</p>}
                  />
                </li>
              ))}
            </ol>
          </section>
        )
      )}

      {submit.isError && errorCode(submit.error) !== "SURVEY_ALREADY_ANSWERED" && (
        <p role="alert" className="ea-line ea-bad">
          {t.surveyNotSent(language === "ar" ? "" : errorText(submit.error))}
        </p>
      )}
    </PlayerFrame>
  );
}
