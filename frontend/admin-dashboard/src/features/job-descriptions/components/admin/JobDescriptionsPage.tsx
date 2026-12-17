// Spec 022: People > Job descriptions. Every employee's job description (and
// every employee without one), counted and filtered by state, department,
// team and name; a "Not responded" view with days waiting and reminders.
// Bulk: send all drafts or the ticked ones (after a count and a confirmation
// naming how many people are notified), a combined PDF and a CSV export.
// Same table pattern as the spec 020 Employees list. HR and general admin only.
import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { FileDown, FileUp, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "../../../assessments/components/admin/table/FilterBar";
import {
  Header,
  ListFrame,
  ListTable,
  MessageRow,
  SelectAllHeader,
  SelectionBar,
  SkeletonRows,
  TableEmpty,
  TableError,
  TablePager,
} from "../../../assessments/components/admin/table/DataTable";
import { pickAdminStrings, useAdminLanguage } from "../../../assessments/i18n/admin";
import { tableAr } from "../../../assessments/i18n/admin-table-ar";
import { tableEn } from "../../../assessments/i18n/admin-table-en";
import { pageTickState, toggleTicked } from "../../../assessments/model/exports";
import type { JdAdminStrings } from "../../i18n/admin-en";
import {
  activeJdFilters,
  jdExportParams,
  jdFilterKey,
  jdParams,
  resetJdFilters,
  withJdFilters,
  withJdState,
  withJdView,
  type JdFilterKey,
  type JdSearch,
} from "../../model/list-search";
import { FILTER_STATES, canSendRow, ticksAfterSend, type RowAction } from "../../model/states";
import type { JdListRow } from "../../model/types";
import {
  errorText,
  useBulkSend,
  useJdActions,
  useJdFiles,
  useJdList,
  useTeams,
  type BulkSendScope,
} from "../../queries/admin";
import { AttachDialog } from "./AttachDialog";
import { ConfirmDialog, JdPage, StateChip } from "./JdShell";
import { JdRows } from "./JdRows";
import { rowName, useJdStrings } from "./strings";

type Pending =
  | {
      kind: "bulk";
      scope: BulkSendScope;
      count: number | null;
      skipped: Record<string, number>;
      title: string;
    }
  | { kind: "send"; row: JdListRow }
  | { kind: "withdraw"; row: JdListRow }
  | { kind: "attach"; row: JdListRow };

export function JobDescriptionsPage({
  search,
  onSearch,
}: {
  search: JdSearch;
  onSearch: (next: JdSearch) => void;
}) {
  const t = useJdStrings();
  const files = useJdFiles();
  const exportCsv = () => {
    const id = toast.loading(t.files.csvPreparing);
    files.csv.mutate(jdExportParams(search), {
      onSuccess: () => toast.success(t.files.csvDone, { id }),
      onError: (error) => toast.error(errorText(error, t.files.csvFailed), { id }),
    });
  };
  return (
    <JdPage
      title={t.title}
      description={t.description}
      actions={
        <>
          <Button variant="outline" size="sm" asChild>
            <Link to="/people/job-descriptions/import">
              <FileUp className="h-4 w-4" aria-hidden="true" /> {t.list.actions.import}
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={files.csv.isPending}>
            <FileDown className="h-4 w-4" aria-hidden="true" /> {t.list.actions.exportCsv}
          </Button>
        </>
      }
    >
      <JdList t={t} search={search} onSearch={onSearch} />
    </JdPage>
  );
}

function JdList({
  t,
  search,
  onSearch,
}: {
  t: JdAdminStrings;
  search: JdSearch;
  onSearch: (next: JdSearch) => void;
}) {
  const { language } = useAdminLanguage();
  const tt = pickAdminStrings(language, tableEn, tableAr);
  const navigate = useNavigate();
  const list = useJdList(jdParams(search));
  const teams = useTeams();
  const actions = useJdActions();
  const bulk = useBulkSend();
  const files = useJdFiles();
  const [ticked, setTicked] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const filterKey = jdFilterKey(search);
  const [tickedFor, setTickedFor] = useState(filterKey);
  if (tickedFor !== filterKey) {
    setTickedFor(filterKey);
    setTicked([]);
  }

  const notResponded = search.view === "not_responded";
  const rows = list.data?.rows ?? [];
  const counts = list.data?.counts;
  const pageIds = rows.flatMap((row) => (row.id ? [row.id] : []));
  const columns = 10;
  const toggle = (ids: string[], on: boolean) =>
    setTicked((current) => toggleTicked(current, ids, on));
  // "Send ticked" sends every ticked id (on any page); the server's dry run
  // says how many are ready and why the rest are skipped.
  const knownUnsent = rows
    .filter((row) => row.id && ticked.includes(row.id) && !canSendRow(row))
    .map((row) => row.id as string);
  const working = (id: string, on: boolean) =>
    setBusy((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const open = (row: JdListRow, mode?: "edit") => {
    if (!row.id) return;
    void navigate({
      to: "/people/job-descriptions/$id",
      params: { id: row.id },
      search: mode === "edit" && row.draft_version_id ? { v: row.draft_version_id } : {},
    });
  };

  const startBulk = (scope: BulkSendScope, title: string) => {
    setPending({ kind: "bulk", scope, count: null, skipped: {}, title });
    bulk.count.mutate(scope, {
      onSuccess: ({ count, skipped }) =>
        setPending((current) =>
          current?.kind === "bulk" ? { ...current, count, skipped } : current,
        ),
      onError: (error) => {
        setPending(null);
        toast.error(errorText(error, t.send.countFailed));
      },
    });
  };

  const downloadPdf = (row: JdListRow) => {
    if (!row.in_force_version_id) return;
    const id = toast.loading(t.files.pdfPreparing);
    files.pdf.mutate(
      { versionId: row.in_force_version_id, name: `${rowName(t, row)} - ${t.title}.pdf` },
      {
        onSuccess: () => toast.dismiss(id),
        onError: (error) => toast.error(errorText(error, t.files.pdfFailed), { id }),
      },
    );
  };

  const act = (action: RowAction, row: JdListRow) => {
    if (action === "create" && row.employee) {
      void navigate({
        to: "/people/job-descriptions/new",
        search: { employee: row.employee.id },
      });
      return;
    }
    if (!row.id) return;
    const jd = row.id;
    switch (action) {
      case "open":
        return open(row);
      case "edit":
        return open(row, "edit");
      case "send":
        return setPending({ kind: "send", row });
      case "withdraw":
        return setPending({ kind: "withdraw", row });
      case "attach":
        return setPending({ kind: "attach", row });
      case "pdf":
        return downloadPdf(row);
      case "create":
        return;
      case "remind":
        working(jd, true);
        return actions.remind.mutate(jd, {
          onSuccess: () => toast.success(t.remind.done(rowName(t, row))),
          onError: (error) => toast.error(errorText(error, t.remind.failed)),
          onSettled: () => working(jd, false),
        });
    }
  };

  const combined = () => {
    const id = toast.loading(t.files.combinedPreparing);
    files.combined.mutate(ticked.length > 0 ? ticked : null, {
      onSuccess: () => toast.success(t.files.combinedDone, { id }),
      onError: (error) => toast.error(errorText(error, t.files.pdfFailed), { id }),
    });
  };

  const teamOptions = (teams.data ?? []).map((team) => ({ value: team.id, label: team.name }));
  if (search.team && !teamOptions.some((option) => option.value === search.team))
    teamOptions.unshift({ value: search.team, label: t.list.filters.chosenTeam });
  const departments = [
    ...new Set([
      ...(list.data?.departments ?? []),
      ...(search.department ? [search.department] : []),
    ]),
  ];
  const teamName = (id: string) => teams.data?.find((team) => team.id === id)?.name;
  const active = activeJdFilters(search);
  const words = (key: JdFilterKey) => {
    switch (key) {
      case "q":
        return search.q ? t.list.filterWords.q(search.q) : null;
      case "state":
        return search.state ? t.list.filterWords.state(t.states[search.state]) : null;
      case "department":
        return search.department ? t.list.filterWords.department(search.department) : null;
      case "team":
        return search.team
          ? t.list.filterWords.team(teamName(search.team) ?? t.list.filters.chosenTeam)
          : null;
    }
  };
  const describe = active.map(words).filter(Boolean).join(", ");
  const set = (patch: Parameters<typeof withJdFilters>[1]) =>
    onSearch(withJdFilters(search, patch));

  return (
    <>
      <div className="jd-views" role="group" aria-label={t.list.viewGroup}>
        <button
          type="button"
          aria-pressed={!notResponded}
          onClick={() => onSearch(withJdView(search, undefined))}
        >
          {t.list.viewAll}
        </button>
        <button
          type="button"
          aria-pressed={notResponded}
          onClick={() => onSearch(withJdView(search, "not_responded"))}
        >
          {t.list.viewNotResponded}
          {counts ? <span className="jd-views-count">{counts.waiting}</span> : null}
        </button>
      </div>

      {notResponded ? (
        <p className="jd-hint">{t.list.notRespondedHint}</p>
      ) : (
        <div className="jd-states" role="group" aria-label={t.list.stateGroup}>
          <button
            type="button"
            aria-pressed={!search.state}
            onClick={() => onSearch(withJdState(search, undefined))}
          >
            {t.list.allStates}
          </button>
          {FILTER_STATES.map((state) => (
            <button
              key={state}
              type="button"
              aria-pressed={search.state === state}
              data-tone-state={state}
              onClick={() =>
                onSearch(withJdState(search, search.state === state ? undefined : state))
              }
            >
              <StateChip state={state} label={t.states[state]} />
              <span className="jd-states-count">{counts ? counts[state] : "…"}</span>
            </button>
          ))}
        </div>
      )}

      {list.data && list.data.open_requests > 0 && !notResponded ? (
        <p className="jd-note" data-tone="wait" role="status">
          {t.list.openRequests(list.data.open_requests)}{" "}
          <button
            type="button"
            className="jd-linkish"
            onClick={() => onSearch(withJdState(search, "changes_requested"))}
          >
            {t.list.showRequests}
          </button>
        </p>
      ) : null}

      <FilterBar
        t={tt}
        label={tt.filters}
        canReset={active.length > 0}
        onReset={() => onSearch(resetJdFilters(search))}
        updating={list.isFetching && !list.isPending}
      >
        <SearchFilter
          id="jd-q"
          label={t.list.filters.searchLabel}
          placeholder={t.list.filters.searchPlaceholder}
          value={search.q}
          onChange={(q) => set({ q })}
        />
        <SelectFilter
          id="jd-department"
          label={t.list.filters.department}
          value={search.department}
          allLabel={t.list.filters.allDepartments}
          options={departments.map((name) => ({ value: name, label: name }))}
          onChange={(department) => set({ department })}
          className="w-52"
        />
        <SelectFilter
          id="jd-team"
          label={t.list.filters.team}
          value={search.team}
          allLabel={t.list.filters.allTeams}
          options={teamOptions}
          onChange={(team) => set({ team })}
          error={teams.isError ? t.list.filters.teamsFailed : null}
          className="w-48"
        />
      </FilterBar>

      <ListFrame label={t.list.caption} busy={list.isFetching}>
        <div className="asm-dt-head">
          <span className="asm-dt-count" role="status" aria-live="polite">
            {list.data ? t.list.count(list.data.meta.total) : ""}
          </span>
          {ticked.length === 0 ? (
            <div className="asm-dt-head-actions">
              <Button
                size="sm"
                variant="outline"
                disabled={!counts || counts.draft === 0}
                onClick={() => startBulk({ all_drafts: true }, t.send.titleAll)}
              >
                <Send className="h-4 w-4" aria-hidden="true" /> {t.list.actions.sendAllDrafts}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={files.combined.isPending}
                onClick={combined}
              >
                <FileDown className="h-4 w-4" aria-hidden="true" /> {t.list.actions.pdfAll}
              </Button>
            </div>
          ) : null}
        </div>
        <SelectionBar t={tt} count={ticked.length} onClear={() => setTicked([])}>
          <Button
            size="sm"
            disabled={ticked.length === 0}
            onClick={() => startBulk({ ids: [...ticked] }, t.send.titleSelected(ticked.length))}
          >
            <Send className="h-4 w-4" aria-hidden="true" />{" "}
            {t.list.actions.sendSelected(ticked.length)}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={files.combined.isPending}
            onClick={combined}
          >
            <FileDown className="h-4 w-4" aria-hidden="true" />{" "}
            {t.list.actions.pdfSelected(ticked.length)}
          </Button>
        </SelectionBar>
        {list.isError && list.data ? (
          <TableError
            t={tt}
            subject={t.list.subject}
            error={list.error}
            retry={() => void list.refetch()}
            stale
          />
        ) : null}
        <ListTable caption={t.list.caption} stale={list.isPlaceholderData}>
          <thead>
            <tr>
              <SelectAllHeader
                t={tt}
                state={pageTickState(ticked, pageIds)}
                onChange={(on) => toggle(pageIds, on)}
              />
              <Header flex={{ share: "34%", min: "11rem" }}>{t.list.columns.name}</Header>
              <Header>{t.list.columns.team}</Header>
              <Header flex={{ share: "26%", min: "8rem" }}>{t.list.columns.jobTitle}</Header>
              <Header>{t.list.columns.state}</Header>
              <Header>{t.list.columns.version}</Header>
              <Header>{t.list.columns.sent}</Header>
              <Header align="end">{t.list.columns.waiting}</Header>
              <Header>{t.list.columns.signed}</Header>
              <Header>
                <span className="sr-only">{t.list.columns.actions}</span>
              </Header>
            </tr>
          </thead>
          {list.isPending ? (
            <SkeletonRows columns={columns} t={tt} />
          ) : list.isError && !list.data ? (
            <MessageRow columns={columns}>
              <TableError
                t={tt}
                subject={t.list.subject}
                error={list.error}
                retry={() => void list.refetch()}
              />
            </MessageRow>
          ) : rows.length === 0 ? (
            <MessageRow columns={columns}>
              <TableEmpty
                t={tt}
                title={
                  notResponded && active.length === 0
                    ? t.list.empty.notResponded
                    : active.length > 0
                      ? t.list.empty.filteredTitle
                      : t.list.empty.title
                }
                body={notResponded ? undefined : t.list.empty.body}
                filterText={active.length > 0 ? describe : null}
                onReset={() => onSearch(resetJdFilters(search))}
                action={
                  notResponded ? undefined : (
                    <Button size="sm" asChild>
                      <Link to="/people/job-descriptions/import">
                        <FileUp className="h-4 w-4" aria-hidden="true" /> {t.list.actions.import}
                      </Link>
                    </Button>
                  )
                }
              />
            </MessageRow>
          ) : (
            <JdRows
              t={t}
              tt={tt}
              rows={rows}
              notResponded={notResponded}
              busy={busy}
              handlers={{
                open: (row) => open(row),
                act,
                selection: { ticked: new Set(ticked), toggle },
              }}
            />
          )}
        </ListTable>
        {list.data ? (
          <TablePager
            t={tt}
            meta={list.data.meta}
            onPage={(page) => onSearch({ ...search, page: page > 1 ? page : undefined })}
          />
        ) : null}
      </ListFrame>

      {pending?.kind === "bulk" ? (
        <ConfirmDialog
          open
          title={pending.title}
          body={
            pending.count === null
              ? t.send.counting
              : pending.count === 0
                ? t.send.nothing
                : t.send.body(pending.count)
          }
          confirm={pending.count ? t.send.confirm(pending.count) : t.send.confirmOne}
          cancel={t.send.cancel}
          busy={bulk.send.isPending}
          confirmDisabled={pending.count === null || pending.count === 0}
          onClose={() => setPending(null)}
          onConfirm={() =>
            bulk.send.mutate(pending.scope, {
              onSuccess: (result) => {
                toast.success(t.send.sent(result.count));
                // Only what was sent is un-ticked; skipped rows stay ticked.
                if ("ids" in pending.scope)
                  setTicked((current) => ticksAfterSend(current, result.sentIds, knownUnsent));
                setPending(null);
              },
              onError: (error) => toast.error(errorText(error, t.send.failed)),
            })
          }
        >
          <SkippedNote t={t} skipped={pending.skipped} />
        </ConfirmDialog>
      ) : null}

      {pending?.kind === "send" && pending.row.id && pending.row.draft_version_id ? (
        <ConfirmDialog
          open
          title={t.send.titleOne(rowName(t, pending.row))}
          body={t.send.bodyOne(rowName(t, pending.row))}
          confirm={t.send.confirmOne}
          cancel={t.send.cancel}
          busy={actions.send.isPending}
          onClose={() => setPending(null)}
          onConfirm={() =>
            actions.send.mutate(
              { jd: pending.row.id as string, versionId: pending.row.draft_version_id as string },
              {
                onSuccess: () => {
                  toast.success(t.send.sentOne(rowName(t, pending.row)));
                  setPending(null);
                },
                onError: (error) => toast.error(errorText(error, t.send.failed)),
              },
            )
          }
        />
      ) : null}

      {pending?.kind === "withdraw" && pending.row.id && pending.row.sent_version_id ? (
        <ConfirmDialog
          open
          destructive
          title={t.withdraw.title}
          body={t.withdraw.body(rowName(t, pending.row))}
          confirm={t.withdraw.confirm}
          cancel={t.send.cancel}
          busy={actions.withdraw.isPending}
          onClose={() => setPending(null)}
          onConfirm={() =>
            actions.withdraw.mutate(
              { jd: pending.row.id as string, versionId: pending.row.sent_version_id as string },
              {
                onSuccess: () => {
                  toast.success(t.withdraw.done);
                  setPending(null);
                },
                onError: (error) => toast.error(errorText(error, t.withdraw.failed)),
              },
            )
          }
        />
      ) : null}

      {pending?.kind === "attach" && pending.row.id ? (
        <AttachDialog
          jdId={pending.row.id}
          recordName={pending.row.source_name ?? t.list.row.unnamed}
          onClose={() => setPending(null)}
        />
      ) : null}
    </>
  );
}

/** Drafts the server will not send, by reason (never silently dropped). */
function SkippedNote({ t, skipped }: { t: JdAdminStrings; skipped: Record<string, number> }) {
  const entries = Object.entries(skipped).filter(([, count]) => count > 0);
  if (entries.length === 0) return null;
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  return (
    <div className="jd-note" data-tone="wait" role="status">
      <p>{t.send.skipped(total)}</p>
      <ul className="jd-skipped">
        {entries.map(([code, count]) => (
          <li key={code}>{(t.send.skippedReasons[code] ?? t.send.skippedReasons.other)(count)}</li>
        ))}
      </ul>
    </div>
  );
}
