import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, EyeOff, FileDown, Flag, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/admin/button";
import type { AnswerSheet, AnswerSheetItem } from "../../model/admin-types";
import {
  firstUseOfPassages,
  leftPageText,
  OUTCOME_MARK,
  OUTCOME_TEXT,
  pdfFileName,
  personLabel,
  markText,
  tally,
  tallyText,
} from "../../model/answer-sheet";
import { formatScore, markProblem } from "../../model/admin-results";
import { errorMessage } from "../../queries/admin-common";
import { useAnswerSheet, useChangeAiMark, useResetAttempt } from "../../queries/admin-exams";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { AssessmentsPage, QueryState } from "./AdminParts";
import { formatWhen } from "./admin-ui";
import { TableView, TestImage } from "./TestPreview";
import { TestImageScope } from "./test-image-scope";
import { MarkWithAiButton } from "./MarkWithAi";
import "./answer-sheet.css";

// One submitted exam, question by question, for HR and the leader of the
// request's team (employees and candidates alike). What is sent is decided on
// the server: correct answers only for HR, nothing but scores for a test the
// leader can be given himself. "Save as PDF" prints the sheet alone; the
// browser names the PDF after the document title, set here for the print.

export function AnswerSheetPage({ attemptId }: { attemptId: string }) {
  const sheet = useAnswerSheet(attemptId);
  const router = useRouter();
  const back = () => {
    if (window.history.length > 1) router.history.back();
    else void router.navigate({ to: "/assessments/results" });
  };
  return (
    <AssessmentsPage
      title="Answer sheet"
      description="Each question with the answer given. Only HR sees the correct answers."
      actions={
        <div className="flex gap-2">
          <Button variant="outline" onClick={back}>
            <ArrowLeft className="h-4 w-4" /> Back
          </Button>
          {sheet.data?.can_reset ? <ResetAttemptButton sheet={sheet.data} /> : null}
          {sheet.data ? <SavePdfButton sheet={sheet.data} /> : null}
        </div>
      }
    >
      <QueryState query={sheet} subject="the answer sheet">
        {(data) => (
          <TestImageScope.Provider value={data.exam.instrument_id}>
            <Sheet sheet={data} />
            <PrintCopy sheet={data} />
          </TestImageScope.Provider>
        )}
      </QueryState>
    </AssessmentsPage>
  );
}

function ResetAttemptButton({ sheet }: { sheet: AnswerSheet }) {
  const reset = useResetAttempt();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const name = sheet.person.name;
  const confirm = () =>
    reset.mutate(
      { attemptId: sheet.attempt_id, reason: reason.trim(), revision: sheet.revision ?? 1 },
      {
        onSuccess: () => {
          toast.success(
            `Attempt reset. ${name} can take this exam again with a new code from Codes & sessions.`,
          );
          setOpen(false);
        },
        onError: (error) => toast.error(errorMessage(error, "The attempt could not be reset.")),
      },
    );
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <RotateCcw className="h-4 w-4" /> Reset attempt
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset {name}'s attempt?</DialogTitle>
            <DialogDescription>
              The answers and result stay on record, but this attempt no longer counts. The exam is
              ready again for {name}; reveal a new code when they should take it. If {name} is
              signed in at the exam link now, that session ends.
            </DialogDescription>
          </DialogHeader>
          <label className="grid gap-1 text-sm">
            Reason (kept in the record)
            <Input
              value={reason}
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Keep the attempt
            </Button>
            <Button
              onClick={confirm}
              disabled={!reason.trim() || reset.isPending}
              loading={reset.isPending}
            >
              Reset attempt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SavePdfButton({ sheet }: { sheet: AnswerSheet }) {
  const save = () => {
    const previous = document.title;
    const restore = () => {
      document.title = previous;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    document.title = pdfFileName(sheet);
    window.print();
  };
  return (
    <Button onClick={save}>
      <FileDown className="h-4 w-4" /> Save as PDF
    </Button>
  );
}

/** The same sheet, mounted straight under <body> so printing shows it alone. */
function PrintCopy({ sheet }: { sheet: AnswerSheet }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const root = document.createElement("div");
    root.className = "admin-ui asm-print-root";
    root.setAttribute("aria-hidden", "true");
    document.body.appendChild(root);
    document.body.classList.add("asm-printing-sheet");
    setTarget(root);
    return () => {
      document.body.classList.remove("asm-printing-sheet");
      root.remove();
    };
  }, []);
  return target ? createPortal(<Sheet sheet={sheet} print />, target) : null;
}

function Sheet({ sheet, print = false }: { sheet: AnswerSheet; print?: boolean }) {
  const counts = tally(sheet);
  const passages = firstUseOfPassages(sheet);
  const released = sheet.state === "released";
  // HR only: the server sends left_page to HR and null to anyone else.
  const leftPage = leftPageText(sheet.left_page);
  return (
    <article className="asm-sheet" data-print={print}>
      <header className="asm-sheet-cover">
        <div className="asm-sheet-who">
          <p className="asm-sheet-for">Answer sheet for</p>
          <h2>{sheet.person.name}</h2>
          <p className="asm-sheet-sub">
            {personLabel(sheet.person.kind)}
            {sheet.person.code ? ` ${sheet.person.code}` : ""}
            {sheet.team ? `, ${sheet.team}` : ""}
          </p>
        </div>
        <div className="asm-sheet-score">
          {released && sheet.score_total !== null ? (
            <>
              <span className="asm-sheet-total">
                {formatScore(sheet.score_total)}
                <small> / 10</small>
              </span>
              {sheet.marked_by_ai ? <MarkedByAi /> : null}
              {sheet.passed !== null ? (
                <span className="asm-sheet-verdict" data-pass={sheet.passed}>
                  {sheet.passed ? "Pass" : "Not yet"}
                  <span> (pass mark {sheet.pass_mark})</span>
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="asm-sheet-verdict" data-pass="pending">
                Waiting for marking
              </span>
              {sheet.can_mark_with_ai && !print ? (
                <MarkWithAiButton
                  attemptId={sheet.attempt_id}
                  aiSetUp={Boolean(sheet.ai_set_up)}
                  waiting={
                    sheet.items.filter(
                      (item) => item.kind === "free_text" && item.mark_source == null,
                    ).length
                  }
                  labels={Object.fromEntries(
                    sheet.items.map((item) => [
                      item.item_id,
                      { label: `Question ${item.number}`, markMax: item.mark_max },
                    ]),
                  )}
                />
              ) : null}
            </>
          )}
        </div>
      </header>

      <dl className="asm-sheet-facts">
        <div>
          <dt>Test</dt>
          <dd>
            {sheet.exam.code} {sheet.exam.title}
          </dd>
        </div>
        {sheet.exam.subject || sheet.exam.level ? (
          <div>
            <dt>Subject</dt>
            <dd>
              {[sheet.exam.subject, sheet.exam.level ? `level ${sheet.exam.level}` : null]
                .filter(Boolean)
                .join(", ")}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Submitted</dt>
          <dd>{formatWhen(sheet.submitted_at)}</dd>
        </div>
        <div>
          <dt>Time allowed</dt>
          <dd>
            {sheet.exam.time_limit_minutes ? `${sheet.exam.time_limit_minutes} min` : "No limit"}
            {sheet.attempt_number > 1 ? `, attempt ${sheet.attempt_number}` : ""}
          </dd>
        </div>
        {leftPage ? (
          <div>
            <dt>Exam page</dt>
            <dd data-testid="left-exam-page">{leftPage}</dd>
          </div>
        ) : null}
      </dl>

      {sheet.sections.length > 0 ? (
        <ul className="asm-sheet-sections" aria-label="Section scores">
          {sheet.sections.map((section) => (
            <li key={section.name}>
              <span>{section.name}</span>
              <b>{section.score === null ? "—" : formatScore(section.score)}</b>
            </li>
          ))}
        </ul>
      ) : null}

      {sheet.content_withheld ? (
        <div className="asm-sheet-note" role="note">
          <EyeOff aria-hidden="true" />
          <p>
            You can be given this test yourself, so its questions and answers are hidden from you.
            Scores and sections are shown. HR can see the full sheet.
          </p>
        </div>
      ) : (
        <>
          <p className="asm-sheet-tally">
            {tallyText(counts, sheet.items.length)}
            {sheet.keys_included
              ? " Correct answers are shown under each question."
              : " Correct answers are shown to HR only."}
          </p>
          <ol className="asm-sheet-items">
            {sheet.items.map((item) => {
              const passageId = passages.get(item.number);
              const passage = passageId
                ? sheet.passages.find((entry) => entry.id === passageId)
                : undefined;
              return (
                <AnswerRow
                  key={item.item_id}
                  item={item}
                  passage={passage?.text}
                  rtl={sheet.language === "ar"}
                  showKey={sheet.keys_included}
                  attemptId={sheet.attempt_id}
                  revision={sheet.revision ?? 0}
                  print={print}
                />
              );
            })}
          </ol>
        </>
      )}

      {sheet.feedback ? (
        <section className="asm-sheet-feedback">
          <h3>Feedback</h3>
          <p>{sheet.feedback}</p>
        </section>
      ) : null}

      <footer className="asm-sheet-foot">
        Confidential. Prepared for {sheet.person.name} (
        {personLabel(sheet.person.kind).toLowerCase()}
        {sheet.person.code ? ` ${sheet.person.code}` : ""}) from Khaliduo on{" "}
        {formatWhen(new Date().toISOString())}.
        {sheet.keys_included
          ? " Contains correct answers: do not share with the person tested."
          : ""}
      </footer>
    </article>
  );
}

function AnswerRow({
  item,
  passage,
  rtl,
  showKey,
  attemptId,
  revision,
  print,
}: {
  item: AnswerSheetItem;
  passage?: string;
  rtl: boolean;
  showKey: boolean;
  attemptId: string;
  revision: number;
  print: boolean;
}) {
  const dir = rtl ? "rtl" : undefined;
  return (
    <li className="asm-ans" data-outcome={item.outcome}>
      <div className="asm-ans-margin" aria-hidden="true">
        <span className="asm-ans-glyph">{OUTCOME_MARK[item.outcome]}</span>
        <span className="asm-ans-number">{item.number}</span>
      </div>
      <div className="asm-ans-body">
        <p className="asm-ans-head">
          <span>
            Question {item.number}
            {item.section ? `, ${item.section}` : ""}
          </span>
          <span className="asm-ans-outcome">
            {item.outcome === "marked" ? markText(item) : OUTCOME_TEXT[item.outcome]}
          </span>
          {item.outcome !== "marked" && markText(item) ? (
            <span className="asm-ans-mark">{markText(item)}</span>
          ) : null}
          {item.mark_differs ? (
            <span className="asm-ans-differs">Mark differs from answer key</span>
          ) : null}
          {item.mark_source === "ai" ? <MarkedByAi /> : null}
          {item.flagged ? (
            <span className="asm-ans-flag">
              <Flag aria-hidden="true" /> Flagged during the test
            </span>
          ) : null}
        </p>
        {passage ? (
          <div className="asm-ans-passage" dir={dir}>
            {passage}
          </div>
        ) : null}
        <p className="asm-ans-prompt" dir={dir}>
          {item.prompt}
        </p>
        {item.stimulus_text ? (
          <p className="asm-ans-stimulus" dir={dir}>
            {item.stimulus_text}
          </p>
        ) : null}
        {item.stimulus_asset_id ? (
          <TestImage assetId={item.stimulus_asset_id} alt={`Figure for question ${item.number}`} />
        ) : null}
        {item.table ? <TableView table={item.table} rtl={rtl} /> : null}

        {item.kind === "single_choice" ? (
          <ul className="asm-ans-choices" dir={dir}>
            {item.choices.map((choice) => {
              const picked = item.answer === choice.id;
              const key = showKey && item.correct_answer === choice.id;
              return (
                <li key={choice.id} data-picked={picked} data-key={key}>
                  <b>{choice.id}</b>
                  <span dir={dir}>
                    {choice.text}
                    {choice.stimulus_asset_id ? (
                      <TestImage assetId={choice.stimulus_asset_id} alt={`Option ${choice.id}`} />
                    ) : null}
                  </span>
                  {picked || key ? (
                    <span className="asm-ans-tags">
                      {picked ? <em data-tag="picked">Answer given</em> : null}
                      {key ? <em data-tag="key">Correct answer</em> : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="asm-ans-given">
            <span>Answer given</span>
            <p dir={dir}>
              {item.answer_text ||
                (item.outcome === "blank" ? "Not answered" : String(item.answer ?? ""))}
              {item.kind === "scale" && item.scale_min !== null && item.scale_max !== null
                ? ` (scale ${item.scale_min} to ${item.scale_max})`
                : ""}
            </p>
          </div>
        )}
        {item.kind === "single_choice" && item.outcome === "blank" ? (
          <p className="asm-ans-missing">No option was chosen.</p>
        ) : null}
        {showKey && item.kind === "numeric_entry" && item.correct_answer_text ? (
          <p className="asm-ans-key">
            Correct answer: <b>{item.correct_answer_text}</b>
          </p>
        ) : null}
        {item.feedback ? <p className="asm-ans-feedback">{item.feedback}</p> : null}
        <AiMarkDetails item={item} attemptId={attemptId} revision={revision} print={print} />
      </div>
    </li>
  );
}

/** The label next to a mark or a total given (partly) by AI. */
function MarkedByAi() {
  return (
    <span className="asm-ai-tag">
      <Sparkles aria-hidden="true" />
      Marked by AI
    </span>
  );
}

/** HR only: why the AI gave the mark, earlier marks, and changing the mark. */
function AiMarkDetails({
  item,
  attemptId,
  revision,
  print,
}: {
  item: AnswerSheetItem;
  attemptId: string;
  revision: number;
  print: boolean;
}) {
  const change = useChangeAiMark(attemptId);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const history = item.mark_history ?? [];
  if (!item.ai_reason && history.length === 0 && !item.can_change_mark) return null;
  const low = item.mark_min ?? 0;
  const high = item.mark_max ?? 10;
  const problem = markProblem(value, low, high);
  const save = () => {
    setTouched(true);
    if (problem) return;
    change.mutate(
      { itemId: item.item_id, mark: Number(value), revision },
      {
        onSuccess: (sheet) => {
          toast.success(
            `Mark changed to ${value}. New total ${formatScore(sheet.score_total)} out of 10.`,
          );
          setEditing(false);
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't change the mark.")),
      },
    );
  };
  return (
    <div className="asm-ai-detail">
      {item.ai_reason ? (
        <p>
          <span className="asm-ai-detail-label">Why the AI gave this mark</span>
          {item.ai_reason}
          {item.ai_model ? <small> ({item.ai_model})</small> : null}
        </p>
      ) : null}
      {history.length > 0 ? (
        <div>
          <span className="asm-ai-detail-label">Earlier marks</span>
          <ul>
            {history.map((entry, index) => (
              <li key={index}>
                {entry.mark} of {high}
                {entry.source === "ai"
                  ? ` by AI${entry.model ? ` (${entry.model})` : ""}`
                  : " by a person"}
                {entry.at ? `, ${formatWhen(entry.at)}` : ""}
                {entry.reason ? `: ${entry.reason}` : ""}
              </li>
            ))}
          </ul>
          {item.marked_at ? (
            <p>
              <small>Changed by HR {formatWhen(item.marked_at)}.</small>
            </p>
          ) : null}
        </div>
      ) : null}
      {item.can_change_mark && !print ? (
        editing ? (
          <div className="asm-ai-change">
            <label htmlFor={`change-${item.item_id}`}>
              New mark ({low} to {high})
            </label>
            <Input
              id={`change-${item.item_id}`}
              inputMode="decimal"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-invalid={touched && problem !== null}
              aria-describedby={touched && problem ? `change-${item.item_id}-error` : undefined}
              className="w-24"
            />
            <Button size="sm" loading={change.isPending} onClick={save}>
              Save mark
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            {touched && problem ? (
              <p id={`change-${item.item_id}-error`} className="asm-ai-change-error">
                {problem}
              </p>
            ) : null}
            <p className="asm-ai-change-note">
              The AI mark stays in the history and the total is recalculated.
            </p>
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setValue(item.mark === null || item.mark === undefined ? "" : String(item.mark));
              setTouched(false);
              setEditing(true);
            }}
          >
            Change mark
          </Button>
        )
      ) : null}
    </div>
  );
}
