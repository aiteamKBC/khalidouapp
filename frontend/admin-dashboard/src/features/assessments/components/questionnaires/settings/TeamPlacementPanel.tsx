// Each person counts in one team. The people with several teams, none, or no
// choice yet, and one step for everybody who is in a single team.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import type { SettingsStrings } from "../../../i18n/questionnaires-settings-en";
import {
  singleTeamCount,
  sortPlacement,
  type PlacementIssue,
  type PlacementRow,
  type TeamPlacement,
} from "../../../model/questionnaire-settings";
import { useTeamPlacement, useTeamPlacementActions } from "../../../queries/questionnaire-settings";
import { Badge, Empty } from "../../admin/AdminParts";
import { LoadState } from "../assign/states";
import { failureText, useAssignStrings } from "../assign/strings";

const FIRST = 50;
const ALL = "all";
const ISSUES: PlacementIssue[] = ["several_teams", "no_team", "no_primary"];

export function TeamPlacementPanel({ s }: { s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const placement = useTeamPlacement();
  return (
    <LoadState t={t} query={placement} subject={s.placement.subject}>
      {(data) => <Placement data={data} s={s} />}
    </LoadState>
  );
}

function Placement({ data, s }: { data: TeamPlacement; s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const p = s.placement;
  const { set, applySingle } = useTeamPlacementActions();
  const [issue, setIssue] = useState<PlacementIssue | typeof ALL>(ALL);
  const [all, setAll] = useState(false);
  const rows = sortPlacement(data.items).filter((row) => issue === ALL || row.issue === issue);
  const shown = all ? rows : rows.slice(0, FIRST);
  const single = singleTeamCount(data.items);
  const share = data.total > 0 ? (data.set_count / data.total) * 100 : 100;
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{p.title}</h2>
          <p className="text-xs text-muted-foreground">{p.hint}</p>
          <p className="mt-2 text-sm">{p.progress(data.set_count, data.total)}</p>
          <span className="asm-bar" aria-hidden="true">
            <span style={{ width: `${share}%` }} />
          </span>
        </div>
        {single > 0 ? (
          <Button
            loading={applySingle.isPending}
            disabled={applySingle.isPending}
            onClick={() =>
              applySingle.mutate(undefined, {
                onSuccess: (result) => toast.success(p.applied(result.updated)),
                onError: (error) => toast.error(failureText(t, error, p.applyFailed)),
              })
            }
          >
            {p.applySingle(single)}
          </Button>
        ) : null}
      </div>
      {data.items.length === 0 ? (
        <div className="p-4">
          <Empty title={p.done}>{p.doneHint}</Empty>
        </div>
      ) : (
        <>
          <div className="px-5 py-3">
            <Select
              dir={t.dir}
              value={issue}
              onValueChange={(value) => setIssue(value as PlacementIssue | typeof ALL)}
            >
              <SelectTrigger aria-label={p.filter} className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent dir={t.dir}>
                {[ALL, ...ISSUES].map((value) => (
                  <SelectItem key={value} value={value}>
                    {value === ALL ? p.all : p.issues[value as PlacementIssue]} (
                    {data.items.filter((row) => value === ALL || row.issue === value).length})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{p.person}</TableHead>
                <TableHead>{p.issue}</TableHead>
                <TableHead>{p.now}</TableHead>
                <TableHead>{p.team}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => (
                <TableRow key={row.employee_id}>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell>
                    <Badge
                      status={row.issue === "no_primary" ? "inactive" : "pending"}
                      label={p.issues[row.issue]}
                    />
                  </TableCell>
                  <TableCell className="text-sm">{row.effective_team?.name ?? p.noTeam}</TableCell>
                  <TableCell>
                    <SetTeam
                      row={row}
                      s={s}
                      busy={set.isPending && set.variables?.employeeId === row.employee_id}
                      save={(teamId) =>
                        set.mutate(
                          { employeeId: row.employee_id, teamId },
                          {
                            onSuccess: () =>
                              toast.success(
                                p.setDone(
                                  row.name,
                                  row.teams.find((team) => team.id === teamId)?.name ?? "",
                                ),
                              ),
                            onError: (error) => toast.error(failureText(t, error, p.setFailed)),
                          },
                        )
                      }
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {rows.length > shown.length ? (
            <div className="flex items-center gap-3 px-5 py-3 text-xs text-muted-foreground">
              {p.more(shown.length, rows.length)}
              <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
                {p.showAll}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}

function SetTeam({
  row,
  s,
  busy,
  save,
}: {
  row: PlacementRow;
  s: SettingsStrings;
  busy: boolean;
  save: (teamId: string) => void;
}) {
  const { t } = useAssignStrings();
  const p = s.placement;
  const [teamId, setTeamId] = useState(row.teams.length === 1 ? row.teams[0].id : "");
  if (row.teams.length === 0)
    return (
      <Link to="/teams" className="text-sm underline underline-offset-4">
        {p.addInTeams}
      </Link>
    );
  return (
    <div className="flex items-center gap-2">
      <Select dir={t.dir} value={teamId} onValueChange={setTeamId}>
        <SelectTrigger aria-label={p.teamFor(row.name)} className="w-48">
          <SelectValue placeholder={p.choose} />
        </SelectTrigger>
        <SelectContent dir={t.dir}>
          {row.teams.map((team) => (
            <SelectItem key={team.id} value={team.id}>
              {team.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        size="sm"
        variant="outline"
        aria-label={p.setFor(row.name)}
        disabled={!teamId || busy}
        loading={busy}
        onClick={() => save(teamId)}
      >
        {p.set}
      </Button>
    </div>
  );
}
