import { useAdminText } from "@/i18n/admin-text";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { History, PencilLine, RefreshCw } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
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
import type { AnswerSheet } from "../../model/admin-types";
import {
  REMARK_STATUS_TEXT,
  REASON_MAX,
  changedMarks,
  conflictText,
  correctedDate,
  draftOf,
  errorIdOf,
  formatMark,
  historyBatches,
  invalidFields,
  markProblems,
  reasonProblem,
  type CorrectionDraft,
  type CorrectionView,
} from "../../model/corrections";
import { formatScore } from "../../model/admin-results";
import { langAttr, textDirection } from "../../model/employeeLanguage";
import { errorCode, errorMessage } from "../../queries/admin-common";
import {
  useApplyRemark,
  useCorrection,
  useCorrectionHistory,
  useRefreshCorrection,
  useRemarkPreview,
  useSaveCorrection,
} from "../../queries/admin-corrections";
import { Field, QueryState } from "./AdminParts";
import { formatWhen } from "./admin-ui";
import "./corrections.css";

// Spec 020 part 3: HR (and general admin) correct a released result. The
// server sends can_correct only to them; leaders never see any of this.

/** "Corrected on", the two actions and the history, above the sheet. */
export function CorrectionBar({ sheet, onCorrect }: { sheet: AnswerSheet; onCorrect: () => void }) {
  const tx = useAdminText();
  const [remarking, setRemarking] = useState(false);
  const corrected = correctedDate(sheet.corrected_at);
  return (
    <Card className="asm-correction-bar p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {corrected
            ? tx("Corrected on {0}. The person sees the corrected score.", corrected)
            : tx("Released result. A correction recalculates the total with the same rules.")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setRemarking(true)}>
            <RefreshCw className="h-4 w-4" /> {tx("Re-mark from current keys")}
          </Button>
          <Button onClick={onCorrect}>
            <PencilLine className="h-4 w-4" /> {tx("Correct marks")}
          </Button>
        </div>
      </div>
      {sheet.corrected_at ? <CorrectionHistory attemptId={sheet.attempt_id} /> : null}
      {remarking ? (
        <RemarkDialog attemptId={sheet.attempt_id} onClose={() => setRemarking(false)} />
      ) : null}
    </Card>
  );
}

function CorrectionHistory({ attemptId }: { attemptId: string }) {
  const tx = useAdminText();
  const [open, setOpen] = useState(false);
  const history = useCorrectionHistory(attemptId, open);
  return (
    <details
      className="asm-correction-history mt-3"
      onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer text-sm font-medium">
        <History className="mr-1 inline h-4 w-4" aria-hidden="true" />
        {tx("Correction history")}
      </summary>
      {open ? (
        <QueryState query={history} subject={tx("the correction history")}>
          {(rows) => (
            <ol className="mt-3 grid gap-3">
              {historyBatches(rows).map((batch) => {
                const first = batch[0];
                return (
                  <li key={first.batch_id} className="rounded-md border border-border p-3 text-sm">
                    <p className="font-medium">
                      {first.kind === "remark"
                        ? tx("Re-marked from current keys")
                        : tx("Corrected")}{" "}
                      {tx("by")} {first.by.name}, {tx.time(formatWhen(first.at))}
                      {tx(". Total")} {formatScore(first.old_total)} {tx("to")}{" "}
                      {formatScore(first.new_total)}.
                    </p>
                    <p
                      className="mt-1 whitespace-pre-wrap text-muted-foreground"
                      dir={textDirection(first.reason, null)}
                    >
                      {tx("Reason:")} {first.reason}
                    </p>
                    <ul className="mt-2 grid gap-1">
                      {batch.map((row, index) =>
                        row.item_id ? (
                          <li key={index}>
                            {tx("Question")} {row.number ?? "?"}: {formatMark(row.old_mark)}{" "}
                            {tx("to")} {formatMark(row.new_mark)}
                          </li>
                        ) : (
                          <li key={index}>{tx("Overall feedback changed")}</li>
                        ),
                      )}
                    </ul>
                  </li>
                );
              })}
            </ol>
          )}
        </QueryState>
      ) : null}
    </details>
  );
}

/** A 409 explained in words, with a way to read the saved state again. */
function Conflict({ error, onRefresh }: { error: unknown; onRefresh: () => void }) {
  const tx = useAdminText();
  const text = conflictText(errorCode(error));
  return (
    <div role="alert" className="asm-correction-alert grid gap-2 text-sm">
      <p>{text ?? errorMessage(error, tx("The change could not be saved."))}</p>
      {text ? (
        <div>
          <Button variant="outline" onClick={onRefresh}>
            <RefreshCw className="h-4 w-4" /> {tx("Refresh")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Correction mode: the released marks, prefilled, with a required reason. */
export function CorrectionForm({ sheet, onDone }: { sheet: AnswerSheet; onDone: () => void }) {
  const tx = useAdminText();
  const correction = useCorrection(sheet.attempt_id, true);
  return (
    <QueryState query={correction} subject={tx("the saved marks")}>
      {(view) => <CorrectionFields key={view.revision} sheet={sheet} view={view} onDone={onDone} />}
    </QueryState>
  );
}

function CorrectionFields({
  sheet,
  view,
  onDone,
}: {
  sheet: AnswerSheet;
  view: CorrectionView;
  onDone: () => void;
}) {
  const tx = useAdminText();
  const save = useSaveCorrection(sheet.attempt_id);
  const refresh = useRefreshCorrection();
  const [draft, setDraft] = useState<CorrectionDraft>(() => draftOf(view));
  const [overall, setOverall] = useState(view.feedback);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const problems = markProblems(view, draft);
  const reasonError = reasonProblem(reason);
  const invalid = invalidFields(view, problems, reasonError);
  const marks = changedMarks(view, draft);
  const overallChanged = overall.trim() !== view.feedback.trim();
  const nothing = marks.length === 0 && !overallChanged;
  const questions = new Map(sheet.items.map((item) => [item.item_id, item]));
  const set = (itemId: string, patch: Partial<{ mark: string; feedback: string }>) =>
    setDraft((current) => ({ ...current, [itemId]: { ...current[itemId], ...patch } }));
  const submit = () => {
    setTouched(true);
    if (invalid.length > 0) {
      // Focus the first invalid field; the summary region announces the rest.
      document.getElementById(invalid[0].id)?.focus();
      return;
    }
    if (nothing) {
      summaryRef.current?.focus();
      return;
    }
    // mutateAsync, not per-call callbacks: the save refreshes the sheet, which
    // remounts this form (keyed by revision) and would drop an onSuccess callback.
    save
      .mutateAsync({
        expected_revision: view.revision,
        reason: reason.trim(),
        marks,
        ...(overallChanged ? { feedback: overall.trim() } : {}),
      })
      .then(
        (saved) => {
          toast.success(
            tx(
              "Result corrected: {0} out of 10{1}.",
              formatScore(saved.score_total),
              saved.passed === null ? "" : saved.passed ? ", passed" : ", not yet",
            ),
          );
          onDone();
        },
        () => undefined, // shown by the form from save.error
      );
  };
  return (
    <Card className="asm-correction p-5">
      <h2 className="text-base font-semibold">{tx("Correct marks")}</h2>
      <p className="text-sm text-muted-foreground">
        {tx("Current total")} {formatScore(view.score_total)}{" "}
        {tx(
          "out of 10. Change any mark or feedback; the total, section scores and pass or not yet are recalculated the same way as at release. The old marks stay in the correction history.",
        )}
      </p>
      <ol className="mt-4 grid gap-4">
        {view.items.map((item) => {
          const question = questions.get(item.item_id);
          const answer = question?.answer_text || (question?.answer ?? "");
          const error = touched ? problems[item.item_id] : null;
          const markId = `correct-mark-${item.item_id}`;
          return (
            <li
              key={item.item_id}
              className="grid gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
            >
              <p
                className="text-sm font-medium"
                dir={question ? textDirection(question.prompt, null) : undefined}
                lang={question ? langAttr(textDirection(question.prompt, null)) : undefined}
              >
                {item.number}. {question?.prompt ?? item.item_id}
              </p>
              <p className="text-sm text-muted-foreground">
                {tx("Answer:")} {answer === "" ? tx("No answer given.") : String(answer)}
                {item.keyed ? " " + tx("(marked from the answer key: 1 is right, 0 is wrong)") : ""}
              </p>
              <div className="grid gap-3 md:grid-cols-[10rem_1fr]">
                <Field
                  label={
                    item.keyed
                      ? tx("Mark (1 is right, 0 is wrong)")
                      : tx(
                          "Mark ({0} to {1}{2})",
                          item.min_mark,
                          item.max_mark,
                          item.mark_step && item.mark_step !== 1
                            ? `, steps of ${item.mark_step}`
                            : "",
                        )
                  }
                  htmlFor={markId}
                  error={error}
                  errorId={errorIdOf(markId)}
                  announce={false}
                >
                  <Input
                    id={markId}
                    inputMode="decimal"
                    value={draft[item.item_id]?.mark ?? ""}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? errorIdOf(markId) : undefined}
                    onChange={(event) => set(item.item_id, { mark: event.target.value })}
                  />
                </Field>
                <Field
                  label={tx("Feedback on question {0} (the person sees it)", item.number)}
                  htmlFor={`correct-feedback-${item.item_id}`}
                >
                  <Textarea
                    id={`correct-feedback-${item.item_id}`}
                    rows={2}
                    maxLength={4000}
                    value={draft[item.item_id]?.feedback ?? ""}
                    onChange={(event) => set(item.item_id, { feedback: event.target.value })}
                  />
                </Field>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-5 grid gap-3 border-t border-border pt-4">
        <Field label={tx("Overall feedback (the person sees it)")} htmlFor="correct-overall">
          <Textarea
            id="correct-overall"
            rows={3}
            maxLength={4000}
            value={overall}
            onChange={(event) => setOverall(event.target.value)}
          />
        </Field>
        <Field
          label={tx("Reason for the correction (HR only, kept in the history)")}
          htmlFor="correct-reason"
          error={touched ? reasonError : null}
          errorId={errorIdOf("correct-reason")}
          announce={false}
        >
          <Textarea
            id="correct-reason"
            rows={2}
            maxLength={REASON_MAX}
            value={reason}
            aria-invalid={touched && reasonError ? true : undefined}
            aria-describedby={touched && reasonError ? errorIdOf("correct-reason") : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        {/* One summary region for the form's errors (not one alert per field). */}
        <div ref={summaryRef} tabIndex={-1} role="alert" className="text-sm text-destructive">
          {touched && invalid.length > 0 ? (
            <>
              <p>
                {invalid.length === 1
                  ? tx("Fix 1 field before saving:")
                  : tx("Fix {0} fields before saving:", invalid.length)}
              </p>
              <ul className="mt-1 list-disc ps-5">
                {invalid.map((field) => (
                  <li key={field.id}>
                    <a
                      href={`#${field.id}`}
                      className="underline"
                      onClick={(event) => {
                        event.preventDefault();
                        document.getElementById(field.id)?.focus();
                      }}
                    >
                      {tx.label(field.label)}
                    </a>
                    : {tx.label(field.message)}
                  </li>
                ))}
              </ul>
            </>
          ) : touched && nothing ? (
            <p>{tx("Change at least one mark or feedback before saving.")}</p>
          ) : null}
        </div>
        {save.isError ? <Conflict error={save.error} onRefresh={() => void refresh()} /> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onDone}>
            {tx("Cancel")}
          </Button>
          <Button onClick={submit} loading={save.isPending} disabled={save.isPending}>
            {tx("Save corrections")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function RemarkDialog({ attemptId, onClose }: { attemptId: string; onClose: () => void }) {
  const tx = useAdminText();
  const preview = useRemarkPreview(attemptId);
  const apply = useApplyRemark(attemptId);
  const refresh = useRefreshCorrection();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  // One preview when the dialog opens (a ref keeps it to one in strict mode).
  const started = useRef(false);
  const { mutate: runPreview } = preview;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    runPreview();
  }, [runPreview]);
  const data = preview.data;
  const changes = data?.rows.filter((row) => row.status === "changed").length ?? 0;
  const needsPerson = data?.rows.filter((row) => row.status === "needs_person").length ?? 0;
  const reasonError = reasonProblem(reason);
  const confirm = () => {
    setTouched(true);
    if (!data || reasonError || changes === 0) return;
    apply
      .mutateAsync({
        expected_revision: data.revision,
        reason: reason.trim(),
        preview_hash: data.preview_hash,
      })
      .then(
        (saved) => {
          toast.success(tx("Re-marked: {0} out of 10.", formatScore(saved.score_total)));
          onClose();
        },
        () => undefined, // shown in the dialog from apply.error
      );
  };
  const again = () => {
    apply.reset();
    void refresh();
    preview.mutate();
  };
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-auto">
        <DialogHeader>
          <DialogTitle>{tx("Re-mark from current keys")}</DialogTitle>
          <DialogDescription>
            {tx(
              "Questions with an answer key are marked again from the test's latest published version. Written answers are not re-marked. Nothing changes until you apply.",
            )}
          </DialogDescription>
        </DialogHeader>
        {preview.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {tx("Checking the answers against the current keys…")}
          </p>
        ) : preview.isError ? (
          <Conflict error={preview.error} onRefresh={again} />
        ) : data ? (
          <div className="grid gap-3">
            <div className="overflow-x-auto">
              <table className="asm-remark-table w-full text-sm">
                <caption className="sr-only">{tx("Marks before and after re-marking")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{tx("Question")}</th>
                    <th scope="col">{tx("Before")}</th>
                    <th scope="col">{tx("After")}</th>
                    <th scope="col">{tx("Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={row.item_id} data-status={row.status}>
                      <td>
                        {tx("Question")} {row.number}
                      </td>
                      <td>
                        {formatMark(row.before)} {tx("of")} {formatMark(row.max)}
                      </td>
                      <td>
                        {formatMark(row.after)} {tx("of")} {formatMark(row.max)}
                      </td>
                      <td>{tx.label(REMARK_STATUS_TEXT[row.status])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm">
              {tx("Total")} {formatScore(data.before_total)} {tx("now,")}{" "}
              {formatScore(data.after_total)} {tx("after re-marking.")} {changes}{" "}
              {changes === 1 ? tx("question changes") : tx("questions change")}.
            </p>
            {needsPerson > 0 ? (
              <p className="asm-remark-note text-sm">
                {needsPerson} {needsPerson === 1 ? tx("answer needs") : tx("answers need")}{" "}
                {tx(
                  "a person: the typed answer does not match the current key, so its mark stays. Use Correct marks to change it.",
                )}
              </p>
            ) : null}
            {changes > 0 ? (
              <Field
                label={tx("Reason for re-marking (HR only, kept in the history)")}
                htmlFor="remark-reason"
                error={touched ? reasonError : null}
                errorId={errorIdOf("remark-reason")}
              >
                <Input
                  id="remark-reason"
                  value={reason}
                  maxLength={REASON_MAX}
                  aria-invalid={touched && reasonError ? true : undefined}
                  aria-describedby={touched && reasonError ? errorIdOf("remark-reason") : undefined}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            ) : (
              <p className="text-sm text-muted-foreground">
                {tx("The current keys give the same marks. There is nothing to apply.")}
              </p>
            )}
            {apply.isError ? <Conflict error={apply.error} onRefresh={again} /> : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {changes > 0 ? tx("Keep the current marks") : tx("Close")}
          </Button>
          {changes > 0 ? (
            <Button onClick={confirm} loading={apply.isPending} disabled={apply.isPending}>
              {tx("Apply re-mark")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
