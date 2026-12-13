import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, EyeOff, FileDown, Flag } from "lucide-react";
import { Button } from "@/components/admin/button";
import type { AnswerSheet, AnswerSheetItem } from "../../model/admin-types";
import {
  firstUseOfPassages,
  OUTCOME_MARK,
  OUTCOME_TEXT,
  pdfFileName,
  personLabel,
  tally,
} from "../../model/answer-sheet";
import { formatScore } from "../../model/admin-results";
import { useAnswerSheet } from "../../queries/admin-exams";
import { AssessmentsPage, QueryState } from "./AdminParts";
import { formatWhen } from "./admin-ui";
import { TableView, TestImage } from "./TestPreview";
import { TestImageScope } from "./test-image-scope";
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
              {sheet.passed !== null ? (
                <span className="asm-sheet-verdict" data-pass={sheet.passed}>
                  {sheet.passed ? "Pass" : "Not yet"}
                  <span> (pass mark {sheet.pass_mark})</span>
                </span>
              ) : null}
            </>
          ) : (
            <span className="asm-sheet-verdict" data-pass="pending">
              Waiting for marking
            </span>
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
            {counts.correct} correct, {counts.wrong} wrong, {counts.blank} not answered
            {counts.marked ? `, ${counts.marked} marked by a person` : ""}, out of{" "}
            {sheet.items.length} questions.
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
}: {
  item: AnswerSheetItem;
  passage?: string;
  rtl: boolean;
  showKey: boolean;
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
            {OUTCOME_TEXT[item.outcome]}
            {item.outcome === "marked" && item.mark !== null && item.mark !== undefined
              ? ` ${item.mark} (${item.mark_min} to ${item.mark_max})`
              : ""}
          </span>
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
          <ul className="asm-ans-choices">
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
      </div>
    </li>
  );
}
