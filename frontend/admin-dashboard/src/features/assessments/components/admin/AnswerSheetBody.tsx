import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { EyeOff, Flag, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/admin/button";
import type { AnswerSheet, AnswerSheetItem } from "../../model/admin-types";
import {
  firstUseOfPassages,
  leftPageText,
  OUTCOME_MARK,
  OUTCOME_TEXT,
  personLabel,
  markText,
  tally,
  tallyText,
} from "../../model/answer-sheet";
import { formatScore, markProblem } from "../../model/admin-results";
import { errorMessage } from "../../queries/admin-common";
import { useChangeAiMark } from "../../queries/admin-exams";
import { formatWhen } from "./admin-ui";
import { isLetterRow } from "../../model/choice-display";
import { TableView, TestImage } from "./TestPreview";
import { MarkWithAiButton } from "./MarkWithAi";
import "./answer-sheet.css";

// The body of one answer sheet: cover, facts, section scores and every
// question with the answer given. Shared by the answer sheet page and the
// assessment report (spec 016); what it shows is decided on the server.
// Wrap it in TestImageScope.Provider with the sheet's instrument id.

export function AnswerSheetBody({ sheet, print = false }: { sheet: AnswerSheet; print?: boolean }) {
  const tx = useAdminText();
  const counts = tally(sheet);
  const passages = firstUseOfPassages(sheet);
  const released = sheet.state === "released";
  // HR only: the server sends left_page to HR and null to anyone else.
  const leftPage = leftPageText(sheet.left_page);
  return (
    <article className="asm-sheet" data-print={print}>
      <header className="asm-sheet-cover">
        <div className="asm-sheet-who">
          <p className="asm-sheet-for">{tx("Answer sheet for")}</p>
          <h2>{sheet.person.name}</h2>
          <p className="asm-sheet-sub">
            {tx.label(personLabel(sheet.person.kind))}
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
                  {sheet.passed ? tx("Pass") : tx("Not yet")}
                  <span>
                    {" "}
                    {tx("(pass mark")} {sheet.pass_mark})
                  </span>
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="asm-sheet-verdict" data-pass="pending">
                {tx("Waiting for marking")}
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
                      { label: tx("Question {0}", item.number), markMax: item.mark_max },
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
          <dt>{tx("Test")}</dt>
          <dd>
            {sheet.exam.code} {sheet.exam.title}
          </dd>
        </div>
        {sheet.exam.subject || sheet.exam.level ? (
          <div>
            <dt>{tx("Subject")}</dt>
            <dd>
              {[sheet.exam.subject, sheet.exam.level ? tx("level {0}", sheet.exam.level) : null]
                .filter(Boolean)
                .join(", ")}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{tx("Submitted")}</dt>
          <dd>{tx.time(formatWhen(sheet.submitted_at))}</dd>
        </div>
        <div>
          <dt>{tx("Time allowed")}</dt>
          <dd>
            {sheet.exam.time_limit_minutes
              ? tx("{0} min", sheet.exam.time_limit_minutes)
              : tx("No limit")}
            {sheet.attempt_number > 1 ? tx(", attempt {0}", sheet.attempt_number) : ""}
          </dd>
        </div>
        {leftPage ? (
          <div>
            <dt>{tx("Exam page")}</dt>
            <dd data-testid="left-exam-page">{leftPage}</dd>
          </div>
        ) : null}
      </dl>

      {sheet.sections.length > 0 ? (
        <ul className="asm-sheet-sections" aria-label={tx("Section scores")}>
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
            {tx(
              "You can be given this test yourself, so its questions and answers are hidden from you. Scores and sections are shown. HR can see the full sheet.",
            )}
          </p>
        </div>
      ) : (
        <>
          <p className="asm-sheet-tally">
            {tallyText(counts, sheet.items.length)}
            {sheet.keys_included
              ? " " + tx("Correct answers are shown under each question.")
              : " " + tx("Correct answers are shown to HR only.")}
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
          <h3>{tx("Feedback")}</h3>
          <p>{sheet.feedback}</p>
        </section>
      ) : null}

      <footer className="asm-sheet-foot">
        {tx("Confidential. Prepared for")} {sheet.person.name} (
        {personLabel(sheet.person.kind).toLowerCase()}
        {sheet.person.code ? ` ${sheet.person.code}` : ""}
        {tx(") from Khaliduo on")} {tx.time(formatWhen(new Date().toISOString()))}.
        {sheet.keys_included
          ? " " + tx("Contains correct answers: do not share with the person tested.")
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
  const tx = useAdminText();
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
            {tx("Question")} {item.number}
            {item.section ? `, ${item.section}` : ""}
          </span>
          <span className="asm-ans-outcome">
            {item.outcome === "marked" ? markText(item) : OUTCOME_TEXT[item.outcome]}
          </span>
          {item.outcome !== "marked" && markText(item) ? (
            <span className="asm-ans-mark">{markText(item)}</span>
          ) : null}
          {item.mark_differs ? (
            <span className="asm-ans-differs">{tx("Mark differs from answer key")}</span>
          ) : null}
          {item.mark_source === "ai" ? <MarkedByAi /> : null}
          {item.flagged ? (
            <span className="asm-ans-flag">
              <Flag aria-hidden="true" /> {tx("Flagged during the test")}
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
          <TestImage
            assetId={item.stimulus_asset_id}
            alt={tx("Figure for question {0}", item.number)}
          />
        ) : null}
        {item.table ? <TableView table={item.table} rtl={rtl} /> : null}

        {item.kind === "single_choice" ? (
          <ul
            className="asm-ans-choices"
            dir={dir}
            data-letters={isLetterRow(item.choices, null) || undefined}
          >
            {item.choices.map((choice) => {
              const picked = item.answer === choice.id;
              const key = showKey && item.correct_answer === choice.id;
              return (
                <li key={choice.id} data-picked={picked} data-key={key}>
                  <b>{choice.id}</b>
                  <span dir={dir}>
                    {choice.text}
                    {choice.stimulus_asset_id ? (
                      <TestImage
                        assetId={choice.stimulus_asset_id}
                        alt={tx("Option {0}", choice.id)}
                      />
                    ) : null}
                  </span>
                  {picked || key ? (
                    <span className="asm-ans-tags">
                      {picked ? <em data-tag="picked">{tx("Answer given")}</em> : null}
                      {key ? <em data-tag="key">{tx("Correct answer")}</em> : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="asm-ans-given">
            <span>{tx("Answer given")}</span>
            <p dir={dir}>
              {item.answer_text ||
                (item.outcome === "blank" ? tx("Not answered") : String(item.answer ?? ""))}
              {item.kind === "scale" &&
              item.answer !== "na" &&
              item.scale_min !== null &&
              item.scale_max !== null
                ? " " + tx("(scale {0} to {1})", item.scale_min, item.scale_max)
                : ""}
            </p>
          </div>
        )}
        {item.kind === "single_choice" && item.outcome === "blank" ? (
          <p className="asm-ans-missing">{tx("No option was chosen.")}</p>
        ) : null}
        {showKey && item.kind === "numeric_entry" && item.correct_answer_text ? (
          <p className="asm-ans-key">
            {tx("Correct answer:")} <b>{item.correct_answer_text}</b>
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
  const tx = useAdminText();
  return (
    <span className="asm-ai-tag">
      <Sparkles aria-hidden="true" />
      {tx("Marked by AI")}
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
  const tx = useAdminText();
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
            tx(
              "Mark changed to {0}. New total {1} out of 10.",
              value,
              formatScore(sheet.score_total),
            ),
          );
          setEditing(false);
        },
        onError: (error) => toast.error(errorMessage(error, tx("Couldn't change the mark."))),
      },
    );
  };
  return (
    <div className="asm-ai-detail">
      {item.ai_reason ? (
        <p>
          <span className="asm-ai-detail-label">{tx("Why the AI gave this mark")}</span>
          {item.ai_reason}
          {item.ai_model ? <small> ({item.ai_model})</small> : null}
        </p>
      ) : null}
      {history.length > 0 ? (
        <div>
          <span className="asm-ai-detail-label">{tx("Earlier marks")}</span>
          <ul>
            {history.map((entry, index) => (
              <li key={index}>
                {entry.mark} {tx("of")} {high}
                {entry.source === "ai"
                  ? " " + tx("by AI{0}", entry.model ? ` (${entry.model})` : "")
                  : " " + tx("by a person")}
                {entry.at ? `, ${tx.time(formatWhen(entry.at))}` : ""}
                {entry.reason ? `: ${entry.reason}` : ""}
              </li>
            ))}
          </ul>
          {item.marked_at ? (
            <p>
              <small>
                {tx("Changed by HR")} {tx.time(formatWhen(item.marked_at))}.
              </small>
            </p>
          ) : null}
        </div>
      ) : null}
      {item.can_change_mark && !print ? (
        editing ? (
          <div className="asm-ai-change">
            <label htmlFor={`change-${item.item_id}`}>
              {tx("New mark (")}
              {low} {tx("to")} {high})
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
              {tx("Save mark")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {tx("Cancel")}
            </Button>
            {touched && problem ? (
              <p id={`change-${item.item_id}-error`} className="asm-ai-change-error">
                {problem}
              </p>
            ) : null}
            <p className="asm-ai-change-note">
              {tx("The AI mark stays in the history and the total is recalculated.")}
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
            {tx("Change mark")}
          </Button>
        )
      ) : null}
    </div>
  );
}
