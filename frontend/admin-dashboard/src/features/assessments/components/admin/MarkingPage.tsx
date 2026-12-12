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
import type { MarkingItem } from "../../model/contracts";
import { formatScore, markProblem } from "../../model/admin-results";
import { errorMessage } from "../../queries/admin-common";
import { useMarkingQueue, useSubmitMarks } from "../../queries/admin-exams";
import { AssessmentsPage, Empty, Field, Pager, QueryState } from "./AdminParts";
import { formatWhen } from "./admin-ui";

export function MarkingPage() {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const queue = useMarkingQueue(page);
  return (
    <AssessmentsPage
      title="Marking and release"
      description="Written answers wait here for a person's mark. Saving the marks releases the result to the employee."
    >
      <QueryState query={queue} subject="the marking queue">
        {(result) => {
          if (result.data.length === 0)
            return (
              <Empty title="Nothing to mark">
                Attempts with written answers appear here after they are submitted.
              </Empty>
            );
          const current =
            result.data.find((entry) => entry.attempt_id === selected) ?? result.data[0];
          return (
            <div className="grid gap-4 lg:grid-cols-[minmax(220px,300px)_minmax(0,1fr)]">
              <Card className="p-2">
                <nav aria-label="Attempts to mark" className="asm-item-list">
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
                        {entry.exam.code}, submitted {formatWhen(entry.submitted_at)}
                      </span>
                    </button>
                  ))}
                </nav>
                <Pager meta={result.meta} onPage={setPage} />
              </Card>
              <MarkForm
                key={`${current.attempt_id}:${current.revision}`}
                entry={current}
                done={() => setSelected(null)}
              />
            </div>
          );
        }}
      </QueryState>
    </AssessmentsPage>
  );
}

function MarkForm({ entry, done }: { entry: MarkingItem; done: () => void }) {
  const submit = useSubmitMarks();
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
            `Released to ${entry.employee.name}: ${formatScore(result.score_total)} out of 10${
              result.passed === null ? "" : result.passed ? ", passed" : ", not yet"
            }.`,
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
      <p className="text-sm text-muted-foreground">Submitted {formatWhen(entry.submitted_at)}</p>
      <ol className="mt-4 grid gap-5">
        {entry.items.map((item, index) => (
          <li
            key={item.item_id}
            className="grid gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
          >
            <p className="text-sm font-medium">
              {index + 1}. {item.prompt}
            </p>
            <blockquote
              className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm"
              dir="auto"
            >
              {item.response || <span className="text-muted-foreground">No answer given.</span>}
            </blockquote>
            <div className="grid gap-3 md:grid-cols-[10rem_1fr]">
              <Field
                label={`Mark (${item.mark_min} to ${item.mark_max})`}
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
                label="Feedback on this answer (the employee sees it)"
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
        <Field label="Overall feedback (the employee sees it)" htmlFor="overall-feedback">
          <Textarea
            id="overall-feedback"
            rows={3}
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
          />
        </Field>
        {submit.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(submit.error, "Couldn't save the marks.")}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button
            onClick={() => {
              setTouched(true);
              if (ready) setConfirming(true);
            }}
          >
            Save marks and release
          </Button>
        </div>
      </div>
      {confirming ? (
        <Dialog open onOpenChange={(open) => (!open ? setConfirming(false) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Release the result to {entry.employee.name}?</DialogTitle>
              <DialogDescription>
                The score, section scores and your feedback become visible to the employee, and they
                are notified.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                Keep marking
              </Button>
              <Button loading={submit.isPending} onClick={release}>
                Release result
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}
