// Spec 021 part 3: problem report rows. A row opens to the person's message,
// the attached details (question, language, browser, screen, online, the
// errors the page saw) and HR's status and note. Saving sets "handled by".
import { Fragment, useId, useState } from "react";
import { ChevronDown, History } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { StatusBadge } from "@/components/admin/status-badge";
import { Textarea } from "@/components/ui/textarea";
import type { LogsStrings } from "../../../i18n/admin-logs-en";
import { formatDayTime } from "../../../model/list-search";
import {
  REPORT_STATUSES,
  clientErrorsOf,
  contextLines,
  isReportStatus,
  type LogPerson,
  type ProblemReport,
  type ReportStatus,
} from "../../../model/logs";
import { errorMessage } from "../../../queries/admin-common";
import { useUpdateProblemReport } from "../../../queries/admin-logs";
import { Field } from "../AdminParts";
import { SelectFilter } from "../table/FilterBar";
import { FitText } from "../table/FitText";
import { Dash, DetailList } from "./LogParts";
import { personText, testText } from "./log-text";

const NOTE_MAX = 1000;
const BADGE: Record<ReportStatus, "pending" | "in_progress" | "complete"> = {
  open: "pending",
  looking: "in_progress",
  resolved: "complete",
};

export function ReportRows({
  t,
  rows,
  columns,
  onPerson,
  onTimeline,
}: {
  t: LogsStrings;
  rows: ProblemReport[];
  columns: number;
  onPerson: (person: LogPerson) => void;
  onTimeline: (attemptId: string, name: string | null) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <tbody>
      {rows.map((row) => {
        const problem = t.problems[row.problem_type] ?? row.problem_type;
        const expanded = open.has(row.id);
        const detailId = `asm-log-report-${row.id}`;
        const name = personText(t, row.person);
        return (
          <Fragment key={row.id}>
            <tr data-open={expanded || undefined}>
              <td className="asm-log-toggle">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={detailId}
                  aria-label={expanded ? t.row.hideDetail(problem) : t.row.showDetail(problem)}
                  onClick={() => toggle(row.id)}
                >
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </button>
              </td>
              <td className="asm-dt-num">
                <bdi dir="ltr">{formatDayTime(row.created_at)}</bdi>
              </td>
              <td>{problem}</td>
              <td>{t.where[row.where] ?? row.where}</td>
              <td className="asm-dt-flex">
                {row.person && name ? (
                  <FitText
                    text={name}
                    trigger={
                      <button
                        type="button"
                        className="asm-dt-name"
                        aria-label={t.row.filterPerson(row.person.name)}
                        onClick={() => onPerson(row.person!)}
                      />
                    }
                  />
                ) : (
                  <Dash said={t.row.noPerson} />
                )}
              </td>
              <td>
                {row.test ? (
                  <FitText text={testText(row.test) ?? ""} />
                ) : (
                  <Dash said={t.row.noTest} />
                )}
              </td>
              <td>
                <StatusBadge
                  status={BADGE[row.status]}
                  label={t.statuses[row.status]}
                  className="normal-case"
                />
              </td>
              <td>
                {row.handled_by ? (
                  <FitText text={row.handled_by.name} />
                ) : (
                  <Dash said={t.report.notHandled} />
                )}
              </td>
            </tr>
            {expanded ? (
              <tr className="asm-log-detail-row" id={detailId}>
                <td colSpan={columns}>
                  <div className="asm-log-report">
                    <div className="asm-log-report-text">
                      <p className="asm-log-detail-title">{t.columns.message}</p>
                      <p className="asm-log-message" dir="auto">
                        {row.message || <span className="asm-log-quiet">{t.row.noMessage}</span>}
                      </p>
                      <DetailList
                        t={t}
                        details={Object.fromEntries(
                          contextLines(row.context).map((line) => [line.key, line.value]),
                        )}
                        title={t.row.context}
                      />
                      <ClientErrors t={t} errors={clientErrorsOf(row.context)} />
                      {row.attempt_id ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onTimeline(row.attempt_id!, row.person?.name ?? null)}
                        >
                          <History className="h-4 w-4" aria-hidden="true" /> {t.row.viewLog}
                        </Button>
                      ) : null}
                    </div>
                    <ReportForm t={t} row={row} name={row.person?.name ?? ""} />
                  </div>
                </td>
              </tr>
            ) : (
              <tr hidden id={detailId} />
            )}
          </Fragment>
        );
      })}
    </tbody>
  );
}

function ClientErrors({ t, errors }: { t: LogsStrings; errors: Record<string, unknown>[] }) {
  if (errors.length === 0) return null;
  return (
    <details className="asm-log-errors">
      <summary>{t.row.clientErrors(errors.length)}</summary>
      <ol>
        {errors.map((entry, index) => (
          <li key={index}>
            <bdi dir="ltr">
              {[entry.at, entry.kind, entry.status, entry.source, entry.message]
                .filter((part) => part !== undefined && part !== null && part !== "")
                .join(" | ")}
            </bdi>
          </li>
        ))}
      </ol>
    </details>
  );
}

function ReportForm({ t, row, name }: { t: LogsStrings; row: ProblemReport; name: string }) {
  const update = useUpdateProblemReport();
  const [status, setStatus] = useState<ReportStatus>(row.status);
  const [note, setNote] = useState(row.note);
  const noteId = useId();
  const countId = useId();
  const changed = status !== row.status || note.trim() !== row.note;
  const save = () =>
    update.mutate(
      { id: row.id, status, note: note.trim() },
      {
        onSuccess: () => toast.success(t.report.saved),
        onError: (error) => toast.error(errorMessage(error, t.report.failed)),
      },
    );
  return (
    <form
      className="asm-log-form"
      aria-label={t.report.edit(name)}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <SelectFilter
        id={`asm-log-status-${row.id}`}
        label={t.report.status}
        value={status}
        options={REPORT_STATUSES.map((value) => ({ value, label: t.statuses[value] }))}
        onChange={(value) => {
          if (isReportStatus(value)) setStatus(value);
        }}
        className="w-48"
      />
      <Field
        label={t.report.note}
        htmlFor={noteId}
        hint={<span id={countId}>{t.report.noteCount(note.length, NOTE_MAX)}</span>}
      >
        <Textarea
          id={noteId}
          value={note}
          maxLength={NOTE_MAX}
          rows={3}
          placeholder={t.report.notePlaceholder}
          aria-describedby={countId}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      <p className="asm-log-quiet">
        {row.handled_by && row.handled_at
          ? t.report.handled(row.handled_by.name, formatDayTime(row.handled_at))
          : t.report.notHandled}
      </p>
      <div>
        <Button type="submit" size="sm" disabled={!changed || update.isPending}>
          {update.isPending ? t.report.saving : t.report.save}
        </Button>
      </div>
    </form>
  );
}
