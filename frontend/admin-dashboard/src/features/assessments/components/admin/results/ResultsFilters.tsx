// Spec 019 part C: the Results filter row. Every value lives in the URL; the
// table and the export both read the same search.
import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import type { ResultsStrings } from "../../../i18n/admin-results-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import {
  activeResultFilters,
  resetResultFilters,
  withResultFilters,
  type ResultsSearch,
  type ResultsViewer,
} from "../../../model/results-list";
import { usePublishedTests } from "../../../queries/admin-bank";
import { useTeamOptions } from "../../../queries/admin-common";
import { Field } from "../AdminParts";
import { useDebounced } from "../admin-ui";
import { ALL, DateRangeFilter, FilterBar, SearchFilter, SelectFilter } from "../table/FilterBar";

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
 * The bank is paged, so the test picker searches the server (title or code)
 * instead of listing one page; the chosen test's name is kept while searching.
 * (Moved from the 018 export-only filter row.)
 */
function TestPicker({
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
  const [text, setText] = useState("");
  const settled = useDebounced(text, 300);
  const tests = usePublishedTests("", true, settled);
  const options = (tests.data?.data ?? []).filter((test) => test.kind !== "staff_survey");
  const more = (tests.data?.meta?.total ?? 0) > (tests.data?.data?.length ?? 0);
  const chosenLabel =
    value && picked?.id === value ? picked.label : value ? t.filters.chosenTest : undefined;
  const chosenListed = value ? options.some((test) => test.instrument_id === value) : true;
  return (
    <div className="asm-fb-test">
      <Field label={t.filters.findTest} htmlFor="asm-res-test-search">
        <Input
          id="asm-res-test-search"
          type="search"
          className="w-36"
          placeholder={t.filters.findTestPlaceholder}
          value={text}
          autoComplete="off"
          aria-describedby="asm-res-test-note"
          onChange={(event) => setText(event.target.value)}
        />
      </Field>
      <Field label={t.filters.test} htmlFor="asm-res-test">
        <Select
          value={value ?? ALL}
          onValueChange={(next) => {
            const row = options.find((test) => test.instrument_id === next);
            onPick(row ? { id: row.instrument_id, label: `${row.title} (${row.code})` } : null);
            onChange(next === ALL ? undefined : next);
          }}
        >
          <SelectTrigger id="asm-res-test" className="w-56">
            <SelectValue
              placeholder={tests.isPending ? t.filters.testsLoading : t.filters.allTests}
            >
              {value ? chosenLabel : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.filters.allTests}</SelectItem>
            {value && !chosenListed ? <SelectItem value={value}>{chosenLabel}</SelectItem> : null}
            {options.map((test) => (
              <SelectItem key={test.instrument_id} value={test.instrument_id}>
                {test.title} ({test.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <span
        id="asm-res-test-note"
        className="asm-fb-note"
        data-tone={tests.isError ? "bad" : undefined}
      >
        {tests.isError
          ? t.filters.testsFailed
          : tests.isPending
            ? ""
            : options.length === 0
              ? t.filters.noTestMatch
              : more
                ? t.filters.moreTests(options.length)
                : ""}
      </span>
    </div>
  );
}
