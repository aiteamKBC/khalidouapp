// Team page, "Tests": the tests that reach this team and why
// (GET /assessments/teams/{id}/tests). Mounted only while the tab is open.
import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ClipboardList, Plus } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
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
  canAssignTests,
  teamsAudience,
  timingPhrase,
  type Rule,
} from "../../model/assignments";
import { useAssessmentAccess } from "../../queries/access";
import { useTeamTests } from "../../queries/assignments";
import { Empty, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { RuleActionsMenu, RuleStatusBadge } from "./assignments-ui";
import { AssignTestsDialog } from "./AssignTestsDialog";
import { RuleEditorDialog } from "./RuleEditor";
import "./assessments-admin.css";

export function TeamTestsPanel({ teamId, teamName }: { teamId: string; teamName: string }) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const tests = useTeamTests(teamId);
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const [assigning, setAssigning] = useState(false);
  const canAssign =
    canAssignTests(access) && (access?.is_hr || access?.leader_team_ids.includes(teamId));
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{tx("Tests for this team")}</h2>
          <p className="text-sm text-muted-foreground">
            {tx("Tests that reach members of")} {teamName}
            {tx(", how they get them and why.")}
          </p>
        </div>
        {canAssign ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" /> {tx("Add a test for this team")}
            </Button>
            <Button size="sm" onClick={() => setAssigning(true)}>
              <ClipboardList className="h-4 w-4" /> {tx("Assign tests")}
            </Button>
          </div>
        ) : null}
      </div>
      <Card className="p-0">
        <QueryState query={tests} subject={tx("this team's tests")}>
          {(items) =>
            items.length === 0 ? (
              <div className="p-4">
                <Empty title={tx("No tests reach this team yet")}>
                  {canAssign
                    ? tx("Add one, or open a test in the bank and add an audience.")
                    : null}
                </Empty>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{tx("Test")}</TableHead>
                      <TableHead>{tx("Why")}</TableHead>
                      <TableHead>{tx("How")}</TableHead>
                      <TableHead>{tx("When")}</TableHead>
                      <TableHead className="text-right">{tx("Members reached")}</TableHead>
                      <TableHead>{tx("Status")}</TableHead>
                      <TableHead className="text-right">
                        <span className="sr-only">{tx("Actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map(({ rule, reason, members_reached }) => (
                      <TableRow key={rule.id}>
                        <TableCell>
                          <Link
                            to="/assessments/bank/$instrumentId"
                            params={{ instrumentId: rule.instrument.id }}
                            className="font-medium hover:underline"
                          >
                            {rule.instrument.title}
                          </Link>
                          <div className="text-xs text-muted-foreground">
                            {rule.instrument.code}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-xs text-sm">{reason}</TableCell>
                        <TableCell className="text-sm">
                          {tx.label(DELIVERY_TEXT[rule.delivery])}
                        </TableCell>
                        <TableCell className="max-w-xs text-sm">
                          {timingPhrase(rule, formatDay)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{members_reached}</TableCell>
                        <TableCell>
                          <RuleStatusBadge rule={rule} />
                        </TableCell>
                        <TableCell className="text-right">
                          <RuleActionsMenu rule={rule} onEdit={setEditing} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          }
        </QueryState>
      </Card>
      {assigning ? (
        <AssignTestsDialog target={{ teamId }} who={teamName} close={() => setAssigning(false)} />
      ) : null}
      {editing ? (
        <RuleEditorDialog
          rule={editing === "new" ? undefined : editing}
          presetAudience={editing === "new" ? teamsAudience([teamId]) : undefined}
          close={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
