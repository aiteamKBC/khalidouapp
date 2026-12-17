// People > "Waiting from employees" (spec 022): profile corrections and job
// description requests, waiting ones first and oldest first. HR / general admin.
import { Link } from "@tanstack/react-router";
import { useId, useMemo, useState, type FormEvent } from "react";
import { PageHeader } from "@/components/admin/PageHeader";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth";
import { hasHrAuthority } from "@/lib/permissions";
import { formatDay, type ProfileStrings } from "../i18n";
import {
  daysWaiting,
  filterQueue,
  sortQueue,
  type QueueFilter,
  type QueueItem,
  type QueueKind,
} from "../model/profile";
import { useCompanyTimeZone, useMarkCorrectionDone, usePeopleQueue } from "../queries/profile";
import { LanguageSwitch, useProfileLanguage } from "./ProfileLanguage";
import "./profile.css";

export type QueueSearch = { status?: QueueFilter; kind?: QueueKind };

const FILTERS: QueueFilter[] = ["open", "done", "all"];
const KINDS: QueueKind[] = ["profile_correction", "jd_changes", "jd_edit"];

export function PeopleQueue({
  search,
  onSearch,
}: {
  search: QueueSearch;
  onSearch: (next: QueueSearch) => void;
}) {
  const { user } = useAuth();
  const isHr = hasHrAuthority(user);
  const { language, setLanguage, t } = useProfileLanguage();
  const queue = usePeopleQueue(user?.id, isHr);
  const done = useMarkCorrectionDone(user?.id);
  const timeZone = useCompanyTimeZone(isHr);
  const [marking, setMarking] = useState<QueueItem | null>(null);
  const [notice, setNotice] = useState("");
  const id = useId();
  const status = search.status ?? "open";
  const kind = search.kind ?? "any";
  const rows = useMemo(
    () => filterQueue(sortQueue(queue.data ?? []), status, kind),
    [queue.data, status, kind],
  );
  const now = Date.now();

  if (!isHr)
    return (
      <div className="pf" dir={t.dir} lang={t.lang}>
        <p role="alert" className="pf-section">
          {t.admin.notAllowed}
        </p>
      </div>
    );

  return (
    <div className="pf space-y-4" dir={t.dir} lang={t.lang}>
      <PageHeader
        title={t.queue.title}
        description={t.queue.description}
        actions={<LanguageSwitch t={t} language={language} onChange={setLanguage} />}
      />
      <div className="flex flex-wrap items-end gap-4">
        <div role="group" aria-labelledby={`${id}-show`}>
          <span id={`${id}-show`} className="pf-meta block">
            {t.queue.show}
          </span>
          <div className="pf-lang mt-1">
            {FILTERS.map((filter) => (
              <button
                key={filter}
                type="button"
                aria-pressed={status === filter}
                onClick={() =>
                  onSearch({ ...search, status: filter === "open" ? undefined : filter })
                }
              >
                {t.queue.filters[filter]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-kind`} className="pf-meta block">
            {t.queue.kind}
          </label>
          <select
            id={`${id}-kind`}
            className="pf-input mt-1"
            value={kind}
            onChange={(event) =>
              onSearch({
                ...search,
                kind: event.target.value === "any" ? undefined : (event.target.value as QueueKind),
              })
            }
          >
            <option value="any">{t.queue.anyKind}</option>
            {KINDS.map((value) => (
              <option key={value} value={value}>
                {t.queue.kinds[value]}
              </option>
            ))}
          </select>
        </div>
        {queue.data ? (
          <p className="pf-meta m-0" aria-live="polite">
            {t.queue.count(rows.length)}
          </p>
        ) : null}
      </div>
      <p className="sr-only" role="status">
        {notice}
      </p>

      {queue.isPending ? (
        <p role="status" className="pf-section pf-empty">
          {t.loading}
        </p>
      ) : queue.isError ? (
        <div role="alert" className="pf-section">
          <p className="m-0">{t.loadFailed}</p>
          <button type="button" className="pf-btn mt-2" onClick={() => void queue.refetch()}>
            {t.retry}
          </button>
        </div>
      ) : rows.length === 0 ? (
        <p className="pf-section pf-empty">
          {(queue.data ?? []).length === 0 || (status === "open" && kind === "any")
            ? t.queue.empty
            : t.queue.emptyFiltered}
        </p>
      ) : (
        <Table>
          <TableCaption className="sr-only">{t.queue.caption}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t.queue.employee}</TableHead>
              <TableHead scope="col">{t.queue.request}</TableHead>
              <TableHead scope="col">{t.queue.waited}</TableHead>
              <TableHead scope="col">{t.queue.action}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((item) => (
              <QueueRow
                key={`${item.kind}:${item.id}`}
                t={t}
                item={item}
                now={now}
                timeZone={timeZone}
                onMark={() => {
                  done.reset();
                  setMarking(item);
                }}
              />
            ))}
          </TableBody>
        </Table>
      )}

      {marking ? (
        <MarkDoneDialog
          t={t}
          item={marking}
          busy={done.isPending}
          failed={done.isError}
          onClose={() => setMarking(null)}
          onConfirm={(note) =>
            done.mutate(
              { id: marking.id, note },
              {
                onSuccess: () => {
                  setMarking(null);
                  setNotice(t.queue.marked);
                },
              },
            )
          }
        />
      ) : null}
    </div>
  );
}

function QueueRow({
  t,
  item,
  now,
  timeZone,
  onMark,
}: {
  t: ProfileStrings;
  item: QueueItem;
  now: number;
  timeZone: string | null;
  onMark: () => void;
}) {
  const waited = daysWaiting(item.created_at, now);
  const isCorrection = item.kind === "profile_correction";
  const detail = isCorrection
    ? `${item.field ? t.fields[item.field] : ""}: ${item.requested_value ?? ""}`
    : [item.section, item.comment].filter(Boolean).join(": ");
  return (
    <TableRow>
      <TableCell className="max-w-[220px]">
        <Link
          to="/people/profile/$employeeId"
          params={{ employeeId: item.employee.id }}
          className="block truncate font-semibold underline-offset-2 hover:underline"
          dir="auto"
        >
          {item.employee.name}
        </Link>
      </TableCell>
      <TableCell className="max-w-[420px]">
        <span className="block font-medium">{t.queue.kinds[item.kind]}</span>
        <span className="pf-meta block truncate" dir="auto" title={detail}>
          {detail}
        </span>
        {isCorrection && item.comment ? (
          <span className="pf-meta block truncate" dir="auto" title={item.comment}>
            {item.comment}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {item.status === "open"
          ? waited === null
            ? ""
            : t.queue.daysText(waited)
          : t.queue.handledOn(formatDay(t, item.handled_at, timeZone) ?? "")}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <span className="flex flex-wrap gap-2">
          {isCorrection ? (
            item.status === "open" ? (
              <button type="button" className="pf-btn" data-primary="true" onClick={onMark}>
                {t.queue.markDone}
                <span className="sr-only">, {item.employee.name}</span>
              </button>
            ) : (
              <span className="pf-pill">{t.corrections.done}</span>
            )
          ) : (
            <a className="pf-btn" href={item.link} title={t.queue.jdHandledThere}>
              {t.queue.open}
              <span className="sr-only">
                {" "}
                {t.queue.kinds[item.kind]}, {item.employee.name}
              </span>
            </a>
          )}
        </span>
      </TableCell>
    </TableRow>
  );
}

function MarkDoneDialog({
  t,
  item,
  busy,
  failed,
  onClose,
  onConfirm,
}: {
  t: ProfileStrings;
  item: QueueItem;
  busy: boolean;
  failed: boolean;
  onClose: () => void;
  onConfirm: (note: string | null) => void;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) onConfirm(note.trim() || null);
  };
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="pf sm:max-w-lg" dir={t.dir} lang={t.lang}>
        <DialogHeader>
          <DialogTitle>{t.queue.doneTitle(item.employee.name)}</DialogTitle>
          <DialogDescription>{t.queue.doneDescription}</DialogDescription>
        </DialogHeader>
        <form className="pf-form" onSubmit={submit}>
          <p className="m-0" dir="auto">
            <strong>{item.field ? t.fields[item.field] : ""}</strong> {item.requested_value}
          </p>
          <div className="pf-field">
            <label htmlFor={`${id}-note`}>{t.queue.note}</label>
            <textarea
              id={`${id}-note`}
              className="pf-textarea"
              style={{ minHeight: 80 }}
              dir="auto"
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {failed ? (
            <p role="alert" className="pf-error">
              {t.errors.save}
            </p>
          ) : null}
          <div className="pf-form-actions">
            <button type="button" className="pf-btn" onClick={onClose}>
              {t.dialog.cancel}
            </button>
            <button type="submit" className="pf-btn" data-primary="true" disabled={busy}>
              {t.queue.confirmDone}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
