// E2 exam catalogue (subjects as a ladder of levels) and E3 request an exam.
import { useState } from "react";
import Drawer from "@/components/employee-workspace/Drawer";
import type { CatalogueExam, CatalogueSubject } from "../../model/contracts";
import {
  canRequest,
  examStateText,
  levelLadder,
  requestErrorMessage,
  scoreText,
} from "../../model/employeeAssessments";
import { langAttr, textDirection } from "../../model/employeeLanguage";
import {
  errorCode,
  errorText,
  newRequestKey,
  useEmployeeCatalogue,
  useEmployeeRequestActions,
} from "../../queries/employee";
import type { Section } from "./EmployeeAssessments";
import { Card, Empty, Failed, Pending } from "./EmployeeParts";

export function EmployeeCatalogue({
  token,
  onSection,
}: {
  token: string;
  onSection: (section: Section) => void;
}) {
  const catalogue = useEmployeeCatalogue(token);
  const [chosen, setChosen] = useState<{ exam: CatalogueExam; subject: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (catalogue.isPending)
    return (
      <Card title="Exams">
        <Pending label="Loading the exam catalogue…" />
      </Card>
    );
  if (catalogue.isError)
    return (
      <Card title="Exams">
        <Failed message={errorText(catalogue.error)} onRetry={() => void catalogue.refetch()} />
      </Card>
    );

  const { subjects, unlevelled } = catalogue.data;
  const nothing =
    subjects.every((subject) => subject.exams.length === 0) && unlevelled.length === 0;

  return (
    <>
      <div className="k-card px-3.5 py-3">
        <h2 className="font-ew-heading text-[13.5px] font-semibold text-ew-plum">Exams</h2>
        <p className="mt-0.5 max-w-[72ch] text-[11.5px] leading-snug text-ew-muted">
          Exams are optional. Request one you are ready for: your team leader and HR approve it,
          then HR gives you a code at an exam device. Each level opens when you pass the one before
          it.
        </p>
        {done && (
          <p
            role="status"
            className="mt-2 rounded-md bg-ew-ok-2 px-2.5 py-1.5 text-[12px] text-ew-ok"
          >
            {done}{" "}
            <button type="button" className="ea-inline-link" onClick={() => onSection("requests")}>
              See my requests
            </button>
          </p>
        )}
      </div>

      {nothing && (
        <Card>
          <Empty title="No exams for your team yet">
            HR decides which exams each team can take. Ask HR if you expected to see one here.
          </Empty>
        </Card>
      )}

      {subjects
        .filter((subject) => subject.exams.length > 0)
        .map((subject) => (
          <SubjectLadder
            key={subject.subject_id ?? subject.code}
            subject={subject}
            onRequest={(exam) => {
              setDone(null);
              setChosen({ exam, subject: subject.name });
            }}
          />
        ))}

      {unlevelled.length > 0 && (
        <Card title="Other papers" labelledBy="ea-unlevelled">
          <ul className="divide-y divide-ew-line">
            {unlevelled.map((exam) => (
              <li
                key={exam.instrument_id}
                className="flex flex-wrap items-center gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-semibold text-ew-ink">{exam.title}</p>
                  <p className="text-[11px] text-ew-muted">
                    {examStateText(exam)}
                    {exam.time_limit_minutes ? `, ${exam.time_limit_minutes} minutes` : ""}
                  </p>
                </div>
                {canRequest(exam) && (
                  <button
                    type="button"
                    className="ea-button"
                    onClick={() => {
                      setDone(null);
                      setChosen({ exam, subject: "" });
                    }}
                  >
                    Request
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {chosen && (
        <RequestDrawer
          token={token}
          exam={chosen.exam}
          subject={chosen.subject}
          onClose={() => setChosen(null)}
          onDone={(message) => {
            setChosen(null);
            setDone(message);
          }}
        />
      )}
    </>
  );
}

function SubjectLadder({
  subject,
  onRequest,
}: {
  subject: CatalogueSubject;
  onRequest: (exam: CatalogueExam) => void;
}) {
  const exams = levelLadder(subject);
  const arDir = textDirection(subject.name_ar, "ar");
  const titleId = `ea-subject-${subject.code}`;
  return (
    <Card
      labelledBy={titleId}
      title={
        <>
          {subject.name}
          {subject.name_ar && (
            <span dir={arDir} lang={langAttr(arDir)} className="ms-2 font-normal text-ew-muted">
              {subject.name_ar}
            </span>
          )}
        </>
      }
      description={`${exams.filter((exam) => exam.state === "passed").length} of ${exams.length} levels passed`}
    >
      <ol className="ea-ladder" aria-label={`${subject.name} levels`}>
        {exams.map((exam) => {
          const last = exam.last_result;
          const score = scoreText(last?.score_total);
          return (
            <li key={exam.instrument_id} className="ea-step" data-state={exam.state}>
              <span className="ea-step-mark" aria-hidden="true">
                {exam.state === "passed" ? "✓" : (exam.level ?? "·")}
              </span>
              <div className="ea-step-body">
                <p className="ea-step-level">{exam.level ? `Level ${exam.level}` : "Paper"}</p>
                <p className="ea-step-title">{exam.title}</p>
                <p className="ea-step-state">
                  {examStateText(exam)}
                  {score && exam.state !== "passed" ? `. Last score ${score}/10` : ""}
                  {score && exam.state === "passed" ? `, ${score}/10` : ""}
                </p>
                {canRequest(exam) && (
                  <button type="button" className="ea-button mt-2" onClick={() => onRequest(exam)}>
                    Request
                    <span className="sr-only">
                      {" "}
                      {exam.title} level {exam.level}
                    </span>
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function RequestDrawer({
  token,
  exam,
  subject,
  onClose,
  onDone,
}: {
  token: string;
  exam: CatalogueExam;
  subject: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { create } = useEmployeeRequestActions(token);
  const [note, setNote] = useState("");
  // One key per drawer: sending again after a lost reply returns the same request.
  const [requestKey] = useState(newRequestKey);
  const [error, setError] = useState<string | null>(null);

  const send = () => {
    setError(null);
    create.mutate(
      { instrument_id: exam.instrument_id, note: note.trim(), request_key: requestKey },
      {
        onSuccess: (request) =>
          onDone(
            request.status === "pending_hr"
              ? `Request sent to HR for ${exam.title}.`
              : `Request sent to your team leader for ${exam.title}.`,
          ),
        onError: (failure) =>
          setError(requestErrorMessage(errorCode(failure)) || errorText(failure)),
      },
    );
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Request ${exam.title}`}
      eyebrow={[subject, exam.level ? `Level ${exam.level}` : ""].filter(Boolean).join(", ")}
      description="Your team leader decides first, then HR. You'll be told when it's approved."
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="ea-button-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="ea-button" disabled={create.isPending} onClick={send}>
            {create.isPending ? "Sending…" : "Send request"}
          </button>
        </div>
      }
    >
      <dl className="ea-facts">
        <div>
          <dt>Time</dt>
          <dd>
            {exam.time_limit_minutes ? `${exam.time_limit_minutes} minutes` : "No time limit"}
          </dd>
        </div>
        <div>
          <dt>Pass mark</dt>
          <dd>{exam.pass_mark.toFixed(1)} of 10</dd>
        </div>
        <div>
          <dt>Languages</dt>
          <dd>
            {exam.languages
              .map((language) => (language === "ar" ? "Arabic" : "English"))
              .join(" or ")}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-[12px] text-ew-muted">
        You take the exam on an exam device. When one is free, HR gives you a one-use code to open
        it.
      </p>
      <label className="mt-3 block text-[12px] font-semibold text-ew-ink-2">
        Note for your team leader and HR (optional)
        <textarea
          className="ea-textarea mt-1"
          rows={3}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {error && (
        <p
          role="alert"
          className="mt-3 rounded-md bg-ew-bad-2 px-2.5 py-1.5 text-[12px] text-ew-bad"
        >
          {error}
        </p>
      )}
    </Drawer>
  );
}
