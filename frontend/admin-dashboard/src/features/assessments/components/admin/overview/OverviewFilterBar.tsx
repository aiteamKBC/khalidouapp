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
import { Input } from "@/components/ui/input";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  companyToday,
  hasActiveFilters,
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
  canSeeCandidates,
  updating,
  onChange,
}: {
  t: OverviewStrings;
  search: OverviewSearch;
  filters: OverviewFilters;
  canSeeCandidates: boolean;
  updating: boolean;
  onChange: (next: OverviewSearch) => void;
}) {
  const teams = useTeamOptions();
  const today = companyToday();
  const setRange = (from: string, to: string) => {
    // Both ends travel together. A cleared end falls back to the default period;
    // a start after the end moves the end to the start.
    if (!from || !to) onChange({ ...search, from: undefined, to: undefined });
    else onChange({ ...search, from, to: from > to ? from : to });
  };
  return (
    <section className="asm-ov-filters" aria-label={t.filters.label}>
      <Field label={t.filters.from} htmlFor="asm-ov-from">
        <Input
          id="asm-ov-from"
          type="date"
          className="w-40"
          value={filters.date_from}
          max={filters.date_to}
          onChange={(event) => setRange(event.target.value, filters.date_to)}
        />
      </Field>
      <Field label={t.filters.to} htmlFor="asm-ov-to">
        <Input
          id="asm-ov-to"
          type="date"
          className="w-40"
          value={filters.date_to}
          min={filters.date_from}
          max={today}
          onChange={(event) => setRange(filters.date_from, event.target.value)}
        />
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
          <SelectTrigger id="asm-ov-team" className="w-48">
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
            <SelectTrigger id="asm-ov-type" className="w-40">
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
          variant="outline"
          size="sm"
          onClick={() => onChange({})}
          disabled={!hasActiveFilters(search)}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t.filters.reset}
        </Button>
        <span className="asm-ov-updating" role="status" aria-live="polite">
          {updating ? t.page.updating : ""}
        </span>
      </div>
    </section>
  );
}
