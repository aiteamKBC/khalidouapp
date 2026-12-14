// E2 exam catalogue (subjects as a ladder of levels) and E3 request an exam.
import { useState } from "react";
import Drawer from "@/components/employee-workspace/Drawer";
import type { CatalogueExam, CatalogueSubject } from "../../model/contracts";
import {
  batchSummary,
  canRequest,
  examStateText,
  levelLadder,
  requestErrorMessage,
  scoreText,
  type BatchOutcome,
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
import { EmployeeReadyExams } from "./EmployeeReadyExams";

type Picked = { exam: CatalogueExam; subject: string };

export function EmployeeCatalogue({
  token,
  onSection,
}: {
  token: string;
  onSection: (section: Section) => void;
}) {
  const catalogue = useEmployeeCatalogue(token);
  const [picked, setPicked] = useState<Map<string, Picked>>(() => new Map());
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const toggle = (exam: CatalogueExam, subject: string) => {
    setDone(null);
    setPicked((current) => {
      const next = new Map(current);
      if (next.has(exam.instrument_id)) next.delete(exam.instrument_id);
      else next.set(exam.instrument_id, { exam, subject });
      return next;
    });
  };
  const isPicked = (exam: CatalogueExam) => picked.has(exam.instrument_id);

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
      <EmployeeReadyExams token={token} hideWhenEmpty />
      <div className="k-card px-3.5 py-3">
        <h2 className="font-ew-heading text-[13.5px] font-semibold text-ew-plum">Exams</h2>
        <p className="mt-0.5 max-w-[72ch] text-[11.5px] leading-snug text-ew-muted">
          Tick the exams you are ready for and send them for approval. Your team leader and HR
          approve them, you get a notification, and they appear under Ready to take. Each level
          opens when you pass the one before it.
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
            isPicked={isPicked}
            onToggle={(exam) => toggle(exam, subject.name)}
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
                  <PickBox
                    checked={isPicked(exam)}
                    label={exam.title}
                    onChange={() => toggle(exam, "")}
                  />
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {picked.size > 0 && (
        <div className="ea-pickbar" role="region" aria-label="Selected exams">
          <p className="text-[12.5px] text-ew-ink">
            <strong>{picked.size}</strong> {picked.size === 1 ? "exam" : "exams"} selected
          </p>
          <button type="button" className="ea-button-ghost" onClick={() => setPicked(new Map())}>
            Clear
          </button>
          <button type="button" className="ea-button" onClick={() => setSending(true)}>
            Send for approval
          </button>
        </div>
      )}

      {sending && (
        <RequestDrawer
          token={token}
          picked={[...picked.values()]}
          onClose={() => setSending(false)}
          onDone={(message, sentIds) => {
            setSending(false);
            setPicked((current) => {
              const next = new Map(current);
              for (const id of sentIds) next.delete(id);
              return next;
            });
            setDone(message);
          }}
        />
      )}
    </>
  );
}

function SubjectLadder({
  subject,
  isPicked,
  onToggle,
}: {
  subject: CatalogueSubject;
  isPicked: (exam: CatalogueExam) => boolean;
  onToggle: (exam: CatalogueExam) => void;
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
                  <PickBox
                    className="mt-2"
                    checked={isPicked(exam)}
                    label={`${exam.title} level ${exam.level ?? ""}`.trim()}
                    onChange={() => onToggle(exam)}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function PickBox({
  checked,
  label,
  onChange,
  className = "",
}: {
  checked: boolean;
  label: string;
  onChange: () => void;
  className?: string;
}) {
  return (
    <label className={`ea-pick ${className}`} data-checked={checked || undefined}>
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span>{checked ? "Selected" : "Select"}</span>
      <span className="sr-only"> {label}</span>
    </label>
  );
}

function RequestDrawer({
  token,
  picked,
  onClose,
  onDone,
}: {
  token: string;
  picked: Picked[];
  onClose: () => void;
  onDone: (message: string, sentIds: string[]) => void;
}) {
  const { create } = useEmployeeRequestActions(token);
  const [note, setNote] = useState("");
  // One key per exam for this drawer: sending again after a lost reply
  // returns the same request instead of a second one.
  const [keys] = useState(
    () => new Map(picked.map((item) => [item.exam.instrument_id, newRequestKey()])),
  );
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [outcomes, setOutcomes] = useState<BatchOutcome[] | null>(null);
  const [sentIds, setSentIds] = useState<string[]>([]);
  // After a partly failed send, closing keeps only the unsent exams selected.
  const close = () => (outcomes ? onDone(batchSummary(outcomes), sentIds) : onClose());

  const send = async () => {
    setBusy(true);
    setOutcomes(null);
    const results: BatchOutcome[] = [];
    const sent: string[] = [];
    for (const [index, item] of picked.entries()) {
      setProgress(index + 1);
      try {
        const request = await create.mutateAsync({
          instrument_id: item.exam.instrument_id,
          note: note.trim(),
          request_key: keys.get(item.exam.instrument_id) ?? newRequestKey(),
        });
        sent.push(item.exam.instrument_id);
        results.push({
          title: item.exam.title,
          ok: true,
          message:
            request.status === "approved"
              ? "Approved. It is ready to take."
              : request.status === "pending_hr"
                ? "Sent to HR."
                : "Sent to your team leader.",
        });
      } catch (failure) {
        results.push({
          title: item.exam.title,
          ok: false,
          message: requestErrorMessage(errorCode(failure)) || errorText(failure),
        });
      }
    }
    setBusy(false);
    if (results.every((result) => result.ok)) onDone(batchSummary(results), sent);
    else {
      setSentIds(sent);
      setOutcomes(results);
    }
  };

  return (
    <Drawer
      open
      onClose={busy ? () => undefined : close}
      title={
        picked.length === 1 ? `Request ${picked[0].exam.title}` : `Request ${picked.length} exams`
      }
      description="Your team leader decides first, then HR. You get a notification when each one is approved."
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="ea-button-ghost" disabled={busy} onClick={close}>
            {outcomes ? "Close" : "Cancel"}
          </button>
          {!outcomes && (
            <button type="button" className="ea-button" disabled={busy} onClick={() => void send()}>
              {busy ? `Sending ${progress} of ${picked.length}…` : "Send for approval"}
            </button>
          )}
        </div>
      }
    >
      <ul className="ea-picked-list">
        {picked.map(({ exam, subject }) => {
          const outcome = outcomes?.find((item) => item.title === exam.title);
          return (
            <li
              key={exam.instrument_id}
              data-outcome={outcome ? (outcome.ok ? "ok" : "bad") : undefined}
            >
              <p className="text-[12.5px] font-semibold text-ew-ink">{exam.title}</p>
              <p className="text-[11px] text-ew-muted">
                {[
                  subject,
                  exam.level ? `Level ${exam.level}` : "",
                  exam.time_limit_minutes ? `${exam.time_limit_minutes} minutes` : "No time limit",
                  `pass mark ${exam.pass_mark.toFixed(1)} of 10`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
              {outcome && (
                <p role={outcome.ok ? undefined : "alert"} className="ea-picked-outcome">
                  {outcome.message}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {outcomes && (
        <p role="status" className="mt-3 text-[12px] text-ew-ink-2">
          {batchSummary(outcomes)} The ones sent are under My requests.
        </p>
      )}
      <p className="mt-3 text-[12px] text-ew-muted">
        Once approved, press Take the exam in My assessments. You only need HR's code to start; one
        code opens every approved exam.
      </p>
      {!outcomes && (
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
      )}
    </Drawer>
  );
}
