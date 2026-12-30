// Everyone (HR only), teams, or named people: the audience of a schedule and
// of an assignment made from the test bank. A leader gets only their own teams.
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { AudienceDraft } from "../../../model/schedules";
import { useAssessmentAccess } from "../../../queries/access";
import { useTeamOptions } from "../../../queries/admin-common";
import { PeoplePicker } from "./PeoplePicker";
import { useAssignStrings } from "./strings";

export function AudiencePicker({
  value,
  onChange,
}: {
  value: AudienceDraft;
  onChange: (next: Partial<AudienceDraft>) => void;
}) {
  const { t } = useAssignStrings();
  const s = t.who;
  const isHr = Boolean(useAssessmentAccess().data?.is_hr);
  const teams = useTeamOptions();
  const choices = (
    isHr ? ["everyone", "teams", "people"] : ["teams", "people"]
  ) as AudienceDraft["who"][];
  return (
    <fieldset className="grid gap-3">
      <legend className="qs-legend">{s.label}</legend>
      <RadioGroup
        dir={t.dir}
        className="flex flex-wrap gap-x-5 gap-y-2"
        aria-label={s.label}
        value={value.who}
        onValueChange={(who) => onChange({ who: who as AudienceDraft["who"] })}
      >
        {choices.map((who) => (
          <label key={who} className="flex items-center gap-2 text-sm">
            <RadioGroupItem value={who} aria-label={s[who]} /> {s[who]}
          </label>
        ))}
      </RadioGroup>
      {value.who === "everyone" ? (
        <p className="text-xs text-muted-foreground">{s.everyoneHint}</p>
      ) : value.who === "people" ? (
        <PeoplePicker
          t={t}
          ids={value.employeeIds}
          onChange={(employeeIds) => onChange({ employeeIds })}
        />
      ) : teams.isError ? (
        <p className="text-sm text-destructive">
          {s.teamsFailed}{" "}
          <button type="button" className="underline" onClick={() => void teams.refetch()}>
            {t.tryAgain}
          </button>
        </p>
      ) : teams.isPending ? (
        <p className="text-sm text-muted-foreground">{t.loading}</p>
      ) : teams.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{s.teamsEmpty}</p>
      ) : (
        <div role="group" aria-label={s.teams} className="asm-checks">
          {teams.data.map((team) => (
            <label key={team.id}>
              <Checkbox
                checked={value.teamIds.includes(team.id)}
                onCheckedChange={(checked) =>
                  onChange({
                    teamIds: checked
                      ? [...value.teamIds, team.id]
                      : value.teamIds.filter((id) => id !== team.id),
                  })
                }
              />
              {team.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
