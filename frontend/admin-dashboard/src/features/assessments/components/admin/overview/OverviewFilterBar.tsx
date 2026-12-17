// One filter row for the whole page. Values live in the URL (route
// validateSearch); this only edits them. Team options are the teams this admin
// may see; the person type is offered to HR only (leaders never see candidates).
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/admin/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { DateInput } from "@/components/ui/date-input";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  MAX_PERIOD_DAYS,
  PRESETS,
  activePreset,
  clampRange,
  hasActiveFilters,
  rangeLimits,
  withPreset,
  type OverviewFilters,
  type OverviewSearch,
} from "../../../model/overview";
import { useTeamOptions } from "../../../queries/admin-common";
import { Field } from "../AdminParts";

const ALL = "all";

export function OverviewFilterBar({
  t,
  search,
  filters,
  period,
  canSeeCandidates,
  updating,
  onChange,
}: {
  t: OverviewStrings;
  search: OverviewSearch;
  filters: OverviewFilters;
  /** The period on screen (URL dates or the server's default); null before the first answer. */
  period: { from: string; to: string } | null;
  canSeeCandidates: boolean;
  updating: boolean;
  onChange: (next: OverviewSearch) => void;
}) {
  const teams = useTeamOptions();
  const from = period?.from ?? "";
  const to = period?.to ?? "";
  const limits = from && to ? rangeLimits(from, to) : null;
  const setRange = (changed: "from" | "to", value: string) => {
    // A cleared end goes back to the server's default period. Otherwise both
    // ends travel together, kept in order and at most MAX_PERIOD_DAYS apart.
    if (!value) return onChange({ ...search, from: undefined, to: undefined });
    const next =
      changed === "from"
        ? clampRange(value, to || value, "from")
        : clampRange(from || value, value, "to");
    // Explicit dates replace a preset (they would win over it anyway).
    onChange({ ...search, range: undefined, ...next });
  };
  const pressed = activePreset(search);
  return (
    <section className="asm-ov-filters" aria-label={t.filters.label}>
      <span id="asm-ov-range-hint" className="sr-only">
        {t.filters.maxRange(MAX_PERIOD_DAYS)}
      </span>
      <div className="grid gap-1.5">
        <span id="asm-ov-period-label" className="text-xs font-medium text-muted-foreground">
          {t.filters.period}
        </span>
        <div className="asm-ov-presets" role="group" aria-labelledby="asm-ov-period-label">
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={pressed === preset}
              aria-label={t.filters.presets[preset]}
              onClick={() => onChange(withPreset(search, preset))}
            >
              {t.filters.presetsShort[preset]}
            </button>
          ))}
        </div>
      </div>
      {/* Day/month/year in both languages (a native date field follows the browser's locale). */}
      <Field label={t.filters.from} htmlFor="asm-ov-from">
        <div className="asm-ov-date" dir="ltr">
          <DateInput
            id="asm-ov-from"
            value={from}
            aria-describedby="asm-ov-range-hint"
            min={limits?.fromMin}
            max={limits?.fromMax}
            onChange={(event) => setRange("from", event.target.value)}
          />
        </div>
      </Field>
      <Field label={t.filters.to} htmlFor="asm-ov-to">
        <div className="asm-ov-date" dir="ltr">
          <DateInput
            id="asm-ov-to"
            value={to}
            aria-describedby="asm-ov-range-hint"
            min={limits?.toMin}
            max={limits?.toMax}
            onChange={(event) => setRange("to", event.target.value)}
          />
        </div>
      </Field>
      <Field
        label={t.filters.team}
        htmlFor="asm-ov-team"
        error={teams.isError ? t.filters.teamsFailed : null}
      >
        <Select
          value={filters.team_id ?? ALL}
          onValueChange={(team) => onChange({ ...search, team: team === ALL ? undefined : team })}
        >
          <SelectTrigger id="asm-ov-team" className="asm-ov-select-team">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.filters.allTeams}</SelectItem>
            {filters.team_id && !teams.data?.some((team) => team.id === filters.team_id) ? (
              // Keeps the chosen team readable while the list loads.
              <SelectItem value={filters.team_id}>{t.filters.team}</SelectItem>
            ) : null}
            {(teams.data ?? []).map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {canSeeCandidates ? (
        <Field label={t.filters.type} htmlFor="asm-ov-type">
          <Select
            value={filters.person_type ?? ALL}
            onValueChange={(type) =>
              onChange({
                ...search,
                type: type === "employee" || type === "candidate" ? type : undefined,
              })
            }
          >
            <SelectTrigger id="asm-ov-type" className="asm-ov-select-type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t.filters.everyone}</SelectItem>
              <SelectItem value="employee">{t.filters.employees}</SelectItem>
              <SelectItem value="candidate">{t.filters.candidates}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      ) : null}
      <div className="asm-ov-filters-end">
        <Button
          variant="ghost"
          size="sm"
          className="h-9"
          aria-label={t.filters.reset}
          onClick={() => onChange({})}
          disabled={!hasActiveFilters(search)}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t.filters.resetShort}
        </Button>
      </div>
      {/* Under the row, so it never takes width from the filters. */}
      <span className="asm-ov-updating" role="status" aria-live="polite">
        {updating ? t.page.updating : ""}
      </span>
    </section>
  );
}
