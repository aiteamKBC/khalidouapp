// Spec 021 part 3: the one filter row shared by the three Logs tabs. Every value
// lives in the URL; the table and the CSV read the same search.
import { X } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import type { LogsStrings } from "../../../i18n/admin-logs-en";
import type { ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import {
  activeLogFilters,
  isReportStatus,
  resetLogFilters,
  tabOf,
  typesFor,
  withLogFilters,
  type LogsSearch,
} from "../../../model/logs";
import { TestPicker, type PickedTest } from "../results/ResultsFilters";
import { DateRangeFilter, FilterBar, SearchFilter, SelectFilter } from "../table/FilterBar";

export function LogsFilters({
  t,
  tr,
  tt,
  search,
  personName,
  updating,
  picked,
  onPick,
  onSearch,
  defaultRange = null,
}: {
  t: LogsStrings;
  tr: ResultsStrings;
  tt: TableStrings;
  search: LogsSearch;
  /** The chosen person's name, when a row gave it. */
  personName: string | null;
  updating: boolean;
  picked: PickedTest | null;
  onPick: (picked: PickedTest | null) => void;
  onSearch: (next: LogsSearch) => void;
  /** The days the server chose when none are set (activity and errors). */
  defaultRange?: { from: string; to: string } | null;
}) {
  const tab = tabOf(search);
  const set = (patch: Parameters<typeof withLogFilters>[1]) =>
    onSearch(withLogFilters(search, patch));
  const types = typesFor(tab);
  const person = personName ?? t.filters.chosenPerson;
  return (
    <FilterBar
      t={tt}
      label={tt.filters}
      canReset={activeLogFilters(search).length > 0}
      onReset={() => onSearch(resetLogFilters(search))}
      updating={updating}
    >
      <SearchFilter
        id="asm-log-q"
        label={tab === "reports" ? t.filters.searchReportsLabel : t.filters.searchLabel}
        placeholder={t.filters.searchPlaceholder}
        value={search.q}
        onChange={(q) => set({ q })}
      />
      <TestPicker
        t={tr}
        value={search.test}
        picked={picked}
        onPick={onPick}
        onChange={(test) => set({ test })}
      />
      {types.length > 0 ? (
        <SelectFilter
          id="asm-log-type"
          label={t.filters.type}
          value={search.type}
          allLabel={t.filters.anyType}
          options={types.map((type) => ({ value: type, label: t.events[type] ?? type }))}
          onChange={(type) => set({ type })}
          className="w-52"
        />
      ) : (
        <SelectFilter
          id="asm-log-status"
          label={t.filters.status}
          value={search.status}
          allLabel={t.filters.anyStatus}
          options={(["open", "looking", "resolved"] as const).map((status) => ({
            value: status,
            label: t.statuses[status],
          }))}
          onChange={(status) => set({ status: isReportStatus(status) ? status : undefined })}
          className="w-44"
        />
      )}
      <DateRangeFilter
        t={tt}
        idPrefix="asm-log"
        fromLabel={t.filters.from}
        toLabel={t.filters.to}
        from={search.from ?? defaultRange?.from}
        to={search.to ?? defaultRange?.to}
        onChange={(range) => set({ from: range.from, to: range.to })}
      />
      {defaultRange && !search.from && !search.to ? (
        <p className="asm-log-default-range" role="note">
          {t.filters.defaultRange}
        </p>
      ) : null}
      {tab === "errors" ? (
        <label className="asm-log-switch" htmlFor="asm-log-grouped">
          <Switch
            id="asm-log-grouped"
            checked={!search.flat}
            onCheckedChange={(on) =>
              onSearch({ ...search, flat: on ? undefined : true, page: undefined })
            }
          />
          {t.filters.grouped}
        </label>
      ) : null}
      {search.person || search.attempt ? (
        <div className="asm-log-chips">
          {search.person ? (
            <Chip
              text={t.filters.person(person)}
              remove={t.filters.removeFilter(t.filters.person(person))}
              onRemove={() => set({ person: undefined })}
            />
          ) : null}
          {search.attempt ? (
            <Chip
              text={t.filters.attempt}
              remove={t.filters.removeFilter(t.filters.attempt)}
              onRemove={() => set({ attempt: undefined })}
            />
          ) : null}
        </div>
      ) : null}
    </FilterBar>
  );
}

function Chip({ text, remove, onRemove }: { text: string; remove: string; onRemove: () => void }) {
  return (
    <span className="asm-log-chip">
      <span dir="auto">{text}</span>
      <button type="button" aria-label={remove} onClick={onRemove}>
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </span>
  );
}
