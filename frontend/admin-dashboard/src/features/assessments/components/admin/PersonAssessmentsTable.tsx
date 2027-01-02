import { useAdminText } from "@/i18n/admin-text";
import { Fragment, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, FileText } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import type { PersonAssessmentRow } from "../../model/admin-types";
import { KIND_TEXT } from "../../model/admin-labels";
import { PERSON_STATUS, scoreText, verdictText } from "../../model/person-assessments";
import { Badge } from "./AdminParts";
import { ForcedChip } from "./ForcedChip";
import { formatDayNumeric, scoreBar } from "../../model/list-search";
import "./person-assessments.css";

// One table for every "who took what" list: the employee profile tab, the
// candidate page (mode "person": one row per test) and the bank People tab
// (mode "test": one row per person). Same rows, same columns, same links.

export function PersonAssessmentsTable({
  rows,
  mode,
  actions,
  caption,
  forcedText,
}: {
  rows: PersonAssessmentRow[];
  mode: "person" | "test";
  /** Extra buttons inside a row's details (remove an exam, delete answers). */
  actions?: (row: PersonAssessmentRow) => ReactNode;
  caption: string;
  /** The "Force-submitted" chip's words on a translated page (English otherwise). */
  forcedText?: { label: string; hint: string };
}) {
  const tx = useAdminText();
  const [open, setOpen] = useState<string | null>(null);
  const columns = mode === "test" ? 9 : 8;
  return (
    <div className="pa-wrap">
      <Table>
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8">
              <span className="sr-only">{tx("Details")}</span>
            </TableHead>
            {mode === "test" ? (
              <>
                <TableHead>{tx("Person")}</TableHead>
                <TableHead>{tx("Team")}</TableHead>
              </>
            ) : (
              <TableHead>{tx("Test")}</TableHead>
            )}
            <TableHead>{tx("Status")}</TableHead>
            <TableHead>{tx("Taken")}</TableHead>
            <TableHead className="text-right">{tx("Score")}</TableHead>
            <TableHead>{tx("Result")}</TableHead>
            <TableHead className="text-right">{tx("Attempts")}</TableHead>
            <TableHead>
              <span className="sr-only">{tx("Answer sheet")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const expanded = open === row.key;
            const status = PERSON_STATUS[row.status];
            const verdict = verdictText(row.passed);
            const label = mode === "test" ? row.person.name : row.instrument.title;
            return (
              <Fragment key={row.key}>
                <TableRow className="pa-row" data-open={expanded}>
                  <TableCell>
                    <button
                      type="button"
                      className="pa-toggle"
                      aria-expanded={expanded}
                      aria-label={tx("{0} details for {1}", expanded ? "Hide" : "Show", label)}
                      onClick={() => setOpen(expanded ? null : row.key)}
                    >
                      {expanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>
                  </TableCell>
                  {mode === "test" ? (
                    <>
                      <TableCell>
                        <PersonLink row={row} />
                        <div className="pa-sub">
                          {row.person.kind === "candidate" ? tx("Candidate") : tx("Employee")}
                          {row.person.code ? ` ${row.person.code}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{row.team?.name || "—"}</TableCell>
                    </>
                  ) : (
                    <TableCell>
                      <div className="font-medium">{row.instrument.title}</div>
                      <div className="pa-sub">
                        {[
                          row.instrument.code,
                          row.instrument.kind ? KIND_TEXT[row.instrument.kind].toLowerCase() : null,
                          row.instrument.subject,
                          row.instrument.level ? `level ${row.instrument.level}` : null,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </div>
                    </TableCell>
                  )}
                  <TableCell>
                    <Badge status={status.tone} label={tx.label(status.label)} />
                    <ForcedChip row={row} {...forcedText} />
                  </TableCell>
                  <TableCell className="text-sm">
                    {row.taken_at ? formatDayNumeric(row.taken_at) : "—"}
                  </TableCell>
                  <TableCell className="pa-score text-right">
                    {row.score_total === null ? (
                      "—"
                    ) : (
                      <>
                        {scoreText(row.score_total)}
                        <small> / 10</small>
                        {row.track === "exam" ? (
                          <ScoreBarMark
                            score={row.score_total}
                            passMark={row.instrument.pass_mark}
                          />
                        ) : null}
                        {row.marked_by_ai ? (
                          <span className="asm-ai-tag asm-ai-tag-block">{tx("Marked by AI")}</span>
                        ) : null}
                      </>
                    )}
                  </TableCell>
                  <TableCell>
                    {verdict ? (
                      <span className="pa-verdict" data-tone={verdict.tone}>
                        {tx.label(verdict.label)}
                      </span>
                    ) : (
                      <span className="pa-sub">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums">
                    {row.attempt_count}
                  </TableCell>
                  <TableCell>
                    {row.can_view_answers && row.attempt_id ? (
                      <AnswersLink
                        attemptId={row.attempt_id}
                        label={tx("Answers of {0} for {1}", row.person.name, row.instrument.code)}
                      />
                    ) : null}
                  </TableCell>
                </TableRow>
                {expanded ? (
                  <TableRow className="pa-detail-row">
                    <TableCell colSpan={columns}>
                      <RowDetail row={row} actions={actions?.(row)} forcedText={forcedText} />
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/** Thin 0–10 track, filled to the score, ticked at the pass mark (the number is shown). */
function ScoreBarMark({ score, passMark }: { score: number; passMark: number | null }) {
  const bar = scoreBar(score, passMark);
  if (!bar) return null;
  return (
    <span className="pa-bar" data-tone={bar.tone} aria-hidden="true">
      <span className="pa-bar-fill" style={{ width: `${bar.fill}%` }} />
      {bar.tick !== null ? (
        <span className="pa-bar-tick" style={{ insetInlineStart: `${bar.tick}%` }} />
      ) : null}
    </span>
  );
}

function PersonLink({ row }: { row: PersonAssessmentRow }) {
  if (row.person.kind === "candidate") {
    return (
      <Link
        to="/assessments/candidates/$candidateId"
        params={{ candidateId: row.person.id }}
        className="font-medium hover:underline"
      >
        {row.person.name}
      </Link>
    );
  }
  return (
    <Link
      to="/employees/$employeeId"
      params={{ employeeId: row.person.id }}
      className="font-medium hover:underline"
    >
      {row.person.name}
    </Link>
  );
}

function AnswersLink({ attemptId, label }: { attemptId: string; label: string }) {
  const tx = useAdminText();
  return (
    <Link
      to="/assessments/results/answers/$attemptId"
      params={{ attemptId }}
      className="pa-answers"
      aria-label={label}
    >
      <FileText className="h-3.5 w-3.5" aria-hidden="true" /> {tx("Answers")}
    </Link>
  );
}

function RowDetail({
  row,
  actions,
  forcedText,
}: {
  row: PersonAssessmentRow;
  actions?: ReactNode;
  forcedText?: { label: string; hint: string };
}) {
  const tx = useAdminText();
  const who = `${row.person.name}, ${row.instrument.code}`;
  return (
    <div className="pa-detail">
      <div className="pa-detail-main">
        <dl className="pa-facts">
          <div>
            <dt>{tx("Requested or assigned")}</dt>
            <dd>{row.requested_at ? formatDayNumeric(row.requested_at) : "—"}</dd>
          </div>
          {row.instrument.pass_mark !== null && row.track === "exam" ? (
            <div>
              <dt>{tx("Pass mark")}</dt>
              <dd>{row.instrument.pass_mark}</dd>
            </div>
          ) : null}
          {row.team ? (
            <div>
              <dt>{row.person.kind === "candidate" ? tx("Team applied to") : tx("Team")}</dt>
              <dd>{row.team.name || "—"}</dd>
            </div>
          ) : null}
        </dl>
        {row.sections.length > 0 ? (
          <ul className="pa-sections" aria-label={tx("Section scores")}>
            {row.sections.map((section) => (
              <li key={section.name}>
                <span>{section.name}</span>
                <b>{scoreText(section.score)}</b>
              </li>
            ))}
          </ul>
        ) : null}
        {row.feedback ? <p className="pa-feedback">{row.feedback}</p> : null}
        {row.track === "open" ? (
          <p className="pa-sub">
            {tx("Answered on the employee's own device. Answers stay in the HCI screens.")}
          </p>
        ) : null}
        {actions ? <div className="pa-actions">{actions}</div> : null}
      </div>
      <div className="pa-attempts">
        <h4>{tx("Attempts")}</h4>
        {row.attempts.length === 0 ? (
          <p className="pa-sub">{tx("Not started yet.")}</p>
        ) : (
          <ol>
            {row.attempts.map((attempt) => {
              const state = PERSON_STATUS[attempt.state];
              const verdict = verdictText(attempt.passed);
              return (
                <li key={attempt.attempt_id} data-latest={attempt.attempt_id === row.attempt_id}>
                  <span className="pa-attempt-n">#{attempt.attempt_number}</span>
                  <span className="pa-attempt-body">
                    <span>
                      {tx.label(state.label)}
                      {attempt.submitted_at ? `, ${formatDayNumeric(attempt.submitted_at)}` : ""}
                      <ForcedChip row={attempt} {...forcedText} />
                    </span>
                    {attempt.score_total !== null ? (
                      <span className="pa-sub">
                        {scoreText(attempt.score_total)} / 10
                        {verdict ? `, ${tx.label(verdict.label).toLowerCase()}` : ""}
                      </span>
                    ) : null}
                  </span>
                  {attempt.can_view_answers ? (
                    <AnswersLink
                      attemptId={attempt.attempt_id}
                      label={tx("Answers of {0}, attempt {1}", who, attempt.attempt_number)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
