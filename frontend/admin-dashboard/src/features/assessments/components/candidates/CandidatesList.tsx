import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileDown } from "lucide-react";
import { Button } from "@/components/admin/button";
import { pickAdminStrings, useAdminLanguage } from "../../i18n/admin";
import { candidatesAr } from "../../i18n/admin-candidates-ar";
import { candidatesEn, type CandidatesStrings } from "../../i18n/admin-candidates-en";
import { tableAr } from "../../i18n/admin-table-ar";
import { tableEn, type TableStrings } from "../../i18n/admin-table-en";
import type { CandidateListStatus, CandidateRow } from "../../model/candidates";
import { canManageCandidates, daysLeft, visibleRow } from "../../model/candidate-view";
import {
  CANDIDATE_STATUSES,
  activeCandidateFilters,
  candidateFilterKey,
  candidateFirstDirection,
  candidateSort,
  candidatesExportFilters,
  candidatesExportIgnores,
  candidatesParams,
  resetCandidateFilters,
  withCandidateFilters,
  withCandidateSort,
  type CandidateFilterKey,
  type CandidateSort,
  type CandidatesSearch,
} from "../../model/candidates-list";
import { canExport, pageTickState, toggleTicked } from "../../model/exports";
import { formatDayNumeric, nextSort } from "../../model/list-search";
import { useAssessmentAccess } from "../../queries/access";
import { useTeamOptions } from "../../queries/admin-common";
import { useCandidates } from "../../queries/candidates";
import { Badge } from "../admin/AdminParts";
import { ExportDialog } from "../admin/ExportDialog";
import {
  Header,
  ListFrame,
  ListTable,
  MessageRow,
  SelectAllHeader,
  SelectCell,
  SelectionBar,
  SkeletonRows,
  SortHeader,
  TableEmpty,
  TableError,
  TablePager,
} from "../admin/table/DataTable";
import { DateRangeFilter, FilterBar, SearchFilter, SelectFilter } from "../admin/table/FilterBar";
import { AddCandidateButton } from "./AddCandidateDialog";
import "./candidates.css";

/**
 * The candidate list for HR (People page tab, Assessments > Candidates) and the
 * leader's read-only list (Assessments > Candidates, his teams only; the server
 * scopes rows and leaves out HR-only fields).
 *
 * Spec 019: one filter row (search, status, applied team, added dates), sortable
 * columns and server pages. On Assessments > Candidates the state lives in the
 * URL and the list follows the admin language; on the People tab it is local
 * and English.
 */
export function CandidatesBoard({
  search: urlSearch,
  onSearch: urlOnSearch,
  translated = false,
}: {
  search?: CandidatesSearch;
  onSearch?: (next: CandidatesSearch) => void;
  translated?: boolean;
}) {
  const [localSearch, setLocalSearch] = useState<CandidatesSearch>({});
  const search = urlSearch ?? localSearch;
  const onSearch = urlOnSearch ?? setLocalSearch;
  const { language } = useAdminLanguage();
  const lang = translated ? language : "en";
  const t = pickAdminStrings(lang, candidatesEn, candidatesAr);
  const tt = pickAdminStrings(lang, tableEn, tableAr);

  const access = useAssessmentAccess().data;
  const hr = canManageCandidates(access);
  const list = useCandidates(candidatesParams(search));
  const teams = useTeamOptions();
  // Spec 018: HR only; leaders never see Export (the server refuses them too).
  const exporter = hr && canExport(access);
  const [ticked, setTicked] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  // New filters clear the ticks (paging and sorting keep them).
  const filterKey = candidateFilterKey(search);
  const [tickedFor, setTickedFor] = useState(filterKey);
  if (tickedFor !== filterKey) {
    setTickedFor(filterKey);
    setTicked([]);
  }

  const rows = list.data?.data ?? [];
  const pageIds = rows.map((row) => row.id);
  const status: CandidateListStatus = search.status ?? "open";
  const sort = candidateSort(search);
  const onSort = (column: CandidateSort) =>
    onSearch(withCandidateSort(search, nextSort(sort, column, candidateFirstDirection)));
  const set = (patch: Parameters<typeof withCandidateFilters>[1]) =>
    onSearch(withCandidateFilters(search, patch));
  const active = activeCandidateFilters(search);
  const teamName = (id: string) =>
    teams.data?.find((team) => team.id === id)?.name ?? t.filters.chosenTeam;
  const teamOptions = (teams.data ?? []).map((team) => ({ value: team.id, label: team.name }));
  if (search.team && !teamOptions.some((option) => option.value === search.team))
    teamOptions.unshift({ value: search.team, label: t.filters.chosenTeam });
  const columns = 8 + (exporter ? 1 : 0);
  const toggle = (ids: string[], on: boolean) =>
    setTicked((current) => toggleTicked(current, ids, on));

  const exportButton = exporter ? (
    <Button variant={ticked.length > 0 ? "default" : "outline"} onClick={() => setExporting(true)}>
      <FileDown className="h-4 w-4" aria-hidden="true" />{" "}
      {ticked.length > 0 ? t.export.selected(ticked.length) : t.export.button}
    </Button>
  ) : null;

  return (
    <div {...(translated ? { dir: t.lang === "ar" ? "rtl" : "ltr", lang: t.lang } : {})}>
      <FilterBar
        t={tt}
        label={tt.filters}
        canReset={active.length > 0}
        onReset={() => onSearch(resetCandidateFilters(search))}
        updating={list.isFetching && !list.isPending}
      >
        <SearchFilter
          id="asm-cand-q"
          label={t.filters.searchLabel}
          placeholder={hr ? t.filters.searchPlaceholderHr : t.filters.searchPlaceholderLeader}
          value={search.q}
          onChange={(q) => set({ q })}
        />
        <SelectFilter
          id="asm-cand-status"
          label={t.filters.status}
          value={status}
          options={CANDIDATE_STATUSES.map((value) => ({ value, label: t.status[value] }))}
          onChange={(value) => set({ status: CANDIDATE_STATUSES.find((entry) => entry === value) })}
          className="w-36"
        />
        <SelectFilter
          id="asm-cand-team"
          label={t.filters.team}
          value={search.team}
          allLabel={t.filters.allTeams}
          options={teamOptions}
          onChange={(team) => set({ team })}
          error={teams.isError ? t.filters.teamsFailed : null}
          className="w-48"
        />
        <DateRangeFilter
          t={tt}
          idPrefix="asm-cand"
          fromLabel={t.filters.from}
          toLabel={t.filters.to}
          from={search.from}
          to={search.to}
          onChange={(range) => set({ from: range.from, to: range.to })}
        />
      </FilterBar>

      <ListFrame label={t.caption} busy={list.isFetching}>
        <div className="asm-dt-head">
          <span className="asm-dt-count" role="status" aria-live="polite">
            {list.data ? t.count(list.data.meta.total) : ""}
          </span>
          {ticked.length === 0 && exportButton ? (
            <div className="asm-dt-head-actions">{exportButton}</div>
          ) : null}
        </div>
        {exporter ? (
          <SelectionBar t={tt} count={ticked.length} onClear={() => setTicked([])}>
            {exportButton}
          </SelectionBar>
        ) : null}
        {list.isError && list.data ? (
          <TableError
            t={tt}
            subject={t.subject}
            error={list.error}
            retry={() => void list.refetch()}
            stale
          />
        ) : null}
        <ListTable caption={t.caption} stale={list.isPlaceholderData}>
          <thead>
            <tr>
              {exporter ? (
                <SelectAllHeader
                  t={tt}
                  state={pageTickState(ticked, pageIds)}
                  onChange={(on) => toggle(pageIds, on)}
                />
              ) : null}
              <SortHeader
                column="name"
                width="24%"
                current={sort}
                onSort={onSort}
                label={t.columns.name}
                hint={tt.sortHint}
              />
              <Header width="14%">{t.columns.position}</Header>
              <Header width="13%">{t.columns.team}</Header>
              <SortHeader
                column="created_at"
                width="9%"
                current={sort}
                onSort={onSort}
                label={t.columns.added}
                hint={tt.sortHint}
              />
              <SortHeader
                column="interview_date"
                width="9%"
                current={sort}
                onSort={onSort}
                label={t.columns.interview}
                hint={tt.sortHint}
              />
              <Header align="end" width="9%">
                {t.columns.exams}
              </Header>
              <SortHeader
                column="expires_at"
                width="10%"
                current={sort}
                onSort={onSort}
                label={t.columns.daysLeft}
                hint={tt.sortHint}
              />
              <Header width="12%">{t.columns.outcome}</Header>
            </tr>
          </thead>
          {list.isPending ? (
            <SkeletonRows columns={columns} t={tt} />
          ) : list.isError && !list.data ? (
            <MessageRow columns={columns}>
              <TableError
                t={tt}
                subject={t.subject}
                error={list.error}
                retry={() => void list.refetch()}
              />
            </MessageRow>
          ) : rows.length === 0 ? (
            <MessageRow columns={columns}>
              <TableEmpty
                t={tt}
                title={active.length > 0 ? t.empty.filteredTitle : t.empty[status].title}
                body={hr ? t.empty[status].hr : t.empty[status].leader}
                filterText={
                  active.length > 0
                    ? active.map((key) => filterWord(t, key, search, teamName)).join(", ")
                    : null
                }
                onReset={() => onSearch(resetCandidateFilters(search))}
                action={hr ? <AddCandidateButton /> : null}
              />
            </MessageRow>
          ) : (
            <tbody>
              {rows.map((row) => (
                <CandidateLine
                  key={row.id}
                  t={t}
                  tt={tt}
                  row={visibleRow(row, hr)}
                  hr={hr}
                  tick={
                    exporter
                      ? { on: ticked.includes(row.id), set: (on) => toggle([row.id], on) }
                      : undefined
                  }
                />
              ))}
            </tbody>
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

      {exporting ? (
        // The 018 dialog (English, unchanged). It takes the applied team; the
        // other list filters mean something else in the export, and it says so.
        <ExportDialog
          source="candidates"
          ticked={ticked}
          filters={candidatesExportFilters(search)}
          filterLines={search.team ? [candidatesEn.filterWords.team(teamName(search.team))] : []}
          ignoredNote={candidatesExportIgnores(search) ? t.export.ignoredNote : undefined}
          close={() => setExporting(false)}
        />
      ) : null}
    </div>
  );
}

function filterWord(
  t: CandidatesStrings,
  key: CandidateFilterKey,
  search: CandidatesSearch,
  teamName: (id: string) => string,
): string {
  const words = t.filterWords;
  switch (key) {
    case "q":
      return words.q(search.q ?? "");
    case "status":
      return words.status(t.status[search.status ?? "open"]);
    case "team":
      return words.team(teamName(search.team ?? ""));
    case "from":
      return words.from(formatDayNumeric(search.from));
    case "to":
      return words.to(formatDayNumeric(search.to));
  }
}

function CandidateLine({
  t,
  tt,
  row,
  hr,
  tick,
}: {
  t: CandidatesStrings;
  tt: TableStrings;
  /** created_at: spec 019, when the server sends it. */
  row: CandidateRow & { created_at?: string | null };
  hr: boolean;
  tick?: { on: boolean; set: (on: boolean) => void };
}) {
  const days = daysLeft(row);
  const outcome = row.outcome
    ? { label: t.outcome[row.outcome], tone: row.outcome === "hired" ? "approved" : "rejected" }
    : row.days_left <= 0
      ? { label: t.outcome.expired, tone: "expired" }
      : { label: t.outcome.open, tone: "pending" };
  const daysLabel =
    days.tone === "none"
      ? "—"
      : days.tone === "over"
        ? t.row.expired
        : t.row.days(Math.max(0, Math.floor(row.days_left)));
  return (
    <tr data-state={tick?.on ? "selected" : undefined}>
      {tick ? <SelectCell t={tt} name={row.name} on={tick.on} onChange={tick.set} /> : null}
      <td>
        <div
          className="asm-dt-line"
          title={hr && row.email ? `${row.name}, ${row.email}` : row.name}
        >
          <Link
            to="/assessments/candidates/$candidateId"
            params={{ candidateId: row.id }}
            className="cand-name-link asm-dt-name"
          >
            {row.name}
          </Link>
          {hr && row.email ? (
            <bdi dir="ltr" className="asm-dt-code asm-dt-trunc">
              {row.email}
            </bdi>
          ) : null}
        </div>
      </td>
      <td>
        <span className="asm-dt-trunc" title={row.position}>
          {row.position}
        </span>
      </td>
      <td>
        <span className="asm-dt-trunc" title={row.applied_team?.name ?? undefined}>
          {row.applied_team?.name ?? "—"}
        </span>
      </td>
      <td className="asm-dt-num">
        <bdi dir="ltr">{formatDayNumeric(row.created_at)}</bdi>
      </td>
      <td className="asm-dt-num">
        <bdi dir="ltr">{formatDayNumeric(row.interview_date)}</bdi>
      </td>
      <td data-align="end" className="asm-dt-num">
        {row.exams_assigned === 0
          ? t.row.examsNone
          : t.row.examsOf(row.exams_done, row.exams_assigned)}
      </td>
      <td>
        <span className="cand-fuse" data-tone={days.tone}>
          {daysLabel}
          {days.tone === "calm" || days.tone === "soon" ? (
            <span className="cand-fuse-track" aria-hidden="true">
              <span style={{ width: `${days.fraction * 100}%` }} />
            </span>
          ) : null}
        </span>
      </td>
      <td>
        <Badge status={outcome.tone} label={outcome.label} />
      </td>
    </tr>
  );
}
