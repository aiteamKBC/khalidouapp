// Spec 020 part 4: the Employees filter row. Every value lives in the URL; the
// table and the export both read the same search.
import type { EmployeesStrings } from "../../../i18n/admin-employees-en";
import type { ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import {
  activeEmployeeFilters,
  isEmployeeStatus,
  isExamDeviceFilter,
  resetEmployeeFilters,
  withEmployeeFilters,
  type EmployeesSearch,
} from "../../../model/employees-list";
import { useTeamOptions } from "../../../queries/admin-common";
import { TestPicker, type PickedTest } from "../results/ResultsFilters";
import { DateRangeFilter, FilterBar, SearchFilter, SelectFilter } from "../table/FilterBar";

export function EmployeesFilters({
  t,
  tr,
  tt,
  search,
  canPickTest,
  updating,
  picked,
  onPick,
  onSearch,
}: {
  t: EmployeesStrings;
  /** Results strings: the shared search, team and test pickers say the same words. */
  tr: ResultsStrings;
  tt: TableStrings;
  search: EmployeesSearch;
  canPickTest: boolean;
  updating: boolean;
  picked: PickedTest | null;
  onPick: (picked: PickedTest | null) => void;
  onSearch: (next: EmployeesSearch) => void;
}) {
  const teams = useTeamOptions();
  const set = (patch: Parameters<typeof withEmployeeFilters>[1]) =>
    onSearch(withEmployeeFilters(search, patch));
  const teamOptions = (teams.data ?? []).map((team) => ({ value: team.id, label: team.name }));
  if (search.team && !teamOptions.some((option) => option.value === search.team))
    teamOptions.unshift({ value: search.team, label: tr.filters.chosenTeam });
  return (
    <FilterBar
      t={tt}
      label={tt.filters}
      canReset={activeEmployeeFilters(search).length > 0}
      onReset={() => onSearch(resetEmployeeFilters(search))}
      updating={updating}
    >
      <SearchFilter
        id="asm-emp-q"
        label={tr.filters.searchLabel}
        placeholder={tr.filters.searchPlaceholder}
        value={search.q}
        onChange={(q) => set({ q })}
      />
      <SelectFilter
        id="asm-emp-team"
        label={tr.filters.team}
        value={search.team}
        allLabel={tr.filters.allTeams}
        options={teamOptions}
        onChange={(team) => set({ team })}
        error={teams.isError ? tr.filters.teamsFailed : null}
        className="w-48"
      />
      {canPickTest ? (
        <TestPicker
          t={tr}
          value={search.test}
          picked={picked}
          onPick={onPick}
          onChange={(test) => set({ test })}
        />
      ) : null}
      <SelectFilter
        id="asm-emp-status"
        label={t.filters.status}
        value={search.status}
        allLabel={t.filters.anyStatus}
        options={[
          { value: "never", label: t.filters.never },
          { value: "waiting", label: t.filters.waiting },
          { value: "all_done", label: t.filters.allDone },
        ]}
        onChange={(status) => set({ status: isEmployeeStatus(status) ? status : undefined })}
        className="w-48"
      />
      <SelectFilter
        id="asm-emp-exam"
        label={t.filters.examDevice}
        value={search.exam}
        allLabel={t.filters.anyExamDevice}
        options={[{ value: "unchosen", label: t.filters.unchosen }]}
        onChange={(exam) => set({ exam: isExamDeviceFilter(exam) ? exam : undefined })}
        className="w-60"
      />
      <DateRangeFilter
        t={tt}
        idPrefix="asm-emp"
        fromLabel={t.filters.from}
        toLabel={t.filters.to}
        from={search.from}
        to={search.to}
        onChange={(range) => set({ from: range.from, to: range.to })}
      />
    </FilterBar>
  );
}
