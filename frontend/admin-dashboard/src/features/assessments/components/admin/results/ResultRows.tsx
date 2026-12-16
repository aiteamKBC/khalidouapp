// Spec 019 part C: one Results row. The whole row opens the person panel; the
// name is the keyboard way in (a button). Links and buttons inside the row keep
// their own meaning. Outcome and state are an icon and a word, never colour only.
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  Clock,
  FileCheck,
  FileText,
  MoreHorizontal,
  PauseCircle,
  Send,
  UserRound,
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/admin/dropdown-menu";
import type { AdminResult, AttemptResult } from "../../../model/contracts";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { FitText } from "../table/FitText";
import type { ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import { formatScore } from "../../../model/admin-results";
import { formatDayNumeric } from "../../../model/list-search";
import { errorMessage } from "../../../queries/admin-common";
import { useDeleteAttempt, useReleaseHeldResult } from "../../../queries/admin-exams";
import { SelectCell } from "../table/DataTable";
import { ForcedChip } from "../ForcedChip";
import { rowClick } from "../table/row-click";

export type RowHandlers = {
  /** Opens the person panel from one row (its attempt id, for focus return). */
  open: (personId: string, attemptId: string) => void;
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
          const candidate = row.person_type === "candidate";
          const code = `${row.exam.code}${row.exam.level ? ` · L${row.exam.level}` : ""}`;
          return (
            <tr
              key={row.attempt_id}
              data-clickable=""
              data-state={ticked ? "selected" : undefined}
              data-current={current === person.id || undefined}
              onClick={rowClick(() => handlers.open(person.id, row.attempt_id))}
            >
              {selection ? (
                <SelectCell
                  t={tt}
                  name={person.name}
                  on={ticked}
                  onChange={(on) => selection.toggle([person.id], on)}
                />
              ) : null}
              <td className="asm-dt-flex">
                <FitText
                  text={person.name}
                  tooltip={candidate ? `${person.name} (${t.row.candidate})` : person.name}
                  trigger={
                    <button
                      type="button"
                      className="asm-dt-name"
                      data-person-trigger={person.id}
                      data-attempt-trigger={row.attempt_id}
                      aria-label={t.row.open(person.name)}
                      onClick={() => handlers.open(person.id, row.attempt_id)}
                    />
                  }
                  extra={
                    candidate ? <span className="asm-dt-tag">{t.row.candidate}</span> : undefined
                  }
                  compact={
                    candidate ? (
                      <span className="asm-dt-tag asm-dt-tag-icon" title={t.row.candidate}>
                        <UserRound className="h-3 w-3" aria-hidden="true" />
                      </span>
                    ) : undefined
                  }
                />
              </td>
              <td>
                <FitText text={row.team?.name ?? "—"} className="asm-dt-cap" />
              </td>
              <td className="asm-dt-flex">
                <FitText
                  text={row.exam.title}
                  tooltip={`${row.exam.title} (${code})`}
                  extra={
                    <bdi dir="ltr" className="asm-dt-code">
                      {code}
                    </bdi>
                  }
                />
              </td>
              <td data-align="end" className="asm-dt-num">
                <Score t={t} row={row} />
              </td>
              <td>
                <Outcome t={t} row={row} />
              </td>
              <td>
                {canManage && exam && row.state === "held_for_review" ? (
                  // Held results show Release as a visible button where the state
                  // word would be (the button says what is waiting); Delete stays in ⋯.
                  <button
                    type="button"
                    className="asm-dt-release"
                    disabled={release.isPending}
                    title={`${t.row.release}. ${t.row.heldHint}`}
                    aria-label={t.row.releaseOf(person.name, row.exam.code)}
                    onClick={() =>
                      release.mutate({
                        attemptId: row.attempt_id,
                        revision: (row as AttemptResult).revision ?? 1,
                      })
                    }
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    {release.isPending && release.variables?.attemptId === row.attempt_id ? (
                      <span>{t.row.releasing}</span>
                    ) : (
                      <>
                        <span className="asm-dt-release-long">{t.row.release}</span>
                        {/* Narrow tables (1280 px with the sidebar) show the short word. */}
                        <span className="asm-dt-release-short">{t.row.releaseShort}</span>
                      </>
                    )}
                  </button>
                ) : (
                  <StateWord t={t} row={row} />
                )}
                {exam ? (
                  <ForcedChip row={row} label={t.row.forced} hint={t.row.forcedHint} />
                ) : null}
              </td>
              <td className="asm-dt-num">
                <bdi dir="ltr">{formatDayNumeric(row.submitted_at)}</bdi>
              </td>
              <td>
                <div className="asm-dt-actions asm-dt-line">
                  {exam ? (
                    <TooltipProvider delayDuration={250}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link
                            to="/assessments/results/answers/$attemptId"
                            params={{ attemptId: row.attempt_id }}
                            className="asm-dt-link"
                            aria-label={t.row.answersOf(person.name, row.exam.code)}
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            {/* Hidden when the table is narrow: the icon and tooltip remain. */}
                            <span className="asm-dt-link-word">{t.row.answers}</span>
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent className="asm-fit-tip">{t.row.answers}</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  ) : null}
                  {canManage ? (
                    // HR only, as before: Delete lives in the row's "more" menu.
                    <DropdownMenu modal={false} dir={dir}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="asm-dt-more"
                          data-more-trigger={row.attempt_id}
                          aria-label={t.row.more(person.name, row.exam.code)}
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" lang={t.lang}>
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() => setDeleting(row)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          {t.row.deleteItem}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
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
        <DeleteAttemptDialog
          t={t}
          dir={dir}
          row={deleting}
          nextFocus={() => focusAfterRemoving(rows, deleting.attempt_id)}
          close={() => setDeleting(null)}
        />
      ) : null}
    </>
  );
}

/** The next row's name, else the previous one, else the results count. */
function focusAfterRemoving(rows: AdminResult[], attemptId: string): HTMLElement | null {
  const index = rows.findIndex((row) => row.attempt_id === attemptId);
  const neighbour = rows[index + 1] ?? rows[index - 1];
  const name = neighbour
    ? document.querySelector<HTMLElement>(
        `[data-attempt-trigger="${CSS.escape(neighbour.attempt_id)}"]`,
      )
    : null;
  return name ?? document.getElementById("asm-res-count");
}

function Score({ t, row }: { t: ResultsStrings; row: AdminResult }) {
  const scored =
    row.track !== "open" && (row.state === "released" || row.state === "held_for_review");
  if (!scored || row.score_total === null)
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t.row.noScore}</span>
      </>
    );
  return (
    <>
      {"marked_by_ai" in row && row.marked_by_ai ? (
        <span className="asm-dt-tag" title={t.row.markedByAi}>
          <span aria-hidden="true">{t.row.aiShort}</span>
          <span className="sr-only">{t.row.markedByAi}</span>
        </span>
      ) : null}{" "}
      <bdi dir="ltr">{formatScore(row.score_total)}</bdi>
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
  // One line: icon and word; the pass mark is in the tooltip and read after the word.
  return (
    <span
      className="asm-dt-outcome"
      data-tone={row.passed ? "pass" : "bad"}
      title={mark ?? undefined}
    >
      {row.passed ? <CheckCircle2 aria-hidden="true" /> : <XCircle aria-hidden="true" />}
      {row.passed ? t.outcomeWord.passed : t.outcomeWord.notYet}
      {mark ? <span className="sr-only">, {mark}</span> : null}
    </span>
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
  nextFocus,
  close,
}: {
  t: ResultsStrings;
  dir: "ltr" | "rtl";
  row: AdminResult;
  /** Where focus goes once the row is gone (the next row's name, …). */
  nextFocus: () => HTMLElement | null;
  close: () => void;
}) {
  const remove = useDeleteAttempt();
  const removed = useRef(false);
  const submit = () =>
    remove.mutate(row.attempt_id, {
      onSuccess: () => {
        removed.current = true;
        toast.success(t.remove.done);
        close();
      },
    });
  return (
    <Dialog open onOpenChange={(value) => (!value ? close() : undefined)}>
      <DialogContent
        dir={dir}
        lang={t.lang}
        onCloseAutoFocus={(event) => {
          // The deleted row (and its Delete button) leaves the table: focus
          // the next row's name instead of falling back to the page.
          // Kept: back to the row's "more" button (the menu that opened this).
          const target = removed.current
            ? nextFocus()
            : document.querySelector<HTMLElement>(
                `[data-more-trigger="${CSS.escape(row.attempt_id)}"]`,
              );
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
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
