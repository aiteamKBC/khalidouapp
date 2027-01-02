// Live staff-survey parts shared by the insights page and the schedule:
// open/closed badge, "N answered of M eligible", "Close survey now", and the
// AI reading card (owner request of 13 Dec 2026, parts A and B).
import { useAdminText } from "@/i18n/admin-text";
import { useState, type ReactNode } from "react";
import { RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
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
import type {
  SurveyDimensionLabel,
  SurveyReading,
  SurveyReadingAction,
  SurveyReadingPoint,
} from "../../model/contracts";
import { dimensionLabel } from "../../model/admin-results";
import {
  PRIORITY_TEXT,
  READING_SECTIONS,
  answeredText,
  evidenceText,
  liveBadge,
  readingErrorText,
  readingStateText,
  weakestEvidence,
} from "../../model/admin-survey";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useSurveyLiveActions, useSurveyReading } from "../../queries/admin-survey";
import { Badge, ErrorNote } from "./AdminParts";
import { formatDay, formatWhen } from "./admin-ui";

export function LiveBadge({ status, closesAt }: { status: "open" | "closed"; closesAt: string }) {
  const tx = useAdminText();
  const badge = liveBadge(status, closesAt, formatDay);
  return <Badge status={badge.tone} label={tx.label(badge.label)} />;
}

export function AnsweredCount({
  participation,
  eligible,
}: {
  participation: number;
  eligible: number;
}) {
  return <span className="font-mono-numeric text-sm">{answeredText(participation, eligible)}</span>;
}

type ClosingWindow = {
  id: string;
  period: string;
  participation_count: number;
  eligible_count: number;
};

/** HR only. Confirms before closing; the server refuses a window that is not open. */
export function CloseSurveyButton({ window }: { window: ClosingWindow }) {
  const tx = useAdminText();
  const [open, setOpen] = useState(false);
  const actions = useSurveyLiveActions();
  const close = () =>
    actions.close.mutate(window.id, {
      onSuccess: () => {
        toast.success(tx("The {0} survey is closed.", window.period));
        setOpen(false);
      },
      onError: (error) =>
        toast.error(
          errorCode(error) === "SURVEY_NOT_OPEN"
            ? tx("This survey has already closed.")
            : errorMessage(error, tx("Couldn't close the survey.")),
        ),
    });
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {tx("Close survey now")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(value) => (!value ? setOpen(false) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {tx("Close the")} {window.period} {tx("survey now?")}
              </DialogTitle>
              <DialogDescription>
                {tx("Nobody can answer after this, and it can't be reopened.")}{" "}
                {answeredText(window.participation_count, window.eligible_count)}{" "}
                {tx("so far. The AI reading of the final results is written in the background.")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>
                {tx("Keep it open")}
              </Button>
              <Button variant="destructive" loading={actions.close.isPending} onClick={close}>
                {tx("Close survey now")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

// ---- AI reading --------------------------------------------------------------------

export function ReadingCard({
  windowId,
  windowStatus,
  labels,
  canAnalyse,
  onCreateAction,
}: {
  windowId: string;
  windowStatus: "open" | "closed";
  labels: SurveyDimensionLabel[];
  canAnalyse: boolean;
  onCreateAction: (action: SurveyReadingAction) => void;
}) {
  const tx = useAdminText();
  const reading = useSurveyReading(windowId, windowStatus);
  const actions = useSurveyLiveActions();
  const analyse = () =>
    actions.analyse.mutate(windowId, {
      onSuccess: () => toast.success(tx("Analysis asked for. It appears here in a few minutes.")),
      onError: (error) =>
        toast.error(
          errorCode(error) === "SURVEY_READING_TOO_SOON"
            ? tx("An analysis was asked for less than a minute ago. Try again shortly.")
            : errorMessage(error, tx("Couldn't ask for an analysis.")),
        ),
    });
  const data = reading.data;
  const waiting = Boolean(
    data && (data.pending || data.state === "queued" || data.state === "running"),
  );
  return (
    <Card className="asm-ai mb-5 p-0" aria-labelledby="survey-ai-title">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 id="survey-ai-title" className="flex items-center gap-2 text-sm font-semibold">
            <span className="asm-ai-tag">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> {tx("Written by AI")}
            </span>
            {tx("Reading of these results")}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {tx(
              "Made only from the averages and counts below, never from anyone's answers. Check it against the tables before you act on it.",
            )}
          </p>
        </div>
        {canAnalyse ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!data?.configured || waiting}
            loading={actions.analyse.isPending}
            onClick={analyse}
          >
            <RefreshCw className="h-4 w-4" /> {tx("Analyse again")}
          </Button>
        ) : null}
      </div>
      <div className="px-5 py-4">
        {reading.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {tx("Loading the AI reading…")}
          </p>
        ) : reading.isError && !data ? (
          <ErrorNote
            error={reading.error}
            subject={tx("the AI reading")}
            retry={() => void reading.refetch()}
          />
        ) : data ? (
          <ReadingBody reading={data} labels={labels} onCreateAction={onCreateAction} />
        ) : null}
      </div>
    </Card>
  );
}

function ReadingBody({
  reading,
  labels,
  onCreateAction,
}: {
  reading: SurveyReading;
  labels: SurveyDimensionLabel[];
  onCreateAction: (action: SurveyReadingAction) => void;
}) {
  const tx = useAdminText();
  const empty = readingStateText(reading);
  const labelFor = (key: string) => dimensionLabel(key, labels);
  const notes: string[] = [];
  if (reading.pending)
    notes.push(
      reading.pending.state === "running"
        ? tx("A new reading is being written now.")
        : tx("A new reading is waiting to be written."),
    );
  if (reading.state === "ready" && reading.responses_since)
    notes.push(
      tx(
        reading.responses_since === 1
          ? "{0} response has arrived since this reading."
          : "{0} responses have arrived since this reading.",
        reading.responses_since,
      ),
    );
  if (reading.last_failure)
    notes.push(
      tx(
        "The latest attempt failed: {0}",
        tx.label(readingErrorText(reading.last_failure.error_code)),
      ),
    );
  if (!reading.configured && reading.state === "ready")
    notes.push(tx("AI reading is no longer set up on the server, so this one won't be updated."));
  if (!reading.result || reading.state !== "ready")
    return (
      <div>
        {empty ? (
          <>
            <p className="text-sm font-medium">{tx.label(empty.title)}</p>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">{tx.label(empty.body)}</p>
          </>
        ) : null}
        <Notes notes={notes} />
      </div>
    );
  const result = reading.result;
  const sections = READING_SECTIONS.filter((section) => result[section.key].length > 0);
  return (
    <div className="grid gap-4">
      <p className="asm-ai-meta">
        <span>
          {tx("Written")} {tx.time(formatWhen(reading.generated_at))}
        </span>
        <span>
          {tx("Covers")} {reading.response_count}{" "}
          {reading.response_count === 1 ? tx("response") : tx("responses")}
        </span>
        {result.dropped > 0 ? (
          <span>
            {result.dropped} {result.dropped === 1 ? tx("point was") : tx("points were")}{" "}
            {tx("left out because they cited figures that don't exist")}
          </span>
        ) : null}
      </p>
      {reading.low_data ? (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-[var(--admin-amber-soft)] p-3 text-sm">
          <TriangleAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--admin-amber)]"
            aria-hidden="true"
          />
          <p>
            {tx(
              "Based on very little data: fewer than 5 responses. Treat it as a first impression, not a finding.",
            )}
          </p>
        </div>
      ) : null}
      <Notes notes={notes} />
      {result.summary ? <p className="asm-ai-summary">{result.summary}</p> : null}
      {sections.length > 0 ? (
        <div className="asm-ai-sections">
          {sections.map((section) => (
            <section key={section.key} aria-label={tx.label(section.title)}>
              <h3 className="asm-ai-heading">{tx.label(section.title)}</h3>
              {result[section.key].map((point, index) => (
                <Point key={index} point={point} labelFor={labelFor} />
              ))}
            </section>
          ))}
        </div>
      ) : null}
      {result.actions.length > 0 ? (
        <section aria-label={tx("Suggested actions")}>
          <h3 className="asm-ai-heading">{tx("Suggested actions")}</h3>
          {result.actions.map((action, index) => (
            <Point key={index} point={action} labelFor={labelFor}>
              <span className="text-xs text-muted-foreground">
                {tx.label(PRIORITY_TEXT[action.priority])}
              </span>
              <Button size="sm" variant="outline" onClick={() => onCreateAction(action)}>
                {tx("Create action")}
              </Button>
            </Point>
          ))}
        </section>
      ) : null}
      {sections.length === 0 && result.actions.length === 0 && !result.summary ? (
        <p className="text-sm text-muted-foreground">
          {tx("The AI found nothing it could support from these figures.")}
        </p>
      ) : null}
    </div>
  );
}

function Notes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className="grid gap-1 text-xs text-muted-foreground" aria-live="polite">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}

function Point({
  point,
  labelFor,
  children,
}: {
  point: SurveyReadingPoint;
  labelFor: (key: string) => string;
  children?: ReactNode;
}) {
  const tx = useAdminText();
  const weakest = weakestEvidence(point);
  return (
    <div className="asm-ai-point">
      <div className="min-w-0">
        <h4>{point.title}</h4>
        {point.detail ? <p>{point.detail}</p> : null}
        <p className="asm-ai-evidence">
          {tx("Rests on")} {evidenceText(point, labelFor)}
          {weakest !== null && weakest < 5 ? " " + tx("(thin evidence)") : ""}
        </p>
      </div>
      {children ? <div className="asm-ai-point-actions">{children}</div> : null}
    </div>
  );
}
