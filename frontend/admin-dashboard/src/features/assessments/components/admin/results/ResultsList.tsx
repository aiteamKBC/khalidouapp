// Spec 019 part C: the company-wide Results list. One filter row drives the
// table and the 018 export (contracts.md section 6). Leaders: their teams only,
// no candidates, no selection, no export (the server enforces all of it).
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileDown } from "lucide-react";
import { Button } from "@/components/admin/button";
import { resultsEn, type ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import type { AdminResult } from "../../../model/contracts";
import { pageTickState, toggleTicked } from "../../../model/exports";
import { formatDayNumeric, nextSort } from "../../../model/list-search";
import {
  activeResultFilters,
  exportSkipsState,
  resetResultFilters,
  resultFirstDirection,
  resultFilterKey,
  resultSort,
  resultsExportFilters,
  resultsParams,
  withResultSort,
  type ResultFilterKey,
  type ResultSort,
  type ResultsSearch,
  type ResultsViewer,
} from "../../../model/results-list";
import { useTeamOptions } from "../../../queries/admin-common";
import { useResults } from "../../../queries/admin-exams";
import { ExportDialog } from "../ExportDialog";
import {
  Header,
  ListFrame,
  ListTable,
  MessageRow,
  SelectAllHeader,
  SelectionBar,
  SkeletonRows,
  SortHeader,
  TableEmpty,
  TableError,
  TablePager,
} from "../table/DataTable";
import { PersonPanel } from "./PersonPanel";
import { ResultRows } from "./ResultRows";
import { ResultsFilters, type PickedTest } from "./ResultsFilters";

export function ResultsList({
  t,
  tt,
  search,
  onSearch,
  isHr,
  exporter,
  viewer,
}: {
  t: ResultsStrings;
  tt: TableStrings;
  search: ResultsSearch;
  onSearch: (next: ResultsSearch) => void;
  isHr: boolean;
  /** HR and general admin (spec 018): Export and row selection. */
  exporter: boolean;
  viewer: ResultsViewer;
}) {
  const results = useResults(resultsParams(search, viewer));
  const teams = useTeamOptions();
  // Ticked people (person ids, kept across pages) for the export.
  const [ticked, setTicked] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  // New filters clear the ticks (paging and sorting keep them), so the export
  // never carries people the table no longer shows.
  const filterKey = resultFilterKey(search);
  const [tickedFor, setTickedFor] = useState(filterKey);
  if (tickedFor !== filterKey) {
    setTickedFor(filterKey);
    setTicked([]);
  }
  // The row (attempt) whose name opened the panel, to give focus back to it.
  const [openedFrom, setOpenedFrom] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedTest | null>(null);
  const dir = t.lang === "ar" ? "rtl" : "ltr";

  const rows: AdminResult[] = results.data?.data ?? [];
  const sort = resultSort(search);
  const onSort = (column: ResultSort) =>
    onSearch(withResultSort(search, nextSort(sort, column, resultFirstDirection)));

  // Readable names for the active filters (empty state and export lines).
  const teamName = (id: string) => teams.data?.find((team) => team.id === id)?.name;
  const testName = (id: string) => {
    if (picked?.id === id) return picked.label;
    const row = rows.find((entry) => entry.exam.instrument_id === id);
    return row ? `${row.exam.title} (${row.exam.code})` : undefined;
  };
  const active = activeResultFilters(search, viewer);
  const describe = (strings: ResultsStrings) =>
    active
      .map((key) => filterWord(strings, key, search, teamName, testName))
      .filter(Boolean)
      .join(", ");

  const columns = 8 + (exporter ? 1 : 0);
  const pageIds = rows.map((row) => row.employee.id);
  const tickedSet = new Set(ticked);
  const toggle = (ids: string[], on: boolean) =>
    setTicked((current) => toggleTicked(current, ids, on));
  const open = (person: string, attemptId: string) => {
    setOpenedFrom(attemptId);
    onSearch({ ...search, person });
  };
  const panelRow = search.person
    ? rows.find((row) => row.employee.id === search.person)
    : undefined;

  const exportButton = exporter ? (
    <Button variant={ticked.length > 0 ? "default" : "outline"} onClick={() => setExporting(true)}>
      <FileDown className="h-4 w-4" aria-hidden="true" />{" "}
      {ticked.length > 0 ? t.export.selected(ticked.length) : t.export.button}
    </Button>
  ) : null;

  return (
    <>
      <ResultsFilters
        t={t}
        tt={tt}
        search={search}
        viewer={viewer}
        canPickTest={isHr}
        updating={results.isFetching && !results.isPending}
        picked={picked}
        onPick={setPicked}
        onSearch={onSearch}
      />
      <ListFrame label={t.caption} busy={results.isFetching}>
        <div className="asm-dt-head">
          <span
            id="asm-res-count"
            tabIndex={-1}
            className="asm-dt-count"
            role="status"
            aria-live="polite"
          >
            {results.data ? t.count(results.data.meta.total) : ""}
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
        {results.isError && results.data ? (
          <TableError
            t={tt}
            subject={t.subject}
            error={results.error}
            retry={() => void results.refetch()}
            stale
          />
        ) : null}
        <ListTable caption={t.caption} stale={results.isPlaceholderData}>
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
                flex={{ share: "40%", min: "12.75rem" }}
                current={sort}
                onSort={onSort}
                label={t.columns.name}
                hint={tt.sortHint}
              />
              <Header>{t.columns.team}</Header>
              <SortHeader
                column="test"
                flex={{ share: "60%", min: "11rem" }}
                current={sort}
                onSort={onSort}
                label={t.columns.test}
                hint={tt.sortHint}
              />
              <SortHeader
                column="score"
                current={sort}
                onSort={onSort}
                label={t.columns.score}
                hint={tt.sortHint}
                align="end"
              />
              <Header>{t.columns.outcome}</Header>
              <Header>{t.columns.state}</Header>
              <SortHeader
                column="submitted_at"
                current={sort}
                onSort={onSort}
                label={t.columns.submitted}
                hint={tt.sortHint}
              />
              <Header>
                <span className="sr-only">{t.columns.actions}</span>
              </Header>
            </tr>
          </thead>
          {results.isPending ? (
            <SkeletonRows columns={columns} t={tt} />
          ) : results.isError && !results.data ? (
            <MessageRow columns={columns}>
              <TableError
                t={tt}
                subject={t.subject}
                error={results.error}
                retry={() => void results.refetch()}
              />
            </MessageRow>
          ) : rows.length === 0 ? (
            <MessageRow columns={columns}>
              <TableEmpty
                t={tt}
                title={active.length > 0 ? t.empty.filteredTitle : t.empty.title}
                body={t.empty.body}
                filterText={active.length > 0 ? describe(t) : null}
                onReset={() => onSearch(resetResultFilters(search))}
                action={
                  isHr ? (
                    <Button size="sm" asChild>
                      <Link to="/assessments/assignments">{t.empty.cta}</Link>
                    </Button>
                  ) : null
                }
              />
            </MessageRow>
          ) : (
            <ResultRows
              t={t}
              tt={tt}
              rows={rows}
              current={search.person}
              dir={dir}
              handlers={{
                open,
                canManage: isHr,
                selection: exporter ? { ticked: tickedSet, toggle } : undefined,
              }}
            />
          )}
        </ListTable>
        {results.data ? (
          <TablePager
            t={tt}
            meta={results.data.meta}
            onPage={(page) => onSearch({ ...search, page: page > 1 ? page : undefined })}
          />
        ) : null}
      </ListFrame>

      {exporting ? (
        // The 018 dialog (English, unchanged): the page's filters, search included, and the ticked people.
        <ExportDialog
          source="results"
          ticked={ticked}
          filters={resultsExportFilters(search, viewer)}
          filterLines={exportLines(search, viewer, teamName, testName)}
          ignoredNote={
            [
              exportSkipsState(search) ? t.export.stateNote : "",
              search.submit_reason ? t.export.reasonNote : "",
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          close={() => setExporting(false)}
        />
      ) : null}

      {search.person ? (
        <PersonPanel
          openedFrom={openedFrom}
          t={t}
          tt={tt}
          personId={search.person}
          isHr={isHr}
          known={
            panelRow
              ? {
                  name: panelRow.employee.name,
                  type: panelRow.person_type,
                  team: panelRow.team?.name ?? null,
                }
              : undefined
          }
          close={() => onSearch({ ...search, person: undefined })}
        />
      ) : null}
    </>
  );
}

/** One active filter in words ("team AI", "submitted from 01/12/2026"). */
function filterWord(
  t: ResultsStrings,
  key: ResultFilterKey,
  search: ResultsSearch,
  teamName: (id: string) => string | undefined,
  testName: (id: string) => string | undefined,
): string | null {
  const words = t.filterWords;
  switch (key) {
    case "q":
      return search.q ? words.q(search.q) : null;
    case "team":
      return search.team ? words.team(teamName(search.team) ?? t.filters.chosenTeam) : null;
    case "test":
      return search.test ? words.test(testName(search.test) ?? t.filters.chosenTest) : null;
    case "type":
      return search.type === "candidate"
        ? words.typeCandidate
        : search.type === "employee"
          ? words.typeEmployee
          : null;
    case "outcome":
      return search.outcome === "pass"
        ? words.outcomePass
        : search.outcome === "not_yet"
          ? words.outcomeNotYet
          : null;
    case "state":
      return search.state ? words.state(t.stateWord[search.state]) : null;
    case "submit_reason":
      return search.submit_reason ? words.forced : null;
    case "from":
      return search.from ? words.from(formatDayNumeric(search.from)) : null;
    case "to":
      return search.to ? words.to(formatDayNumeric(search.to)) : null;
  }
}

/** The filters the export applies, in the dialog's language (English). State is not one. */
function exportLines(
  search: ResultsSearch,
  viewer: ResultsViewer,
  teamName: (id: string) => string | undefined,
  testName: (id: string) => string | undefined,
): string[] {
  return activeResultFilters(search, viewer)
    .filter((key) => key !== "state" && key !== "submit_reason")
    .map((key) => filterWord(resultsEn, key, search, teamName, testName))
    .filter((line): line is string => Boolean(line));
}
