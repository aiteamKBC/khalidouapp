// Spec 019 part C: the person side panel of Results (URL ``person=``). It
// opens from the inline-end side (right in English, left in Arabic), traps
// focus, closes on Esc and gives focus back to the row's name. Existing reads
// only: the unified person table (014) and the stored AI summary (never writes
// one). The summary and the full report are HR only.
import { Link } from "@tanstack/react-router";
import { FileText, IdCard, UserRound } from "lucide-react";
import { Button } from "@/components/admin/button";
import { useAuth } from "@/lib/auth";
import { hasHrAuthority } from "@/lib/permissions";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/admin/sheet";
import type { ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import { formatDayNumeric } from "../../../model/list-search";
import type { ReportSummary } from "../../../model/report";
import {
  examDeviceChoiceSearch,
  needsExamDeviceChoice,
  type AssignedDevice,
  type ExamDeviceInfo,
} from "../../../model/own-device";
import { errorStatus } from "../../../queries/admin-common";
import { useEmployeeAssessments } from "../../../queries/admin-exams";
import { usePersonSummary } from "../../../queries/admin-report";
import { PersonAssessmentsTable } from "../PersonAssessmentsTable";
import { TableError } from "../table/DataTable";
import "../table/table.css";
import "../own-device.css";

export function PersonPanel({
  t,
  tt,
  personId,
  openedFrom,
  known,
  isHr,
  profileLabel,
  employeeProfileLabel,
  close,
}: {
  t: ResultsStrings;
  tt: TableStrings;
  personId: string;
  /** The attempt whose row opened the panel; focus goes back to that row's name. */
  openedFrom?: string | null;
  /** Name, type and team from the row, when the person is on this page. */
  known?: { name: string; type?: "employee" | "candidate"; team?: string | null };
  isHr: boolean;
  /** Spec 020 (Employees list): shows "Open profile" (the profile's Assessments tab). */
  profileLabel?: string;
  /** Spec 022 (Employees list): the employee's Profile page. */
  employeeProfileLabel?: string;
  close: () => void;
}) {
  const rtl = t.lang === "ar";
  const detail = useEmployeeAssessments(personId, true);
  const name = known?.name ?? detail.data?.employee.name ?? "";
  const type = known?.type ?? detail.data?.assessments[0]?.person.kind;
  const sub = [
    type === "candidate" ? t.panel.candidate : type === "employee" ? t.panel.employee : null,
    known?.team ?? null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Sheet open onOpenChange={(open) => (!open ? close() : undefined)}>
      <SheetContent
        side={rtl ? "left" : "right"}
        dir={rtl ? "rtl" : "ltr"}
        lang={t.lang}
        className="asm-panel"
        onCloseAutoFocus={(event) => {
          // Back to the exact name that opened the panel (it may have
          // re-rendered); the person's first row when opened from a link.
          const trigger =
            (openedFrom
              ? document.querySelector<HTMLElement>(
                  `[data-attempt-trigger="${CSS.escape(openedFrom)}"]`,
                )
              : null) ??
            document.querySelector<HTMLElement>(`[data-person-trigger="${CSS.escape(personId)}"]`);
          if (trigger) {
            event.preventDefault();
            trigger.focus();
          }
        }}
      >
        <div className="asm-panel-head">
          <SheetTitle>{name || t.panel.loading}</SheetTitle>
          <SheetDescription>{sub || t.panel.description}</SheetDescription>
          {detail.data && type !== "candidate" ? (
            <DeviceLine
              t={t}
              personId={personId}
              device={(detail.data as { assigned_device?: AssignedDevice }).assigned_device}
              examDevice={(detail.data as { exam_device?: ExamDeviceInfo }).exam_device}
            />
          ) : null}
        </div>

        {isHr || profileLabel ? (
          <div className="asm-panel-links">
            {profileLabel ? (
              <Button size="sm" variant="outline" asChild>
                <Link
                  to="/employees/$employeeId"
                  params={{ employeeId: personId }}
                  search={{ tab: "assessments" }}
                >
                  <UserRound className="h-4 w-4" aria-hidden="true" /> {profileLabel}
                </Link>
              </Button>
            ) : null}
            {employeeProfileLabel ? (
              <Button size="sm" variant="outline" asChild>
                <Link to="/people/profile/$employeeId" params={{ employeeId: personId }}>
                  <IdCard className="h-4 w-4" aria-hidden="true" /> {employeeProfileLabel}
                </Link>
              </Button>
            ) : null}
            {isHr ? (
              <Button size="sm" variant="outline" asChild>
                <Link to="/assessments/people/$employeeId/report" params={{ employeeId: personId }}>
                  <FileText className="h-4 w-4" aria-hidden="true" /> {t.panel.fullReport}
                </Link>
              </Button>
            ) : null}
          </div>
        ) : null}

        {isHr ? <SummarySection t={t} personId={personId} /> : null}

        <section className="asm-panel-section" aria-labelledby="asm-panel-scores">
          <h3 id="asm-panel-scores">{t.panel.scores}</h3>
          {detail.isPending ? (
            <p role="status" className="asm-panel-meta">
              {t.panel.loading}
            </p>
          ) : detail.isError && !detail.data ? (
            <TableError
              t={tt}
              subject={t.panel.subject}
              error={detail.error}
              retry={() => void detail.refetch()}
            />
          ) : detail.data.assessments.length === 0 ? (
            <p className="asm-panel-meta">{t.panel.noTests}</p>
          ) : (
            // The 014 person table (its column names are English for now).
            <div dir="ltr" lang="en">
              <PersonAssessmentsTable
                rows={detail.data.assessments}
                mode="person"
                caption={t.panel.tableCaption(name)}
                forcedText={{ label: t.row.forced, hint: t.row.forcedHint }}
              />
            </div>
          )}
        </section>
      </SheetContent>
    </Sheet>
  );
}

function SummarySection({ t, personId }: { t: ResultsStrings; personId: string }) {
  const summary = usePersonSummary(personId, true);
  // A server without the summary route (404) means there is nothing stored to show.
  const missing = summary.isError && errorStatus(summary.error) === 404;
  return (
    <section className="asm-panel-section" aria-labelledby="asm-panel-summary">
      <h3 id="asm-panel-summary">{t.panel.summary}</h3>
      {summary.isPending ? (
        <p role="status" className="asm-panel-meta">
          {t.panel.loading}
        </p>
      ) : summary.isError && !missing ? (
        <p role="alert" className="asm-panel-meta">
          {t.panel.summaryFailed}{" "}
          <button type="button" className="asm-dt-link" onClick={() => void summary.refetch()}>
            {t.panel.retry}
          </button>
        </p>
      ) : !summary.data ? (
        <p className="asm-panel-meta">{t.panel.noSummary}</p>
      ) : (
        <SummaryBody t={t} summary={summary.data} />
      )}
    </section>
  );
}

function SummaryBody({ t, summary }: { t: ResultsStrings; summary: ReportSummary }) {
  const list = (items: string[]) =>
    items.length === 0 ? (
      <p>{t.panel.nothingNoted}</p>
    ) : (
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  // The summary is written in its own language, whatever the page's.
  const ar = summary.language === "ar";
  return (
    <div className="asm-panel-summary">
      <p className="asm-panel-meta">
        {t.panel.summaryWritten(formatDayNumeric(summary.generated_at))}
      </p>
      {summary.stale ? <p className="asm-panel-stale">{t.panel.summaryStale}</p> : null}
      <div dir={ar ? "rtl" : "ltr"} lang={summary.language} className="grid gap-2">
        <h4>{t.panel.overview}</h4>
        <p>{summary.text.overview}</p>
        <h4>{t.panel.strengths}</h4>
        {list(summary.text.strengths)}
        <h4>{t.panel.needsChecking}</h4>
        {list(summary.text.needs_checking)}
        <h4>{t.panel.nextStep}</h4>
        <p>{summary.text.next_step || t.panel.nothingNoted}</p>
      </div>
    </div>
  );
}

/**
 * Spec 022: the computer this person's own-device exams open on, or "several
 * devices, none chosen" (with a way to the Devices page for HR).
 */
function DeviceLine({
  t,
  personId,
  device,
  examDevice,
}: {
  t: ResultsStrings;
  personId: string;
  device: AssignedDevice | undefined;
  examDevice: ExamDeviceInfo | undefined;
}) {
  // HR or a general admin marks the exam device on the Devices page.
  const canChoose = hasHrAuthority(useAuth().user);
  if (needsExamDeviceChoice(examDevice)) {
    const text = t.panel.unchosen(examDevice?.active_devices ?? 0);
    return (
      <p className="asm-panel-meta asm-device-line">
        <span className="asm-exam-unchosen asm-exam-unchosen-inline">{text}</span>
        {canChoose ? (
          <>
            {" · "}
            <Link to="/devices" search={examDeviceChoiceSearch(personId)} className="asm-dt-link">
              {t.panel.chooseDevice}
            </Link>
          </>
        ) : null}
      </p>
    );
  }
  const text = device ? t.panel.assignedDevice(device.name) : t.panel.noDevice;
  return (
    <p className="asm-panel-meta asm-device-line" title={text}>
      {text}
    </p>
  );
}
