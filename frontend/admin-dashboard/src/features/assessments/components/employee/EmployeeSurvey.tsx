// E5 (survey): the anonymous monthly staff survey. Answers stay in this page's
// memory until sent; nothing is saved as a draft and no response id comes
// back. Tracker screenshots pause while this is open.
import { useMemo, useState } from "react";
import { sheetSummary } from "../../model/stationAnswers";
import {
  errorCode,
  errorText,
  useCapturePause,
  useEmployeeSurvey,
  useSurveySubmit,
} from "../../queries/employee";
import { QuestionBody } from "../station/QuestionBody";
import { Card, Failed, Pending } from "./EmployeeParts";

type Answers = Record<string, string | number | null>;

const noFigure = () => null;

export default function EmployeeSurvey({ token, onClose }: { token: string; onClose: () => void }) {
  useCapturePause(token, "survey");
  const survey = useEmployeeSurvey(token);
  const submit = useSurveySubmit(token);
  const [answers, setAnswers] = useState<Answers>({});
  const [team, setTeam] = useState("");
  const [step, setStep] = useState(0);
  const [sent, setSent] = useState(false);
  const [already, setAlready] = useState(false);

  const sections = useMemo(() => survey.data?.sections ?? [], [survey.data]);
  const ids = useMemo(
    () => sections.flatMap((section) => section.items.map((item) => item.original_id)),
    [sections],
  );
  const summary = sheetSummary(ids, answers, []);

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
  const last = step >= sections.length - 1;

  const send = () => {
    submit.mutate(
      { answers, team_id: team || null },
      {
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
      },
    );
  };

  return (
    <div className="space-y-3">
      <Card
        title="Monthly staff survey"
        labelledBy="ea-survey-title"
        description={`Part ${step + 1} of ${sections.length}. ${summary.answered} of ${summary.total} answered.`}
        action={back}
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

      {section && (
        <Card title={section.title} labelledBy={`ea-survey-${section.instrument_code}`}>
          <ol className="ea-question-list">
            {section.items.map((item, index) => (
              <li key={item.original_id}>
                <QuestionBody
                  item={item}
                  value={answers[item.original_id]}
                  onChange={(value) => setAnswers((old) => ({ ...old, [item.original_id]: value }))}
                  language={null}
                  renderFigure={noFigure}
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
