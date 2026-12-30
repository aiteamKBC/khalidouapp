// Settings, Tests by team: the same rules as Assignments, grouped by the teams
// they name. Every change goes through the rule editor; there is no separate save.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import type { SettingsStrings } from "../../i18n/questionnaires-settings-en";
import { rulesByTeam, teamsAudience, type Rule } from "../../model/assignments";
import { useAudienceOptions, useRules } from "../../queries/assignments";
import { LoadError } from "../questionnaires/assign/states";
import { useAssignStrings } from "../questionnaires/assign/strings";
import { Empty } from "./AdminParts";
import { RuleEditorDialog } from "./RuleEditor";

const LIMIT = 100;
type Strings = SettingsStrings["byTeam"];

export function RulesByTeam({ s }: { s: Strings }) {
  const { t } = useAssignStrings();
  const rules = useRules({
    status: "",
    delivery: "",
    instrument_id: "",
    source: "",
    search: "",
    page: 1,
    page_size: LIMIT,
  });
  const options = useAudienceOptions();
  const [editing, setEditing] = useState<{ rule?: Rule; teamId?: string } | null>(null);
  const failed = rules.isError ? rules : options.isError ? options : null;
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">{s.title}</h2>
          <p className="text-xs text-muted-foreground">
            {s.intro}{" "}
            <Link to="/assessments/assignments" className="underline underline-offset-4">
              {s.link}
            </Link>
          </p>
        </div>
      </div>
      {rules.isPending || options.isPending ? (
        <p role="status" className="p-5 text-sm text-muted-foreground">
          {s.loading}
        </p>
      ) : failed && (!rules.data || !options.data) ? (
        <div className="p-4">
          <LoadError
            t={t}
            error={failed.error}
            subject={s.subject}
            retry={() => void failed.refetch()}
          />
        </div>
      ) : rules.data && options.data ? (
        <Overview
          s={s}
          rules={rules.data.items.filter((rule) => rule.status !== "ended")}
          total={rules.data.total}
          teams={options.data.teams}
          edit={setEditing}
        />
      ) : null}
      {editing ? (
        <RuleEditorDialog
          rule={editing.rule}
          presetAudience={editing.teamId ? teamsAudience([editing.teamId]) : undefined}
          close={() => setEditing(null)}
        />
      ) : null}
    </Card>
  );
}

function Overview({
  s,
  rules,
  total,
  teams,
  edit,
}: {
  s: Strings;
  rules: Rule[];
  total: number;
  teams: { id: string; name: string }[];
  edit: (target: { rule?: Rule; teamId?: string }) => void;
}) {
  const grouped = rulesByTeam(rules, teams);
  if (teams.length === 0)
    return (
      <div className="p-4">
        <Empty title={s.noTeams}>{s.noTeamsHint}</Empty>
      </div>
    );
  return (
    <>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-48">{s.team}</TableHead>
              <TableHead>{s.tests}</TableHead>
              <TableHead className="text-end">
                <span className="sr-only">{s.add}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {grouped.everyone.length > 0 ? (
              <TableRow>
                <TableCell className="font-medium">{s.everyone}</TableCell>
                <TableCell>
                  <Chips s={s} rules={grouped.everyone} edit={edit} />
                </TableCell>
                <TableCell />
              </TableRow>
            ) : null}
            {grouped.teams.map(({ team, rules: teamRules }) => (
              <TableRow key={team.id}>
                <TableCell className="font-medium">{team.name}</TableCell>
                <TableCell>
                  {teamRules.length === 0 ? (
                    <span className="text-sm text-muted-foreground">{s.none}</span>
                  ) : (
                    <Chips s={s} rules={teamRules} edit={edit} />
                  )}
                </TableCell>
                <TableCell className="text-end">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={s.addFor(team.name)}
                    onClick={() => edit({ teamId: team.id })}
                  >
                    <Plus className="h-4 w-4" /> {s.add}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {grouped.other.length > 0 ? (
              <TableRow>
                <TableCell className="font-medium">
                  {s.other}
                  <div className="text-xs font-normal text-muted-foreground">{s.otherHint}</div>
                </TableCell>
                <TableCell>
                  <Chips s={s} rules={grouped.other} edit={edit} />
                </TableCell>
                <TableCell />
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      {total > LIMIT ? (
        <p className="px-5 py-3 text-xs text-muted-foreground">{s.first(LIMIT, total)}</p>
      ) : null}
    </>
  );
}

function Chips({
  s,
  rules,
  edit,
}: {
  s: Strings;
  rules: Rule[];
  edit: (target: { rule: Rule }) => void;
}) {
  return (
    <ul className="asm-chips">
      {rules.map((rule) => (
        <li key={rule.id}>
          <button
            type="button"
            className="asm-test-chip"
            data-status={rule.status}
            title={`${rule.instrument.title}: ${rule.audience_phrase}`}
            aria-label={
              rule.schedule
                ? s.inSchedule(rule.instrument.title, rule.instrument.code, rule.schedule.name)
                : s.editWho(rule.instrument.title, rule.instrument.code, s.delivery[rule.delivery])
            }
            onClick={() => edit({ rule })}
            disabled={!rule.can_edit}
          >
            {rule.instrument.code}
            <small>
              {rule.schedule?.name ?? s.delivery[rule.delivery]}
              {rule.status !== "active" ? `, ${s.status[rule.status]}` : ""}
            </small>
          </button>
        </li>
      ))}
    </ul>
  );
}
