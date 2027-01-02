// Spec 018: "Export" on Results and Candidates (HR only). Choose a format and
// who is in it, see "N people, M attempts" before starting, optionally write
// missing AI summaries first (its own confirm), then download. Up to 25
// people download at once; more are built in the background with progress.
import { useAdminText } from "@/i18n/admin-text";
import { useEffect, useState } from "react";
import { AlertTriangle, Download, FileDown, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  EMPTY_SCOPE_TEXT,
  FORMAT_OPTIONS,
  SUMMARY_LIMIT,
  TTL_HOURS,
  backgroundText,
  buildScope,
  canDownload,
  exportErrorText,
  filtersLabel,
  formatHasLanguage,
  formatLabel,
  isRunning,
  missingCount,
  missingIds,
  missingText,
  peopleText,
  previewText,
  scopeProblems,
  staleCount,
  staleText,
  summariesConfirmText,
  tickedLabel,
  type ExportFormat,
  type ExportJob,
  type ExportLanguage,
  type ExportPreview,
  type ExportSource,
  type PageFilters,
  type ScopeChoice,
} from "../../model/exports";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useExportActions, useExportJob, useExportPreview } from "../../queries/exports";
import { Field } from "./AdminParts";
import { useSaveExport } from "./export-ui";
import { JobProgress } from "./ExportsPanel";

type Step = "choose" | "summaries" | "job";

export function ExportDialog({
  source,
  ticked,
  filters,
  filterLines,
  ignoredNote,
  close,
}: {
  source: ExportSource;
  /** Ticked people (employee ids). */
  ticked: string[];
  filters: PageFilters;
  /** Readable filters in use, e.g. "Team: Sales". */
  filterLines: string[];
  /** Page filters the export does not use, said plainly. */
  ignoredNote?: string;
  close: () => void;
}) {
  const tx = useAdminText();
  const actions = useExportActions();
  const { save, savingId } = useSaveExport();
  const [format, setFormat] = useState<ExportFormat>("xlsx");
  const [language, setLanguage] = useState<ExportLanguage>("en");
  const [choice, setChoice] = useState<ScopeChoice>(ticked.length > 0 ? "ticked" : "filters");
  const [step, setStep] = useState<Step>("choose");
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [summaryJobId, setSummaryJobId] = useState<string | null>(null);

  const scope = buildScope({ source, choice, ticked, filters });
  const problems = scopeProblems(scope);
  const preview = useExportPreview(problems.length === 0 && step !== "job" ? scope : null);
  const shown = preview.settling ? undefined : preview.data;
  const job = useExportJob(jobId, actions.start.data);
  const summaryJob = useExportJob(summaryJobId, actions.summaries.data);
  const { refreshPreviews } = actions;

  // When the summaries job finishes, count missing and stale summaries again (once).
  const summaryDoneId = summaryJob.data && !isRunning(summaryJob.data) ? summaryJob.data.id : null;
  useEffect(() => {
    if (summaryDoneId) void refreshPreviews();
  }, [summaryDoneId, refreshPreviews]);

  const starting = actions.start.isPending;
  const canStart =
    problems.length === 0 &&
    shown !== undefined &&
    !preview.isFetching &&
    shown.people_count > 0 &&
    !starting;

  const start = () => {
    setError(null);
    actions.start.mutate(
      { ...scope, format, language },
      {
        onSuccess: (created) => {
          setJobId(created.id);
          setStep("job");
          // A sync job (up to 25 people) is ready now: download at once.
          if (canDownload(created)) save(created);
        },
        onError: (failure) =>
          setError(
            exportErrorText(
              errorCode(failure),
              errorMessage(failure, tx("The export couldn't be started. Try again.")),
            ),
          ),
      },
    );
  };

  const startSummaries = (people: string[]) => {
    setError(null);
    actions.summaries.mutate(
      { people, language },
      {
        onSuccess: (created) => {
          setSummaryJobId(created.id);
          setStep("choose");
        },
        onError: (failure) => {
          setStep("choose");
          setError(
            exportErrorText(
              errorCode(failure),
              errorMessage(failure, tx("The summaries couldn't be started. Try again.")),
            ),
          );
        },
      },
    );
  };

  const title =
    source === "candidates"
      ? tx("Export candidate results")
      : source === "employees"
        ? tx("Export employees' results")
        : tx("Export results");

  return (
    <Dialog open onOpenChange={(open) => (!open && !starting ? close() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-auto">
        {step === "job" && job.data ? (
          <JobStep job={job.data} saving={savingId === job.data.id} onSave={save} close={close} />
        ) : step === "summaries" && shown ? (
          <SummariesConfirm
            preview={shown}
            busy={actions.summaries.isPending}
            back={() => setStep("choose")}
            confirm={startSummaries}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>
                {tx(
                  "Released results only. Excel, CSV and the comparison PDF never include answers. The export is recorded in the audit log.",
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-5">
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-semibold">{tx("Format")}</legend>
                <RadioGroup
                  value={format}
                  onValueChange={(value) => setFormat(value as ExportFormat)}
                  className="grid gap-2 sm:grid-cols-2"
                  aria-label={tx("Format")}
                >
                  {FORMAT_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      htmlFor={`export-format-${option.value}`}
                      className="flex cursor-pointer gap-3 rounded-lg border border-border p-3 text-sm has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-muted/40"
                    >
                      <RadioGroupItem
                        id={`export-format-${option.value}`}
                        value={option.value}
                        className="mt-0.5"
                      />
                      <span className="grid gap-0.5">
                        <span className="font-medium">{tx.label(option.label)}</span>
                        <span className="text-xs text-muted-foreground">
                          {tx.label(option.hint)}
                        </span>
                        {option.warning ? (
                          <span className="mt-1 flex gap-1.5 text-xs font-medium text-destructive">
                            <AlertTriangle
                              className="mt-px h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            {option.warning}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </fieldset>

              {formatHasLanguage(format) ? (
                <Field label={tx("Report language")} htmlFor="export-language">
                  <Select
                    value={language}
                    onValueChange={(value) => setLanguage(value as ExportLanguage)}
                  >
                    <SelectTrigger id="export-language" className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en">{tx("English")}</SelectItem>
                      <SelectItem value="ar">{tx("Arabic")}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}

              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-semibold">{tx("Who")}</legend>
                <RadioGroup
                  value={choice}
                  onValueChange={(value) => setChoice(value as ScopeChoice)}
                  className="grid gap-2"
                  aria-label={tx("Who is in the export")}
                >
                  <label
                    htmlFor="export-scope-ticked"
                    className="flex items-center gap-2 text-sm aria-disabled:opacity-50"
                    aria-disabled={ticked.length === 0}
                  >
                    <RadioGroupItem
                      id="export-scope-ticked"
                      value="ticked"
                      disabled={ticked.length === 0}
                    />
                    {tickedLabel(ticked.length)}
                  </label>
                  <label htmlFor="export-scope-filters" className="flex items-center gap-2 text-sm">
                    <RadioGroupItem id="export-scope-filters" value="filters" />
                    {filtersLabel(source)}
                  </label>
                </RadioGroup>
                {ticked.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {tx("Tick rows in the table to export only those people.")}
                  </p>
                ) : null}
                {filterLines.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {choice === "ticked"
                      ? tx("Their attempts are narrowed by") + " "
                      : tx("Filters:") + " "}
                    {filterLines.join(", ")}.
                  </p>
                ) : null}
                {ignoredNote ? (
                  <p className="text-xs text-muted-foreground">{ignoredNote}</p>
                ) : null}
              </fieldset>

              <PreviewPanel
                problems={problems}
                preview={shown}
                updating={preview.isFetching}
                failed={preview.isError && !preview.settling}
                failure={preview.error}
                retry={() => void preview.refetch()}
                summaryJob={summaryJob.data}
                askSummaries={() => setStep("summaries")}
              />

              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {tx.label(error)}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={close} disabled={starting}>
                {tx("Cancel")}
              </Button>
              <Button loading={starting} disabled={!canStart} onClick={start}>
                <FileDown className="h-4 w-4" /> {tx("Export")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** "N people, M attempts", the background note, and the AI summary lines. */
function PreviewPanel({
  problems,
  preview,
  updating,
  failed,
  failure,
  retry,
  summaryJob,
  askSummaries,
}: {
  problems: string[];
  preview: ExportPreview | undefined;
  updating: boolean;
  failed: boolean;
  failure: unknown;
  retry: () => void;
  summaryJob: ExportJob | undefined;
  askSummaries: () => void;
}) {
  const tx = useAdminText();
  if (problems.length > 0) {
    return (
      <ul className="grid list-disc gap-0.5 ps-5 text-sm text-destructive" role="alert">
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    );
  }
  if (failed) {
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">
        <p className="text-destructive">
          {exportErrorText(
            errorCode(failure),
            errorMessage(failure, tx("Couldn't count who this export covers.")),
          )}
        </p>
        <Button size="sm" variant="outline" className="mt-2" onClick={retry}>
          <RefreshCw className="h-4 w-4" /> {tx("Try again")}
        </Button>
      </div>
    );
  }
  if (!preview) {
    return (
      <p
        role="status"
        className="rounded-lg border border-border p-3 text-sm text-muted-foreground"
      >
        {tx("Counting people and attempts…")}
      </p>
    );
  }
  const missing = missingCount(preview);
  const stale = staleText(staleCount(preview));
  const background = backgroundText(preview.people_count, preview.sync);
  const summariesRunning = summaryJob && isRunning(summaryJob);
  return (
    <section
      className="grid gap-2 rounded-lg border border-border p-3"
      aria-live="polite"
      aria-label={tx("What this export covers")}
    >
      <p className="text-sm font-semibold">
        {previewText(preview)}
        {updating ? (
          <span className="ms-2 text-xs font-normal text-muted-foreground">{tx("Updating…")}</span>
        ) : null}
      </p>
      {preview.people_count === 0 ? (
        <p className="text-sm text-muted-foreground">{EMPTY_SCOPE_TEXT}</p>
      ) : (
        <>
          {background ? <p className="text-xs text-muted-foreground">{background}</p> : null}
          {summaryJob ? (
            <div className="border-t border-border pt-2">
              <JobProgress job={summaryJob} />
            </div>
          ) : null}
          {missing > 0 && !summariesRunning ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
              <p className="text-sm">{missingText(missing)}</p>
              {missingIds(preview) ? (
                <Button size="sm" variant="outline" onClick={askSummaries}>
                  <Sparkles className="h-4 w-4" /> {tx("Generate missing summaries first")}
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {tx('They export as "Not generated". Write them from each person\'s report.')}
                </p>
              )}
            </div>
          ) : null}
          {stale ? <p className="text-sm text-muted-foreground">{stale}</p> : null}
        </>
      )}
    </section>
  );
}

function SummariesConfirm({
  preview,
  busy,
  back,
  confirm,
}: {
  preview: ExportPreview;
  busy: boolean;
  back: () => void;
  confirm: (people: string[]) => void;
}) {
  const tx = useAdminText();
  const ids = missingIds(preview) ?? [];
  const count = missingCount(preview);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {tx("Generate AI summaries for")} {peopleText(Math.min(count, SUMMARY_LIMIT))}?
        </DialogTitle>
        <DialogDescription>{summariesConfirmText(count)}</DialogDescription>
      </DialogHeader>
      <p className="text-sm text-muted-foreground">
        {tx(
          "Nothing is exported yet. When the summaries are written, come back here and choose Export.",
        )}
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={back} disabled={busy}>
          {tx("Go back")}
        </Button>
        <Button loading={busy} disabled={ids.length === 0} onClick={() => confirm(ids)}>
          <Sparkles className="h-4 w-4" /> {tx("Generate")} {ids.length}{" "}
          {ids.length === 1 ? tx("summary") : tx("summaries")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** After Export: downloaded at once (sync), or progress then a download button. */
function JobStep({
  job,
  saving,
  onSave,
  close,
}: {
  job: ExportJob;
  saving: boolean;
  onSave: (job: ExportJob) => void;
  close: () => void;
}) {
  const tx = useAdminText();
  const ready = canDownload(job);
  const running = isRunning(job);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {ready
            ? tx("{0} is ready", formatLabel(job.format))
            : job.status === "failed"
              ? tx("The export failed")
              : running
                ? tx("Building {0}", formatLabel(job.format))
                : tx("The export has expired")}
        </DialogTitle>
        <DialogDescription>
          {peopleText(job.people_count)}
          {tx(". Your recent exports below the table list it too.")}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3">
        <JobProgress job={job} />
        {running ? (
          <p className="text-xs text-muted-foreground">
            {tx(
              "You can close this window. A notification arrives when the file is ready, and the download link expires after",
            )}{" "}
            {TTL_HOURS} {tx("hours.")}
          </p>
        ) : null}
        {ready ? (
          <p className="text-xs text-muted-foreground">
            {saving
              ? tx("Downloading…")
              : tx(
                  "If the download didn't start, use Download. The link expires after {0} hours.",
                  TTL_HOURS,
                )}
          </p>
        ) : null}
        {job.status === "failed" ? (
          <p role="alert" className="text-sm text-destructive">
            {tx("Nothing was exported. Close this window and try again, or narrow the filters.")}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          {tx("Close")}
        </Button>
        {ready ? (
          <Button loading={saving} onClick={() => onSave(job)}>
            <Download className="h-4 w-4" /> {tx("Download")}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}
