// Owner request 14 Dec: HR marks written answers with AI on demand, without
// waiting for the background worker. The server runs the same marking as the
// worker (two marks per answer, validated, fallback to a person) and answers
// when it is done, so progress here counts finished requests.
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import type { AiMarkingRun } from "../../model/contracts";
import { AI_NOT_SET_UP_TEXT, runLines, type QuestionLabels } from "../../model/admin-results";
import { errorMessage } from "../../queries/admin-common";
import { useMarkWithAi } from "../../queries/admin-exams";

const answers = (count: number) => `${count} ${count === 1 ? "answer" : "answers"}`;

/** "Mark with AI now" for one attempt; the outcome per answer shows under it. */
export function MarkWithAiButton({
  attemptId,
  aiSetUp,
  waiting,
  labels,
  onRun,
  showResult = true,
}: {
  attemptId: string;
  aiSetUp: boolean;
  /** How many answers the run will try: shown while it works. */
  waiting: number;
  labels: QuestionLabels;
  /** Called with the outcome lines when the run is done. */
  onRun?: (lines: string[], run: AiMarkingRun) => void;
  /** Off when the parent keeps the lines (the marking form remounts on refresh). */
  showResult?: boolean;
}) {
  const mark = useMarkWithAi();
  const [lines, setLines] = useState<string[]>([]);
  const run = () =>
    mark.mutate(attemptId, {
      onSuccess: (result) => {
        const text = runLines(result, labels);
        setLines(text);
        onRun?.(text, result);
        if (result.released)
          toast.success("All written answers are marked. The result is released.");
      },
      onError: (error) => toast.error(errorMessage(error, "AI marking could not run.")),
    });
  return (
    <div className="asm-ai-run">
      <div className="asm-ai-run-row">
        <Button
          size="sm"
          variant="outline"
          disabled={!aiSetUp || mark.isPending}
          loading={mark.isPending}
          onClick={run}
        >
          <Sparkles aria-hidden="true" />
          {mark.isPending ? `Marking ${answers(waiting)}…` : "Mark with AI now"}
        </Button>
        {!aiSetUp ? <span className="asm-ai-run-note">{AI_NOT_SET_UP_TEXT}</span> : null}
      </div>
      {showResult && lines.length > 0 ? (
        <ul className="asm-ai-run-result" aria-live="polite">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** "Mark all waiting with AI": one attempt per request, so progress is real. */
export function MarkAllWithAiButton({
  attemptIds,
  aiSetUp,
}: {
  attemptIds: string[];
  aiSetUp: boolean;
}) {
  const mark = useMarkWithAi();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const start = async () => {
    const ids = [...attemptIds];
    let marked = 0;
    let sent = 0;
    let busy = 0;
    let failed = 0;
    setSummary(null);
    for (const [index, attemptId] of ids.entries()) {
      setProgress({ done: index + 1, total: ids.length });
      try {
        const run = await mark.mutateAsync(attemptId);
        if (run.busy) busy += 1;
        for (const answer of run.answers) {
          if (answer.result === "marked") marked += 1;
          if (answer.result === "sent_to_person") sent += 1;
        }
      } catch {
        failed += 1;
      }
    }
    setProgress(null);
    const parts = [`AI marked ${answers(marked)}, ${sent} sent to a person.`];
    if (busy) parts.push(`${busy} already being marked by another run.`);
    if (failed) parts.push(`${failed} could not be marked now; try again.`);
    setSummary(parts.join(" "));
  };
  if (attemptIds.length === 0 && !summary) return null;
  return (
    <div className="asm-ai-run asm-ai-run-all">
      <div className="asm-ai-run-row">
        <Button
          size="sm"
          disabled={!aiSetUp || progress !== null || attemptIds.length === 0}
          loading={progress !== null}
          onClick={() => void start()}
        >
          <Sparkles aria-hidden="true" />
          {progress
            ? `Marking ${progress.done} of ${progress.total}…`
            : `Mark all waiting with AI (${attemptIds.length})`}
        </Button>
        {!aiSetUp ? <span className="asm-ai-run-note">{AI_NOT_SET_UP_TEXT}</span> : null}
      </div>
      {summary ? (
        <p className="asm-ai-run-result" aria-live="polite">
          {summary}
        </p>
      ) : null}
    </div>
  );
}
