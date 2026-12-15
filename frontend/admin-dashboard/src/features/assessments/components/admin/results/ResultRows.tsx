// Spec 019 part C: one Results row. The whole row opens the person panel; the
// name is the keyboard way in (a button). Links and buttons inside the row keep
// their own meaning. Outcome and state are an icon and a word, never colour only.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  Clock,
  FileCheck,
  FileText,
  PauseCircle,
  Trash2,
  XCircle,
} from "lucide-react";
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
import type { AdminResult, AttemptResult } from "../../../model/contracts";
import type { ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import { formatScore } from "../../../model/admin-results";
import { formatDayNumeric } from "../../../model/list-search";
import { errorMessage } from "../../../queries/admin-common";
import { useDeleteAttempt, useReleaseHeldResult } from "../../../queries/admin-exams";
import { SelectCell } from "../table/DataTable";
import { rowClick } from "../table/row-click";

export type RowHandlers = {
  open: (personId: string) => void;
  /** HR only. */
  canManage: boolean;
  selection?: { ticked: Set<string>; toggle: (ids: string[], on: boolean) => void };
};

export function ResultRows({
  t,
  tt,
  rows,
  current,
  handlers,
  dir,
}: {
  t: ResultsStrings;
  tt: TableStrings;
  rows: AdminResult[];
  /** The person whose panel is open (marked on their rows). */
  current?: string;
  handlers: RowHandlers;
  dir: "ltr" | "rtl";
}) {
  const [deleting, setDeleting] = useState<AdminResult | null>(null);
  const release = useReleaseHeldResult();
  const { selection, canManage } = handlers;
  return (
    <>
      <tbody>
        {rows.map((row) => {
          const person = row.employee;
          const exam = row.track !== "open";
          const ticked = selection?.ticked.has(person.id) ?? false;
          return (
            <tr
              key={row.attempt_id}
              data-clickable=""
              data-state={ticked ? "selected" : undefined}
              data-current={current === person.id || undefined}
              onClick={rowClick(() => handlers.open(person.id))}
            >
              {selection ? (
                <SelectCell
                  t={tt}
                  name={person.name}
                  on={ticked}
                  onChange={(on) => selection.toggle([person.id], on)}
                />
              ) : null}
              <td>
                <button
                  type="button"
                  className="asm-dt-name"
                  data-person-trigger={person.id}
                  aria-label={t.row.open(person.name)}
                  onClick={() => handlers.open(person.id)}
                >
                  {person.name}
                </button>
                {row.person_type === "candidate" ? (
                  <span className="asm-dt-tag">{t.row.candidate}</span>
                ) : null}
              </td>
              <td>{row.team?.name ?? "—"}</td>
              <td>
                <span>{row.exam.title}</span>
                <span className="asm-dt-sub">
                  <bdi dir="ltr">{row.exam.code}</bdi>
                  {row.exam.level ? ` · L${row.exam.level}` : ""}
                </span>
              </td>
              <td data-align="end" className="asm-dt-num">
                <Score t={t} row={row} />
              </td>
              <td>
                <Outcome t={t} row={row} />
              </td>
              <td>
                <StateWord t={t} row={row} />
              </td>
              <td className="asm-dt-num">
                <bdi dir="ltr">{formatDayNumeric(row.submitted_at)}</bdi>
              </td>
              <td>
                <div className="asm-dt-actions">
                  {exam ? (
                    <Link
                      to="/assessments/results/answers/$attemptId"
                      params={{ attemptId: row.attempt_id }}
                      className="asm-dt-link"
                      aria-label={t.row.answersOf(person.name, row.exam.code)}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" /> {t.row.answers}
                    </Link>
                  ) : null}
                  {canManage && exam && row.state === "held_for_review" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        release.isPending && release.variables?.attemptId === row.attempt_id
                      }
                      onClick={() =>
                        release.mutate({
                          attemptId: row.attempt_id,
                          revision: (row as AttemptResult).revision ?? 1,
                        })
                      }
                    >
                      {release.isPending && release.variables?.attemptId === row.attempt_id
                        ? t.row.releasing
                        : t.row.release}
                    </Button>
                  ) : null}
                  {canManage ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeleting(row)}
                      aria-label={t.row.remove(person.name, row.exam.code)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
      {release.isError ? (
        <tbody>
          <tr className="asm-dt-message-row">
            <td colSpan={selection ? 9 : 8} role="alert" className="text-sm text-destructive">
              {t.row.releaseFailed}
            </td>
          </tr>
        </tbody>
      ) : null}
      {deleting ? (
        <DeleteAttemptDialog t={t} dir={dir} row={deleting} close={() => setDeleting(null)} />
      ) : null}
    </>
  );
}

function Score({ t, row }: { t: ResultsStrings; row: AdminResult }) {
  const scored =
    row.track !== "open" && (row.state === "released" || row.state === "held_for_review");
  if (!scored || row.score_total === null)
    return (
      <span aria-label={t.row.noScore} title={t.row.noScore}>
        —
      </span>
    );
  return (
    <>
      <bdi dir="ltr">{formatScore(row.score_total)}</bdi>
      {"marked_by_ai" in row && row.marked_by_ai ? (
        <span className="asm-dt-sub">{t.row.markedByAi}</span>
      ) : null}
    </>
  );
}

function Outcome({ t, row }: { t: ResultsStrings; row: AdminResult }) {
  if (row.track === "open" || row.state === "awaiting_marking" || row.passed === null)
    return (
      <span className="asm-dt-outcome" data-tone="none">
        {t.outcomeWord.none}
      </span>
    );
  const mark = row.pass_mark === null ? null : t.row.passMark(formatScore(row.pass_mark));
  return (
    <>
      <span className="asm-dt-outcome" data-tone={row.passed ? "pass" : "bad"}>
        {row.passed ? <CheckCircle2 aria-hidden="true" /> : <XCircle aria-hidden="true" />}
        {row.passed ? t.outcomeWord.passed : t.outcomeWord.notYet}
      </span>
      {mark ? <span className="asm-dt-sub">{mark}</span> : null}
    </>
  );
}

function StateWord({ t, row }: { t: ResultsStrings; row: AdminResult }) {
  const state = row.state;
  const Icon =
    state === "released"
      ? CheckCircle2
      : state === "awaiting_marking"
        ? Clock
        : state === "held_for_review"
          ? PauseCircle
          : FileCheck;
  const tone = state === "awaiting_marking" || state === "held_for_review" ? "wait" : "plain";
  return (
    <span className="asm-dt-outcome" data-tone={tone}>
      <Icon aria-hidden="true" />
      {t.stateWord[state]}
    </span>
  );
}

function DeleteAttemptDialog({
  t,
  dir,
  row,
  close,
}: {
  t: ResultsStrings;
  dir: "ltr" | "rtl";
  row: AdminResult;
  close: () => void;
}) {
  const remove = useDeleteAttempt();
  const submit = () =>
    remove.mutate(row.attempt_id, {
      onSuccess: () => {
        toast.success(t.remove.done);
        close();
      },
    });
  return (
    <Dialog open onOpenChange={(value) => (!value ? close() : undefined)}>
      <DialogContent dir={dir} lang={t.lang}>
        <DialogHeader>
          <DialogTitle>{t.remove.title(row.employee.name)}</DialogTitle>
          <DialogDescription>
            {t.remove.body(row.exam.title, row.exam.code, formatDayNumeric(row.submitted_at))}
          </DialogDescription>
        </DialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(remove.error, t.remove.failed)}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close} autoFocus>
            {t.remove.keep}
          </Button>
          <Button variant="destructive" loading={remove.isPending} onClick={submit}>
            {t.remove.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
