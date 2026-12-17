// Spec 019 part C: the Results filter row. Every value lives in the URL; the
// table and the export both read the same search.
import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/admin/popover";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import {
  activeResultFilters,
  resetResultFilters,
  withResultFilters,
  type ResultsSearch,
  type ResultsViewer,
} from "../../../model/results-list";
import { FORCED_FILTER, parseSubmitReasonFilter } from "../../../model/exit-rule";
import { usePublishedTests } from "../../../queries/admin-bank";
import { useTeamOptions } from "../../../queries/admin-common";
import { Field } from "../AdminParts";
import { useDebounced } from "../admin-ui";
import { DateRangeFilter, FilterBar, SearchFilter, SelectFilter } from "../table/FilterBar";

export type PickedTest = { id: string; label: string };

export function ResultsFilters({
  t,
  tt,
  search,
  viewer,
  canPickTest,
  updating,
  picked,
  onPick,
  onSearch,
}: {
  t: ResultsStrings;
  tt: TableStrings;
  search: ResultsSearch;
  viewer: ResultsViewer;
  /** HR: the bank lists every published test. */
  canPickTest: boolean;
  updating: boolean;
  /** The chosen test's readable name, kept while the picker searches. */
  picked: PickedTest | null;
  onPick: (picked: PickedTest | null) => void;
  onSearch: (next: ResultsSearch) => void;
}) {
  const teams = useTeamOptions();
  const set = (patch: Parameters<typeof withResultFilters>[1]) =>
    onSearch(withResultFilters(search, patch));
  const teamOptions = (teams.data ?? []).map((team) => ({ value: team.id, label: team.name }));
  if (search.team && !teamOptions.some((option) => option.value === search.team))
    teamOptions.unshift({ value: search.team, label: t.filters.chosenTeam });
  return (
    <FilterBar
      t={tt}
      label={tt.filters}
      canReset={activeResultFilters(search, viewer).length > 0}
      onReset={() => onSearch(resetResultFilters(search))}
      updating={updating}
    >
      <SearchFilter
        id="asm-res-q"
        label={t.filters.searchLabel}
        placeholder={t.filters.searchPlaceholder}
        value={search.q}
        onChange={(q) => set({ q })}
      />
      <SelectFilter
        id="asm-res-team"
        label={t.filters.team}
        value={search.team}
        allLabel={t.filters.allTeams}
        options={teamOptions}
        onChange={(team) => set({ team })}
        error={teams.isError ? t.filters.teamsFailed : null}
        className="w-48"
      />
      {/* A leader's bank lists only the tests he wrote, so it can't offer the
          tests his teams took: the picker is HR's. A test in the URL still filters. */}
      {canPickTest ? (
        <TestPicker
          t={t}
          value={search.test}
          picked={picked}
          onPick={onPick}
          onChange={(test) => set({ test })}
        />
      ) : null}
      {viewer.canSeeCandidates ? (
        <SelectFilter
          id="asm-res-type"
          label={t.filters.type}
          value={search.type}
          allLabel={t.filters.everyone}
          options={[
            { value: "employee", label: t.filters.employees },
            { value: "candidate", label: t.filters.candidates },
          ]}
          onChange={(type) =>
            set({ type: type === "employee" || type === "candidate" ? type : undefined })
          }
          className="w-40"
        />
      ) : null}
      <SelectFilter
        id="asm-res-outcome"
        label={t.filters.outcome}
        value={search.outcome}
        allLabel={t.filters.anyOutcome}
        options={[
          { value: "pass", label: t.filters.passed },
          { value: "not_yet", label: t.filters.notYet },
        ]}
        onChange={(outcome) =>
          set({ outcome: outcome === "pass" || outcome === "not_yet" ? outcome : undefined })
        }
        className="w-40"
      />
      <SelectFilter
        id="asm-res-state"
        label={t.filters.state}
        value={search.state}
        allLabel={t.filters.anyState}
        options={[
          { value: "released", label: t.filters.released },
          { value: "awaiting_marking", label: t.filters.awaitingMarking },
          { value: "held_for_review", label: t.filters.heldForReview },
        ]}
        onChange={(state) =>
          set({
            state:
              state === "released" || state === "awaiting_marking" || state === "held_for_review"
                ? state
                : undefined,
          })
        }
        className="w-48"
      />
      <SelectFilter
        id="asm-res-reason"
        label={t.filters.submitReason}
        value={search.submit_reason}
        allLabel={t.filters.anySubmission}
        options={[{ value: FORCED_FILTER, label: t.filters.forced }]}
        onChange={(reason) => set({ submit_reason: parseSubmitReasonFilter(reason) })}
        className="w-44"
      />
      <DateRangeFilter
        t={tt}
        idPrefix="asm-res"
        fromLabel={t.filters.from}
        toLabel={t.filters.to}
        from={search.from}
        to={search.to}
        onChange={(range) => set({ from: range.from, to: range.to })}
      />
    </FilterBar>
  );
}

/**
 * One searchable test dropdown (HR). The bank is paged, so typing searches the
 * server by title or code (300 ms after the last key) instead of filtering one
 * page; the list is fetched only while the dropdown is open. The trigger is a
 * combobox; inside, cmdk gives the input role=combobox with
 * aria-activedescendant over a listbox, so arrows, Enter and Esc work.
 */
export function TestPicker({
  t,
  value,
  picked,
  onPick,
  onChange,
}: {
  t: ResultsStrings;
  value: string | undefined;
  picked: PickedTest | null;
  onPick: (picked: PickedTest | null) => void;
  onChange: (value: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const settled = useDebounced(text, 300);
  const tests = usePublishedTests("", open, settled.trim());
  const options = (tests.data?.data ?? []).filter((test) => test.kind !== "staff_survey");
  const more = (tests.data?.meta?.total ?? 0) > (tests.data?.data?.length ?? 0);
  const label = value
    ? picked?.id === value
      ? picked.label
      : t.filters.chosenTest
    : t.filters.allTests;
  const rtl = t.lang === "ar";
  const choose = (next: PickedTest | null) => {
    onPick(next);
    onChange(next?.id);
    setOpen(false);
    setText("");
  };
  const note = tests.isError
    ? t.filters.testsFailed
    : tests.isPending
      ? t.filters.testsLoading
      : options.length === 0
        ? t.filters.noTestMatch
        : more
          ? t.filters.moreTests(options.length)
          : "";
  return (
    <Field label={t.filters.test} htmlFor="asm-res-test">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id="asm-res-test"
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            className="asm-fb-combo"
            title={label}
          >
            <span className="asm-dt-trunc">{label}</span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="asm-fb-combo-pop w-80 p-0"
          align="start"
          dir={rtl ? "rtl" : "ltr"}
          lang={t.lang}
        >
          {/* No cmdk label: it would name the search box "Test" like the trigger. */}
          <Command shouldFilter={false}>
            <CommandInput
              value={text}
              onValueChange={setText}
              placeholder={t.filters.testSearch}
              aria-label={t.filters.testSearchLabel}
            />
            <CommandList id="asm-res-test-list" className="max-h-72">
              <CommandGroup>
                <CommandItem value="__all__" onSelect={() => choose(null)}>
                  <Check
                    className="h-4 w-4"
                    style={{ opacity: value ? 0 : 1 }}
                    aria-hidden="true"
                  />
                  {t.filters.allTests}
                </CommandItem>
                {options.map((test) => {
                  const item = { id: test.instrument_id, label: `${test.title} (${test.code})` };
                  return (
                    <CommandItem
                      key={test.instrument_id}
                      value={test.instrument_id}
                      onSelect={() => choose(item)}
                    >
                      <Check
                        className="h-4 w-4"
                        style={{ opacity: value === test.instrument_id ? 1 : 0 }}
                        aria-hidden="true"
                      />
                      <span className="asm-dt-trunc">{test.title}</span>
                      <bdi dir="ltr" className="asm-dt-code">
                        {test.code}
                      </bdi>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
            {note ? (
              <p
                className="asm-fb-note asm-fb-combo-note"
                role="status"
                data-tone={tests.isError ? "bad" : undefined}
              >
                {note}
              </p>
            ) : null}
          </Command>
        </PopoverContent>
      </Popover>
    </Field>
  );
}
