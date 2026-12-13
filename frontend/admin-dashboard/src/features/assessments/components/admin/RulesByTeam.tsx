// Access & tests by team: the same rules as Assignments, grouped by the teams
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
import {
  DELIVERY_TEXT,
  RULE_STATUS_TEXT,
  rulesByTeam,
  teamsAudience,
  type Rule,
} from "../../model/assignments";
import { useAudienceOptions, useRules } from "../../queries/assignments";
import { Empty, ErrorNote } from "./AdminParts";
import { RuleEditorDialog } from "./RuleEditor";

const LIMIT = 100;

export function RulesByTeam() {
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
          <h2 className="text-sm font-semibold">Tests by team</h2>
          <p className="text-xs text-muted-foreground">
            Which tests reach each team, and how. Open a test to change who gets it; the full list
            with counts is in{" "}
            <Link to="/assessments/assignments" className="underline underline-offset-4">
              Assignments
            </Link>
            .
          </p>
        </div>
      </div>
      {rules.isPending || options.isPending ? (
        <p role="status" className="p-5 text-sm text-muted-foreground">
          Loading tests by team…
        </p>
      ) : failed && (!rules.data || !options.data) ? (
        <div className="p-4">
          <ErrorNote
            error={failed.error}
            subject="tests by team"
            retry={() => void failed.refetch()}
          />
        </div>
      ) : rules.data && options.data ? (
        <Overview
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
  rules,
  total,
  teams,
  edit,
}: {
  rules: Rule[];
  total: number;
  teams: { id: string; name: string }[];
  edit: (target: { rule?: Rule; teamId?: string }) => void;
}) {
  const grouped = rulesByTeam(rules, teams);
  if (teams.length === 0)
    return (
      <div className="p-4">
        <Empty title="No teams yet">Create teams in Teams first.</Empty>
      </div>
    );
  return (
    <>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-48">Team</TableHead>
              <TableHead>Tests</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">Add</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {grouped.everyone.length > 0 ? (
              <TableRow>
                <TableCell className="font-medium">Everyone</TableCell>
                <TableCell>
                  <Chips rules={grouped.everyone} edit={edit} />
                </TableCell>
                <TableCell />
              </TableRow>
            ) : null}
            {grouped.teams.map(({ team, rules: teamRules }) => (
              <TableRow key={team.id}>
                <TableCell className="font-medium">{team.name}</TableCell>
                <TableCell>
                  {teamRules.length === 0 ? (
                    <span className="text-sm text-muted-foreground">No tests</span>
                  ) : (
                    <Chips rules={teamRules} edit={edit} />
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Add a test for ${team.name}`}
                    onClick={() => edit({ teamId: team.id })}
                  >
                    <Plus className="h-4 w-4" /> Add
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {grouped.other.length > 0 ? (
              <TableRow>
                <TableCell className="font-medium">
                  Other audiences
                  <div className="text-xs font-normal text-muted-foreground">
                    Named people, job titles and other conditions
                  </div>
                </TableCell>
                <TableCell>
                  <Chips rules={grouped.other} edit={edit} />
                </TableCell>
                <TableCell />
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      {total > LIMIT ? (
        <p className="px-5 py-3 text-xs text-muted-foreground">
          Showing the first {LIMIT} of {total} rules. See every one in Assignments.
        </p>
      ) : null}
    </>
  );
}

function Chips({ rules, edit }: { rules: Rule[]; edit: (target: { rule: Rule }) => void }) {
  return (
    <ul className="asm-chips">
      {rules.map((rule) => (
        <li key={rule.id}>
          <button
            type="button"
            className="asm-test-chip"
            data-status={rule.status}
            title={`${rule.instrument.title}: ${rule.audience_phrase}`}
            aria-label={`${rule.instrument.title} (${rule.instrument.code}), ${DELIVERY_TEXT[rule.delivery].toLowerCase()}. Edit who gets it`}
            onClick={() => edit({ rule })}
            disabled={!rule.can_edit}
          >
            {rule.instrument.code}
            <small>
              {DELIVERY_TEXT[rule.delivery]}
              {rule.status !== "active" ? `, ${RULE_STATUS_TEXT[rule.status].toLowerCase()}` : ""}
            </small>
          </button>
        </li>
      ))}
    </ul>
  );
}
