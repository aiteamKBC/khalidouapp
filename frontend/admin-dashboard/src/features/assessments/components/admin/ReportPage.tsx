import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, FileCode2, FileDown, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { formatScore } from "../../model/admin-results";
import {
  attemptLocked,
  attemptStateText,
  downloadFailure,
  fallbackReportFileName,
  filenameFromContentDisposition,
  personKindText,
  reviewNoteLabel,
  shownSelection,
  SUMMARY_LABELS,
  summaryAction,
  summaryErrorText,
  summaryState,
  toggleAttempt,
  type AssessmentReport,
  type ReportFormat,
  type ReportLanguage,
  type ReportParams,
  type ReportSummary,
} from "../../model/report";
import { useAssessmentAccess } from "../../queries/access";
import { errorCode, errorMessage, errorStatus } from "../../queries/admin-common";
import {
  useAssessmentReport,
  useDownloadReport,
  useGenerateSummary,
} from "../../queries/admin-report";
import { AssessmentsPage, Empty, QueryState } from "./AdminParts";
import { AnswerSheetBody } from "./AnswerSheetBody";
import { downloadBlob, formatDay, formatWhen } from "./admin-ui";
import { TestImageScope } from "./test-image-scope";
import "./report.css";

// Spec 016: one person's assessment report for HR. Every number on this page
// comes from the server; the AI writes the summary text only. Downloads are
// built on the server (one print template for PDF and HTML).

export function ReportPage({ employeeId }: { employeeId: string }) {
  const tx = useAdminText();
  const access = useAssessmentAccess();
  const isHr = Boolean(access.data?.is_hr);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [language, setLanguage] = useState<ReportLanguage>("en");
  const params: ReportParams = { attemptIds: picked, language };
  const report = useAssessmentReport(employeeId, params, isHr);
  const router = useRouter();
  const back = () => {
    if (window.history.length > 1) router.history.back();
    else void router.navigate({ to: "/assessments/results" });
  };

  if (access.isSuccess && !isHr) {
    return (
      <AssessmentsPage title={tx("Assessment report")}>
        <div className="max-w-xl rounded-lg border bg-card p-5 text-sm">
          <h2 className="text-base font-semibold">{tx("The assessment report is for HR")}</h2>
          <p className="mt-1 text-muted-foreground">
            {tx("Results you can see are on the Results page and the employee's profile.")}
          </p>
        </div>
      </AssessmentsPage>
    );
  }

  return (
    <AssessmentsPage
      title={tx("Assessment report")}
      description={tx(
        "Scores and answers from saved results, with an optional summary written by AI.",
      )}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={back}>
            <ArrowLeft className="h-4 w-4" /> {tx("Back")}
          </Button>
          {report.data ? (
            <DownloadButtons employeeId={employeeId} params={params} report={report.data} />
          ) : null}
        </div>
      }
    >
      <QueryState query={report} subject={tx("the assessment report")}>
        {(data) => (
          <div className="asm-report" aria-busy={report.isFetching}>
            <ReportMasthead report={data} />
            <ReportControls
              report={data}
              language={language}
              onLanguage={setLanguage}
              onToggle={(attemptId) =>
                setPicked(toggleAttempt(data.attempts, shownSelection(data.attempts), attemptId))
              }
              updating={report.isFetching && report.isPlaceholderData}
            />
            <SummaryCard employeeId={employeeId} params={params} report={data} />
            <ScoreTiles report={data} />
            <ReviewNotes report={data} />
            <AnswerSheets report={data} />
            <footer className="asm-report-foot" dir={data.language === "ar" ? "rtl" : undefined}>
              <p>{data.footer.disclaimer}</p>
              <p>{data.footer.confidentiality}</p>
            </footer>
          </div>
        )}
      </QueryState>
    </AssessmentsPage>
  );
}

// ---- header and controls -----------------------------------------------------

function ReportMasthead({ report }: { report: AssessmentReport }) {
  const { person } = report;
  const details = [personKindText(person.kind), person.role, person.team].filter(Boolean);
  return (
    <header className="asm-report-who">
      <h2>{person.name}</h2>
      <p>{details.join(", ")}</p>
    </header>
  );
}

function ReportControls({
  report,
  language,
  onLanguage,
  onToggle,
  updating,
}: {
  report: AssessmentReport;
  language: ReportLanguage;
  onLanguage: (language: ReportLanguage) => void;
  onToggle: (attemptId: string) => void;
  updating: boolean;
}) {
  const tx = useAdminText();
  const current = shownSelection(report.attempts);
  return (
    <section className="asm-report-controls" aria-label={tx("Report options")}>
      <fieldset className="asm-report-picker">
        <legend>{tx("Tests in this report")}</legend>
        {report.attempts.length === 0 ? (
          <p className="asm-report-quiet">{tx("No submitted exams yet.")}</p>
        ) : (
          <ul>
            {report.attempts.map((attempt) => {
              const id = `report-attempt-${attempt.attempt_id}`;
              const locked = attemptLocked(attempt, current);
              return (
                <li key={attempt.attempt_id} data-released={attempt.released}>
                  <input
                    id={id}
                    type="checkbox"
                    checked={attempt.released && current.includes(attempt.attempt_id)}
                    disabled={locked}
                    onChange={() => onToggle(attempt.attempt_id)}
                    aria-describedby={`${id}-meta`}
                  />
                  <label htmlFor={id}>
                    <span className="asm-report-test">
                      <b>{attempt.instrument_code}</b> {attempt.title}
                    </span>
                    <span id={`${id}-meta`} className="asm-report-meta">
                      {[
                        attempt.level ? `Level ${attempt.level}` : null,
                        attempt.submitted_at
                          ? `submitted ${tx.time(formatDay(attempt.submitted_at))}`
                          : null,
                        attempt.released ? null : attemptStateText(attempt.state),
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      {attempt.released && locked ? tx(", at least one test stays in") : ""}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {updating ? (
          <p role="status" className="asm-report-quiet">
            {tx("Updating the report…")}
          </p>
        ) : null}
      </fieldset>
      <div className="asm-report-lang" role="group" aria-label={tx("Report language")}>
        <span className="asm-report-lang-label">{tx("Report language")}</span>
        <div className="asm-report-switch">
          <button type="button" aria-pressed={language === "en"} onClick={() => onLanguage("en")}>
            {tx("English")}
          </button>
          <button
            type="button"
            lang="ar"
            aria-pressed={language === "ar"}
            onClick={() => onLanguage("ar")}
          >
            العربية
          </button>
        </div>
        <p className="asm-report-quiet">
          {tx(
            "The summary, notes and file are in this language. Answer sheets stay in the language the test was taken in.",
          )}
        </p>
      </div>
    </section>
  );
}

// ---- AI summary ----------------------------------------------------------------

function SummaryCard({
  employeeId,
  params,
  report,
}: {
  employeeId: string;
  params: ReportParams;
  report: AssessmentReport;
}) {
  const tx = useAdminText();
  const generate = useGenerateSummary(employeeId);
  const action = summaryAction(report);
  const state = summaryState(report);
  const summary = report.summary;
  const write = () =>
    generate.mutate(
      { params, attemptIds: shownSelection(report.attempts) },
      { onSuccess: () => toast.success(tx("Summary written.")) },
    );
  const writeButton =
    action === "generate" || action === "regenerate" ? (
      <Button
        size="sm"
        variant={action === "generate" ? "default" : "outline"}
        onClick={write}
        loading={generate.isPending}
        disabled={generate.isPending}
      >
        {action === "generate" ? (
          <Sparkles className="h-4 w-4" />
        ) : (
          <RefreshCw className="h-4 w-4" />
        )}
        {action === "generate" ? tx("Generate summary") : tx("Regenerate")}
      </Button>
    ) : null;

  return (
    <section className="asm-report-summary" aria-labelledby="report-summary-title">
      <header className="asm-report-summary-head">
        <div>
          <h3 id="report-summary-title">{tx("Summary")}</h3>
          <span className="asm-ai-tag">
            <Sparkles aria-hidden="true" /> {tx("Written by AI")}
          </span>
        </div>
        {state !== "stale" ? writeButton : null}
      </header>

      {summary ? (
        <p className="asm-report-byline">
          {tx("Generated by")} {summary.generated_by || tx("HR")} {tx("on")}{" "}
          {tx.time(formatWhen(summary.generated_at))}
          {summary.model ? tx(", model {0}", summary.model) : ""}.
        </p>
      ) : null}

      {state === "stale" ? (
        <div className="asm-report-stale" role="status">
          <AlertTriangle aria-hidden="true" />
          <p>{tx("Results changed since this summary was written.")}</p>
          {writeButton}
        </div>
      ) : null}

      {generate.isPending ? (
        <p role="status" className="asm-report-quiet">
          {tx("Writing the summary. This can take up to a minute.")}
        </p>
      ) : null}
      {generate.isError ? (
        <p role="alert" className="asm-report-error">
          {summaryErrorText(
            errorCode(generate.error),
            errorMessage(generate.error, tx("The summary couldn't be written.")),
          )}
        </p>
      ) : null}
      {action === "unavailable" ? (
        <p className="asm-report-quiet">
          {tx(
            "AI summaries aren't set up on this server. Scores, notes and answer sheets below still work.",
          )}
        </p>
      ) : null}
      {action === "nothing_released" ? (
        <p className="asm-report-quiet">
          {tx(
            "A summary needs at least one released test. Released results appear here once marking is done.",
          )}
        </p>
      ) : null}

      {summary ? (
        <SummaryBody summary={summary} />
      ) : action === "generate" ? (
        <p className="asm-report-quiet">
          {tx("No summary yet. Generate one to get a short reading of the selected tests.")}
        </p>
      ) : null}

      {summary && summary.history.length > 0 ? (
        <details className="asm-report-history">
          <summary>
            {tx("Earlier summaries (")}
            {summary.history.length})
          </summary>
          <ul>
            {summary.history.map((entry) => (
              <li key={entry.id}>
                {tx.time(formatWhen(entry.generated_at))} {tx("by")}{" "}
                {entry.generated_by || tx("HR")},{" "}
                {entry.language === "ar" ? tx("Arabic") : tx("English")}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function SummaryBody({ summary }: { summary: ReportSummary }) {
  const rtl = summary.language === "ar";
  const labels = SUMMARY_LABELS[summary.language] ?? SUMMARY_LABELS.en;
  return (
    <div
      className={rtl ? "asm-report-reading asm-rtl" : "asm-report-reading"}
      dir={rtl ? "rtl" : "ltr"}
      lang={summary.language}
    >
      <section className="asm-report-part" data-part="overview">
        <h4>{labels.overview}</h4>
        <p>{summary.text.overview}</p>
      </section>
      <section className="asm-report-part">
        <h4>{labels.strengths}</h4>
        <BulletList items={summary.text.strengths} empty={labels.none} />
      </section>
      <section className="asm-report-part">
        <h4>{labels.needs_checking}</h4>
        <BulletList items={summary.text.needs_checking} empty={labels.none} />
      </section>
      <section className="asm-report-part" data-part="next">
        <h4>{labels.next_step}</h4>
        <p>{summary.text.next_step}</p>
      </section>
    </div>
  );
}

function BulletList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="asm-report-quiet">{empty}</p>;
  return (
    <ul>
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

// ---- scores, notes, sheets ----------------------------------------------------

function ScoreTiles({ report }: { report: AssessmentReport }) {
  const tx = useAdminText();
  if (report.tiles.length === 0) {
    return (
      <section className="asm-report-block" aria-labelledby="report-scores-title">
        <h3 id="report-scores-title">{tx("Scores")}</h3>
        <Empty title={tx("No released results to show")}>
          {tx("Scores appear once a test is marked and released.")}
        </Empty>
      </section>
    );
  }
  return (
    <section className="asm-report-block" aria-labelledby="report-scores-title">
      <h3 id="report-scores-title">{tx("Scores")}</h3>
      <ul className="asm-report-tiles">
        {report.tiles.map((tile) => (
          <li key={tile.attempt_id} className="asm-report-tile">
            <p className="asm-report-tile-test">
              <b>{tile.code}</b> {tile.title}
            </p>
            <p className="asm-report-tile-score">
              {formatScore(tile.score_total)}
              <small> / 10</small>
            </p>
            <p className="asm-report-tile-verdict">
              {tile.passed === null ? null : (
                <span className="asm-sheet-verdict" data-pass={tile.passed}>
                  {tile.passed ? tx("Passed") : tx("Not yet")}
                </span>
              )}
              <span className="asm-report-quiet">
                {tx("Pass mark")} {tile.pass_mark}
              </span>
            </p>
            {tile.sections.length > 0 ? (
              <ul className="asm-sheet-sections" aria-label={tx("Section scores, {0}", tile.code)}>
                {tile.sections.map((section) => (
                  <li key={section.name}>
                    <span>{section.name}</span>
                    <b>{formatScore(section.score)}</b>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReviewNotes({ report }: { report: AssessmentReport }) {
  const tx = useAdminText();
  const rtl = report.language === "ar";
  return (
    <section className="asm-report-block" aria-labelledby="report-notes-title">
      <h3 id="report-notes-title">{tx("Marking review notes")}</h3>
      {report.review_notes.length === 0 ? (
        <p className="asm-report-quiet">
          {tx("Nothing to check: every question has a key and a mark.")}
        </p>
      ) : (
        <ul className="asm-report-notes">
          {report.review_notes.map((note, index) => (
            <li key={`${note.attempt_id}-${note.kind}-${note.item_number ?? "all"}-${index}`}>
              <span className="asm-report-note-kind" data-kind={note.kind}>
                {reviewNoteLabel(note.kind)}
              </span>
              <span className="asm-report-note-where">
                {note.code}
                {note.item_number !== null ? tx(", question {0}", note.item_number) : ""}
              </span>
              <span
                className={rtl ? "asm-report-note-text asm-rtl" : "asm-report-note-text"}
                dir={rtl ? "rtl" : undefined}
                lang={report.language}
              >
                {note.text}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AnswerSheets({ report }: { report: AssessmentReport }) {
  const tx = useAdminText();
  if (report.sheets.length === 0) return null;
  return (
    <section className="asm-report-block" aria-labelledby="report-sheets-title">
      <h3 id="report-sheets-title">{tx("Answer sheets")}</h3>
      {report.sheets.map((sheet) => (
        <TestImageScope.Provider key={sheet.attempt_id} value={sheet.exam.instrument_id}>
          <AnswerSheetBody sheet={sheet} />
        </TestImageScope.Provider>
      ))}
    </section>
  );
}

// ---- downloads -----------------------------------------------------------------

function DownloadButtons({
  employeeId,
  params,
  report,
}: {
  employeeId: string;
  params: ReportParams;
  report: AssessmentReport;
}) {
  const tx = useAdminText();
  const download = useDownloadReport(employeeId);
  const [confirming, setConfirming] = useState<ReportFormat | null>(null);
  const pendingFormat = download.isPending ? download.variables?.format : null;

  const run = (format: ReportFormat, confirmStale: boolean) =>
    download.mutate(
      { ...params, format, confirmStale },
      {
        onSuccess: ({ blob, contentDisposition }) => {
          const name =
            filenameFromContentDisposition(contentDisposition) ??
            fallbackReportFileName(report.person.name, format, new Date());
          downloadBlob(blob, name);
        },
        onError: (error) => {
          const failure = downloadFailure(errorStatus(error), errorCode(error));
          if (failure === "confirm_stale") setConfirming(format);
          else if (failure === "pdf_unavailable")
            toast.error(tx("PDF isn't available on this server yet; download HTML instead."));
          else toast.error(errorMessage(error, tx("The report couldn't be downloaded.")));
        },
      },
    );

  return (
    <>
      <Button
        variant="outline"
        onClick={() => run("html", false)}
        loading={pendingFormat === "html"}
        disabled={download.isPending}
      >
        <FileCode2 className="h-4 w-4" /> {tx("Download HTML")}
      </Button>
      <Button
        onClick={() => run("pdf", false)}
        loading={pendingFormat === "pdf"}
        disabled={download.isPending}
      >
        <FileDown className="h-4 w-4" /> {tx("Download PDF")}
      </Button>
      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => (!open ? setConfirming(null) : null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tx("Download with an old summary?")}</DialogTitle>
            <DialogDescription>
              {tx("The summary is older than the results. Download it anyway?")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)}>
              {tx("Cancel")}
            </Button>
            <Button
              onClick={() => {
                const format = confirming;
                setConfirming(null);
                if (format) run(format, true);
              }}
            >
              {tx("Download anyway")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
