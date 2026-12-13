// E5 (survey): the anonymous monthly staff survey. Answers stay in this page's
// memory until sent; nothing is saved as a draft and no response id comes
// back. Tracker screenshots pause while this is open. Its images are fetched
// all at once when the form loads, never when an answer is chosen.
import { useMemo, useState } from "react";
import type { Language } from "../../model/contracts";
import { surveyBody, type SurveyAnswers } from "../../model/employeeAssessments";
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
import { Card, Failed, Pending } from "./EmployeeParts";

const NO_FIGURES: string[] = [];

export default function EmployeeSurvey({ token, onClose }: { token: string; onClose: () => void }) {
  const [language, setLanguage] = useState<Language>("en");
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
        <span role="alert" className="text-[12px] text-ew-bad">
          The image didn't load.{" "}
          <button type="button" className="ea-inline-link" onClick={figure.retry}>
            Try again
          </button>
        </span>
      );
    return (
      <span role="status" className="text-[12px] text-ew-muted">
        Loading image…
      </span>
    );
  };

  const languageToggle = (
    <div role="radiogroup" aria-label="Survey language" className="ea-toggle">
      {(["en", "ar"] as Language[]).map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={language === option}
          lang={option}
          onClick={() => setLanguage(option)}
        >
          {languageName(option)}
        </button>
      ))}
    </div>
  );

  const back = (
    <button type="button" className="ea-button-ghost" onClick={onClose}>
      Back to my assessments
    </button>
  );

  if (survey.isPending)
    return (
      <Card title="Monthly staff survey" action={back}>
        <Pending label="Loading the survey…" />
      </Card>
    );
  if (survey.isError)
    return (
      <Card title="Monthly staff survey" action={back}>
        <Failed message={errorText(survey.error)} onRetry={() => void survey.refetch()} />
      </Card>
    );
  if (!survey.data)
    return (
      <Card title="Monthly staff survey" action={back}>
        <p className="px-3.5 py-5 text-[12.5px] text-ew-ink-2">
          The survey is closed. It opens again on the 10th of next month.
        </p>
      </Card>
    );

  if (sent || already)
    return (
      <Card title="Monthly staff survey" action={back}>
        <div className="px-3.5 py-6" role="status">
          <p className="text-[14px] font-semibold text-ew-plum">
            {already
              ? "You've already answered this month's survey."
              : "Thank you. Your answers were sent."}
          </p>
          <p className="mt-1 text-[12.5px] text-ew-muted">
            {already
              ? "Only one response per month is counted."
              : "No name or employee ID was stored with them."}
          </p>
        </div>
      </Card>
    );

  const form = survey.data;
  const section = sections[step];
  const last = step >= sections.length - 1 || pause.gate === "limit";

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

  return (
    <div className="space-y-3">
      <Card
        title="Monthly staff survey"
        labelledBy="ea-survey-title"
        description={`Part ${step + 1} of ${sections.length}. ${summary.answered} of ${summary.total} answered.`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {languageToggle}
            {back}
          </div>
        }
      >
        {/* The server's notice, word for word. */}
        <p className="ea-notice">{form.notice}</p>
        {step === 0 && form.teams.length > 0 && (
          <label className="block px-3.5 pb-3 text-[12px] font-semibold text-ew-ink-2">
            Your team (optional)
            <select
              className="ea-select mt-1"
              value={team}
              onChange={(event) => setTeam(event.target.value)}
            >
              <option value="">I'd rather not say (counts company-wide only)</option>
              {form.teams.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </Card>

      {pause.gate === "waiting" || pause.gate === "limit" ? (
        <Card title="Questions">
          <CapturePauseNotice
            gate={pause.gate}
            capSeconds={pause.capSeconds}
            saved={
              summary.answered > 0
                ? "Your answers so far are still on this page; you can send them now."
                : "You can come back to the survey next month."
            }
          />
        </Card>
      ) : section && (
        <Card title={section.title} labelledBy={`ea-survey-${section.instrument_code}`}>
          <ol className="ea-question-list">
            {section.items.map((item, index) => (
              <li key={item.original_id}>
                <QuestionBody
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
                  heading={<p className="ea-q-number">{index + 1}</p>}
                />
              </li>
            ))}
          </ol>
        </Card>
      )}

      {submit.isError && errorCode(submit.error) !== "SURVEY_ALREADY_ANSWERED" && (
        <p role="alert" className="rounded-md bg-ew-bad-2 px-3 py-2 text-[12px] text-ew-bad">
          Your answers weren't sent. {errorText(submit.error)} They are still on this page; try
          again.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="ea-button-ghost"
          disabled={step === 0}
          onClick={() => setStep(step - 1)}
        >
          Previous part
        </button>
        {last ? (
          <button type="button" className="ea-button" disabled={submit.isPending} onClick={send}>
            {submit.isPending ? "Sending…" : "Send my answers"}
          </button>
        ) : (
          <button type="button" className="ea-button" onClick={() => setStep(step + 1)}>
            Next part
          </button>
        )}
      </div>
    </div>
  );
}
