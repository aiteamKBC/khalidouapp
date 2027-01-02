import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { toast } from "sonner";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sparkles } from "lucide-react";
import type { MarkingItem, MarkSuggestion } from "../../model/contracts";
import {
  AI_WAITING_TEXT,
  aiIssueText,
  aiSummaryText,
  formatScore,
  markProblem,
} from "../../model/admin-results";
import { langAttr, textDirection } from "../../model/employeeLanguage";
import { errorMessage } from "../../queries/admin-common";
import {
  useAiMarkingSummary,
  useMarkingOpened,
  useMarkingQueue,
  useSubmitMarks,
  useSuggestMark,
} from "../../queries/admin-exams";
import { AssessmentsPage, Empty, Field, Pager, QueryState } from "./AdminParts";
import { MarkAllWithAiButton, MarkWithAiButton } from "./MarkWithAi";
import { formatWhen } from "./admin-ui";
import { ForcedChip } from "./ForcedChip";
import { SelectFilter } from "./table/FilterBar";
import {
  FORCED_FILTER,
  isForced,
  parseSubmitReasonFilter,
  type SubmitReasonFilter,
} from "../../model/exit-rule";

export function MarkingPage() {
  const tx = useAdminText();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  // Spec 021: "Force-submitted" narrows the queue (submit_reason=forced).
  const [reason, setReason] = useState<SubmitReasonFilter | undefined>();
  const queue = useMarkingQueue(page, true, reason);
  const summary = useAiMarkingSummary();
  const summaryText = summary.data ? aiSummaryText(summary.data) : null;
  // Outcome lines of the last "Mark with AI now" per attempt: the form remounts
  // when the queue refreshes, so they are kept here.
  const [runs, setRuns] = useState<Record<string, string[]>>({});
  return (
    <AssessmentsPage
      title={tx("Marking and release")}
      description={tx(
        "Written answers wait here for a person's mark. On tests a person marks entirely, every answer waits here. On tests marked by AI, only answers the AI could not mark come here. Saving the marks releases the result to the employee.",
      )}
    >
      {summaryText ? (
        <p className="asm-ai-summary" role="status">
          <Sparkles aria-hidden="true" />
          {summaryText}
        </p>
      ) : null}
      {summary.data ? (
        <MarkAllWithAiButton
          attemptIds={summary.data.can_mark_attempt_ids ?? []}
          aiSetUp={summary.data.ai_set_up}
        />
      ) : null}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <SelectFilter
          id="asm-marking-reason"
          label={tx("Submission")}
          value={reason}
          allLabel="Any submission"
          options={[{ value: FORCED_FILTER, label: tx("Force-submitted") }]}
          onChange={(value) => {
            setReason(parseSubmitReasonFilter(value));
            setPage(1);
            setSelected(null);
          }}
        />
      </div>
      <QueryState query={queue} subject={tx("the marking queue")}>
        {(result) => {
          if (result.data.length === 0)
            return reason ? (
              <Empty title={tx("No force-submitted attempts to mark")}>
                {tx("Choose “Any submission” to see every attempt waiting for marks.")}
              </Empty>
            ) : (
              <Empty title={tx("Nothing to mark")}>
                {tx("Attempts with written answers appear here after they are submitted.")}
              </Empty>
            );
          const current =
            result.data.find((entry) => entry.attempt_id === selected) ?? result.data[0];
          return (
            <div className="grid gap-4 lg:grid-cols-[minmax(220px,300px)_minmax(0,1fr)]">
              <Card className="p-2">
                <nav aria-label={tx("Attempts to mark")} className="asm-item-list">
                  {result.data.map((entry) => (
                    <button
                      key={entry.attempt_id}
                      type="button"
                      aria-current={entry.attempt_id === current.attempt_id}
                      onClick={() => setSelected(entry.attempt_id)}
                      className="!grid-cols-1"
                    >
                      <span className="font-medium">{entry.employee.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {entry.exam.code}
                        {tx(", submitted")} {tx.time(formatWhen(entry.submitted_at))}
                      </span>
                      {isForced(entry) ? (
                        <span>
                          <ForcedChip row={entry} />
                        </span>
                      ) : null}
                    </button>
                  ))}
                </nav>
                <Pager meta={result.meta} onPage={setPage} />
              </Card>
              <MarkForm
                key={`${current.attempt_id}:${current.revision}`}
                entry={current}
                done={() => setSelected(null)}
                lastRun={runs[current.attempt_id] ?? []}
                onRun={(lines) => setRuns((all) => ({ ...all, [current.attempt_id]: lines }))}
              />
            </div>
          );
        }}
      </QueryState>
    </AssessmentsPage>
  );
}

function MarkForm({
  entry,
  done,
  lastRun,
  onRun,
}: {
  entry: MarkingItem;
  done: () => void;
  lastRun: string[];
  onRun: (lines: string[]) => void;
}) {
  const tx = useAdminText();
  const submit = useSubmitMarks();
  useMarkingOpened(entry.attempt_id);
  const [marks, setMarks] = useState<Record<string, { mark: string; feedback: string }>>({});
  const [feedback, setFeedback] = useState("");
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const problems = Object.fromEntries(
    entry.items.map((item) => [
      item.item_id,
      markProblem(marks[item.item_id]?.mark ?? "", item.mark_min, item.mark_max),
    ]),
  );
  const ready = Object.values(problems).every((problem) => problem === null);
  const set = (itemId: string, patch: Partial<{ mark: string; feedback: string }>) =>
    setMarks((current) => ({
      ...current,
      [itemId]: { ...(current[itemId] ?? { mark: "", feedback: "" }), ...patch },
    }));
  const release = () =>
    submit.mutate(
      {
        attemptId: entry.attempt_id,
        body: {
          marks: entry.items.map((item) => ({
            item_id: item.item_id,
            mark: Number(marks[item.item_id].mark),
            feedback: marks[item.item_id].feedback.trim(),
          })),
          feedback: feedback.trim(),
          expected_revision: entry.revision,
        },
      },
      {
        onSuccess: (result) => {
          toast.success(
            tx(
              "Released to {0}: {1} out of 10{2}.",
              entry.employee.name,
              formatScore(result.score_total),
              result.passed === null ? "" : result.passed ? ", passed" : ", not yet",
            ),
          );
          setConfirming(false);
          done();
        },
        onError: () => setConfirming(false),
      },
    );
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">
        {entry.employee.name}: {entry.exam.title} ({entry.exam.code})
      </h2>
      <p className="text-sm text-muted-foreground">
        {tx("Submitted")} {tx.time(formatWhen(entry.submitted_at))} <ForcedChip row={entry} />
      </p>
      {entry.marking === "ai" && entry.ai_marked > 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">
          {tx("AI marked")} {entry.ai_marked} {tx("other written")}{" "}
          {entry.ai_marked === 1 ? tx("answer") : tx("answers")}{" "}
          {tx("on this attempt. You can change an AI mark from the answer sheet after release.")}
        </p>
      ) : null}
      {entry.can_mark_with_ai ? (
        <MarkWithAiButton
          attemptId={entry.attempt_id}
          aiSetUp={entry.ai_set_up}
          waiting={
            entry.items.filter(
              (item) =>
                item.ai_waiting || item.ai_issue === "failed" || item.ai_issue === "not_set_up",
            ).length
          }
          labels={Object.fromEntries(
            entry.items.map((item, index) => [
              item.item_id,
              { label: tx("Question {0}", index + 1), markMax: item.mark_max },
            ]),
          )}
          onRun={onRun}
          showResult={false}
        />
      ) : null}
      {lastRun.length > 0 ? (
        <ul className="asm-ai-run-result" aria-live="polite">
          {lastRun.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
      <ol className="mt-4 grid gap-5">
        {entry.items.map((item, index) => (
          <li
            key={item.item_id}
            className="grid gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p
                className="text-sm font-medium"
                dir={textDirection(item.prompt, null)}
                lang={langAttr(textDirection(item.prompt, null))}
              >
                {index + 1}. {item.prompt}
              </p>
              {item.weight > 1 ? (
                <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                  {tx("Counts as")} {item.weight} {tx("questions")}
                </span>
              ) : null}
            </div>
            {item.ai_issue ? (
              <p className="asm-ai-issue">{aiIssueText(item.ai_issue)}</p>
            ) : item.ai_waiting ? (
              <p className="asm-ai-waiting">{AI_WAITING_TEXT}</p>
            ) : null}
            {item.marking_guide ? (
              <details className="rounded-md border border-border px-3 py-2 text-sm">
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                  {tx("Marking guide")}
                </summary>
                <p
                  className="mt-2 whitespace-pre-wrap"
                  dir={textDirection(item.marking_guide, null)}
                >
                  {item.marking_guide}
                </p>
              </details>
            ) : null}
            <blockquote
              className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm"
              dir={item.response ? textDirection(item.response, null) : undefined}
              lang={item.response ? langAttr(textDirection(item.response, null)) : undefined}
            >
              {item.response || (
                <span className="text-muted-foreground">{tx("No answer given.")}</span>
              )}
            </blockquote>
            {item.can_suggest && item.response ? (
              <SuggestMark
                attemptId={entry.attempt_id}
                itemId={item.item_id}
                aiSetUp={entry.ai_set_up}
                hasGuide={Boolean(item.marking_guide)}
                markMax={item.mark_max}
                suggestion={item.suggestion}
                onUse={(mark) => set(item.item_id, { mark: String(mark) })}
              />
            ) : null}
            <div className="grid gap-3 md:grid-cols-[10rem_1fr]">
              <Field
                label={tx("Mark ({0} to {1})", item.mark_min, item.mark_max)}
                htmlFor={`mark-${item.item_id}`}
                error={touched ? problems[item.item_id] : null}
              >
                <Input
                  id={`mark-${item.item_id}`}
                  inputMode="decimal"
                  value={marks[item.item_id]?.mark ?? ""}
                  onChange={(event) => set(item.item_id, { mark: event.target.value })}
                />
              </Field>
              <Field
                label={tx("Feedback on this answer (the employee sees it)")}
                htmlFor={`feedback-${item.item_id}`}
              >
                <Textarea
                  id={`feedback-${item.item_id}`}
                  rows={2}
                  value={marks[item.item_id]?.feedback ?? ""}
                  onChange={(event) => set(item.item_id, { feedback: event.target.value })}
                />
              </Field>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5 grid gap-3 border-t border-border pt-4">
        <Field label={tx("Overall feedback (the employee sees it)")} htmlFor="overall-feedback">
          <Textarea
            id="overall-feedback"
            rows={3}
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
          />
        </Field>
        {submit.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(submit.error, tx("Couldn't save the marks."))}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button
            onClick={() => {
              setTouched(true);
              if (ready) setConfirming(true);
            }}
          >
            {tx("Save marks and release")}
          </Button>
        </div>
      </div>
      {confirming ? (
        <Dialog open onOpenChange={(open) => (!open ? setConfirming(false) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {tx("Release the result to")} {entry.employee.name}?
              </DialogTitle>
              <DialogDescription>
                {tx(
                  "The score, section scores and your feedback become visible to the employee, and they are notified.",
                )}
                {entry.items.some((item) => item.suggestion)
                  ? " " +
                    tx(
                      "Marks that AI suggested are recorded as checked by you, with whether you changed them.",
                    )
                  : ""}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                {tx("Keep marking")}
              </Button>
              <Button loading={submit.isPending} onClick={release}>
                {tx("Release result")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}

/** "Suggest a mark": advice shown next to the answer. Never fills the mark by itself. */
function SuggestMark({
  attemptId,
  itemId,
  aiSetUp,
  hasGuide,
  markMax,
  suggestion,
  onUse,
}: {
  attemptId: string;
  itemId: string;
  aiSetUp: boolean;
  hasGuide: boolean;
  markMax: number;
  suggestion: MarkSuggestion | null;
  onUse: (mark: number) => void;
}) {
  const tx = useAdminText();
  const suggest = useSuggestMark();
  const shown = suggest.data ?? suggestion;
  if (!aiSetUp)
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        {tx("Suggested marks are not set up. Mark this answer yourself.")}
      </p>
    );
  return (
    <div className="grid gap-2 rounded-md border border-dashed border-border p-3">
      {shown ? (
        <div className="grid gap-1" aria-live="polite">
          <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {tx("Suggested by AI")}
          </p>
          <p className="text-sm">
            <b>
              {shown.mark} {tx("of")} {markMax}
            </b>
            <span className="text-muted-foreground">. {shown.reason}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {tx(
              "A suggestion only. You decide the mark; nothing is saved until you save the marks.",
            )}
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {hasGuide
            ? tx(
                "AI can suggest a mark from the question, its marking guide and this answer. Nothing about the person is sent.",
              )
            : tx(
                "This question has no marking guide, so a suggestion can only judge the answer against the question.",
              )}
        </p>
      )}
      {suggest.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(
            suggest.error,
            tx("The suggestion could not be made. Mark this answer yourself."),
          )}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          loading={suggest.isPending}
          onClick={() => suggest.mutate({ attemptId, itemId })}
        >
          {shown ? tx("Suggest again") : tx("Suggest a mark")}
        </Button>
        {shown ? (
          <Button size="sm" variant="outline" onClick={() => onUse(shown.mark)}>
            {tx("Use")} {shown.mark} {tx("as my mark")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
