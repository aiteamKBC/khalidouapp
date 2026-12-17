// Spec 020 part 4: the Employees list (contracts.md section 4). Every current
// employee in the admin's scope, never-assessed people included, with exam
// counts. One filter row in the URL drives the table and the 018 export.
// HR: export and assign. Leaders: assign for their own team members and own
// tests (the dialog and the server enforce spec 015 rules). No candidates.
import { useState } from "react";
import { ClipboardList, FileDown } from "lucide-react";
import { Button } from "@/components/admin/button";
import { employeesAr } from "../../../i18n/admin-employees-ar";
import { employeesEn, type EmployeesStrings } from "../../../i18n/admin-employees-en";
import { pickAdminStrings, useAdminLanguage } from "../../../i18n/admin";
import { resultsAr } from "../../../i18n/admin-results-ar";
import { resultsEn, type ResultsStrings } from "../../../i18n/admin-results-en";
import { tableAr } from "../../../i18n/admin-table-ar";
import { tableEn, type TableStrings } from "../../../i18n/admin-table-en";
import { has } from "../../../model/admin-access";
import { BULK_LIMITS, canAssignTests } from "../../../model/assignments";
import {
  activeEmployeeFilters,
  employeeFilterKey,
  employeeFirstDirection,
  employeeSort,
  employeesExportFilters,
  employeesParams,
  exportableEmployeeFilters,
  resetEmployeeFilters,
  withEmployeeSort,
  type EmployeeFilterKey,
  type EmployeeRow,
  type EmployeeSort,
  type EmployeesSearch,
} from "../../../model/employees-list";
import { canExport, pageTickState, toggleTicked } from "../../../model/exports";
import { formatDayNumeric, nextSort } from "../../../model/list-search";
import { hasHrAuthority } from "@/lib/permissions";
import { useAuth } from "@/lib/auth";
import { useAssessmentAccess } from "../../../queries/access";
import { useTeamOptions } from "../../../queries/admin-common";
import { useEmployeesList } from "../../../queries/admin-employees";
import { AssessmentsPage } from "../AdminParts";
import { AssignTestsDialog } from "../AssignTestsDialog";
import { ExportDialog } from "../ExportDialog";
import { PersonPanel } from "../results/PersonPanel";
import type { PickedTest } from "../results/ResultsFilters";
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
import { EmployeeRows } from "./EmployeeRows";
import { EmployeesFilters } from "./EmployeesFilters";
import "./employees.css";

export function EmployeesPage({
  search,
  onSearch,
}: {
  search: EmployeesSearch;
  onSearch: (next: EmployeesSearch) => void;
}) {
  const access = useAssessmentAccess().data;
  const { language } = useAdminLanguage();
  const t = pickAdminStrings(language, employeesEn, employeesAr);
  const tr = pickAdminStrings(language, resultsEn, resultsAr);
  const tt = pickAdminStrings(language, tableEn, tableAr);
  const isHr = has(access, "assessments.results.all");
  return (
    <AssessmentsPage
      translated
      title={t.title}
      description={isHr ? t.descriptionHr : t.descriptionLeader}
    >
      <EmployeesList
        t={t}
        tr={tr}
        tt={tt}
        search={search}
        onSearch={onSearch}
        isHr={isHr}
        exporter={canExport(access)}
        assigner={canAssignTests(access)}
      />
    </AssessmentsPage>
  );
}

function EmployeesList({
  t,
  tr,
  tt,
  search,
  onSearch,
  isHr,
  exporter,
  assigner,
}: {
  t: EmployeesStrings;
  tr: ResultsStrings;
  tt: TableStrings;
  search: EmployeesSearch;
  onSearch: (next: EmployeesSearch) => void;
  isHr: boolean;
  /** HR and general admin (spec 018). */
  exporter: boolean;
  /** HR, or a leader with teams (spec 015). */
  assigner: boolean;
}) {
  const list = useEmployeesList(employeesParams(search));
  const teams = useTeamOptions();
  const [ticked, setTicked] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [assigning, setAssigning] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<PickedTest | null>(null);
  // New filters clear the ticks (paging and sorting keep them).
  const filterKey = employeeFilterKey(search);
  const [tickedFor, setTickedFor] = useState(filterKey);
  if (tickedFor !== filterKey) {
    setTickedFor(filterKey);
    setTicked([]);
  }

  const rows: EmployeeRow[] = list.data?.data ?? [];
  const sort = employeeSort(search);
  const onSort = (column: EmployeeSort) =>
    onSearch(withEmployeeSort(search, nextSort(sort, column, employeeFirstDirection)));
  const selecting = exporter || assigner;
  const columns = 9 + (selecting ? 1 : 0);
  const pageIds = rows.map((row) => row.employee_id);
  const toggle = (ids: string[], on: boolean) =>
    setTicked((current) => toggleTicked(current, ids, on));

  const teamName = (id: string) => teams.data?.find((team) => team.id === id)?.name;
  const testName = (id: string) => (picked?.id === id ? picked.label : undefined);
  const active = activeEmployeeFilters(search);
  const words = (key: EmployeeFilterKey) => filterWord(t, tr, key, search, teamName, testName);
  const describe = active.map(words).filter(Boolean).join(", ");

  // Spec 022: only HR or a general admin can mark the exam device on the Devices page.
  const canChooseDevice = hasHrAuthority(useAuth().user);

  const tooMany = ticked.length > BULK_LIMITS.people;
  const assignButton =
    assigner && ticked.length > 0 ? (
      <Button
        size="sm"
        disabled={tooMany}
        title={tooMany ? t.actions.assignTooMany(BULK_LIMITS.people) : undefined}
        onClick={() => setAssigning(ticked)}
      >
        <ClipboardList className="h-4 w-4" aria-hidden="true" />{" "}
        {t.actions.assignSelected(ticked.length)}
      </Button>
    ) : null;
  const exportButton = exporter ? (
    <Button
      size="sm"
      variant={ticked.length > 0 ? "default" : "outline"}
      onClick={() => setExporting(true)}
    >
      <FileDown className="h-4 w-4" aria-hidden="true" />{" "}
      {ticked.length > 0 ? t.actions.exportSelected(ticked.length) : t.actions.export}
    </Button>
  ) : null;

  const panelRow = search.person
    ? rows.find((row) => row.employee_id === search.person)
    : undefined;

  return (
    <>
      <EmployeesFilters
        t={t}
        tr={tr}
        tt={tt}
        search={search}
        canPickTest={isHr}
        updating={list.isFetching && !list.isPending}
        picked={picked}
        onPick={setPicked}
        onSearch={onSearch}
      />
      <ListFrame label={t.caption} busy={list.isFetching}>
        <div className="asm-dt-head">
          <span
            id="asm-emp-count"
            tabIndex={-1}
            className="asm-dt-count"
            role="status"
            aria-live="polite"
          >
            {list.data ? t.count(list.data.meta.total) : ""}
          </span>
          {ticked.length === 0 && exportButton ? (
            <div className="asm-dt-head-actions">{exportButton}</div>
          ) : null}
        </div>
        {selecting ? (
          <SelectionBar t={tt} count={ticked.length} onClear={() => setTicked([])}>
            {assignButton}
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
              {selecting ? (
                <SelectAllHeader
                  t={tt}
                  state={pageTickState(ticked, pageIds)}
                  onChange={(on) => toggle(pageIds, on)}
                />
              ) : null}
              <SortHeader
                column="name"
                flex={{ share: "40%", min: "11rem" }}
                current={sort}
                onSort={onSort}
                label={t.columns.name}
                hint={tt.sortHint}
              />
              <SortHeader
                column="team"
                current={sort}
                onSort={onSort}
                label={t.columns.team}
                hint={tt.sortHint}
              />
              <Header flex={{ share: "20%", min: "8rem" }}>{t.columns.jobTitle}</Header>
              <Header flex={{ share: "18%", min: "7rem" }}>{t.columns.device}</Header>
              <SortHeader
                column="done"
                current={sort}
                onSort={onSort}
                label={t.columns.done}
                hint={tt.sortHint}
                align="end"
              />
              <Header align="end">{t.columns.passed}</Header>
              <SortHeader
                column="average"
                current={sort}
                onSort={onSort}
                label={t.columns.average}
                hint={tt.sortHint}
                align="end"
              />
              <SortHeader
                column="last_exam"
                current={sort}
                onSort={onSort}
                label={t.columns.lastExam}
                hint={tt.sortHint}
              />
              <Header align="end">{t.columns.waiting}</Header>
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
                title={active.length > 0 ? t.empty.filteredTitle : t.empty.title}
                body={t.empty.body}
                filterText={active.length > 0 ? describe : null}
                onReset={() => onSearch(resetEmployeeFilters(search))}
              />
            </MessageRow>
          ) : (
            <EmployeeRows
              t={t}
              tt={tt}
              rows={rows}
              current={search.person}
              handlers={{
                open: (person) => onSearch({ ...search, person }),
                selection: selecting ? { ticked: new Set(ticked), toggle } : undefined,
                canChooseDevice,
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

      {assigning ? (
        // The spec 015 dialog (English, unchanged rules): ticked employees only.
        <AssignTestsDialog
          target={{ employeeIds: assigning }}
          who={employeesEn.actions.who(assigning.length)}
          close={() => setAssigning(null)}
          onDone={() => {
            setTicked([]);
            void list.refetch();
          }}
        />
      ) : null}

      {exporting ? (
        // The 018 dialog (English): the ticked people, else everyone the list shows.
        <ExportDialog
          source="employees"
          ticked={ticked}
          filters={employeesExportFilters(search)}
          filterLines={exportableEmployeeFilters(search)
            .map((key) => filterWord(employeesEn, resultsEn, key, search, teamName, testName))
            .filter((line): line is string => Boolean(line))}
          close={() => setExporting(false)}
        />
      ) : null}

      {search.person ? (
        <PersonPanel
          t={tr}
          tt={tt}
          personId={search.person}
          isHr={isHr}
          profileLabel={t.actions.openProfile}
          employeeProfileLabel={t.actions.employeeProfile}
          known={
            panelRow
              ? { name: panelRow.name, type: "employee", team: panelRow.team?.name ?? null }
              : undefined
          }
          close={() => onSearch({ ...search, person: undefined })}
        />
      ) : null}
    </>
  );
}

/** One active filter in words ("team AI", "exams never assessed"). */
function filterWord(
  t: EmployeesStrings,
  tr: ResultsStrings,
  key: EmployeeFilterKey,
  search: EmployeesSearch,
  teamName: (id: string) => string | undefined,
  testName: (id: string) => string | undefined,
): string | null {
  switch (key) {
    case "q":
      return search.q ? tr.filterWords.q(search.q) : null;
    case "team":
      return search.team
        ? tr.filterWords.team(teamName(search.team) ?? tr.filters.chosenTeam)
        : null;
    case "test":
      return search.test
        ? tr.filterWords.test(testName(search.test) ?? tr.filters.chosenTest)
        : null;
    case "status":
      return search.status
        ? t.filterWords.status(
            search.status === "never"
              ? t.filters.never
              : search.status === "waiting"
                ? t.filters.waiting
                : t.filters.allDone,
          )
        : null;
    case "from":
      return search.from ? t.filterWords.from(formatDayNumeric(search.from)) : null;
    case "to":
      return search.to ? t.filterWords.to(formatDayNumeric(search.to)) : null;
    case "exam":
      return search.exam ? t.filterWords.exam : null;
  }
}
