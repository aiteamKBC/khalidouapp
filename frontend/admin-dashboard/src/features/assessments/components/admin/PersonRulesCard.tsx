// Employee profile, Assessments tab: the rules reaching this person, and
// "Assign a test" directly to him (a rule with a people audience).
import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card, CardHeader, CardTitle } from "@/components/admin/card";
import {
  DELIVERY_TEXT,
  canAssignTests,
  stateText,
  timingPhrase,
  type Rule,
} from "../../model/assignments";
import { useAssessmentAccess } from "../../queries/access";
import { usePersonRules } from "../../queries/assignments";
import { Empty, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { RuleActionsMenu, RuleStatusBadge } from "./assignments-ui";
import { AssignTestsDialog } from "./AssignTestsDialog";
import { RuleEditorDialog } from "./RuleEditor";

export function PersonRulesCard({ employeeId, name }: { employeeId: string; name: string }) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const rules = usePersonRules(employeeId);
  const [assigning, setAssigning] = useState(false);
  const [editing, setEditing] = useState<Rule | null>(null);
  const canAssign = canAssignTests(access);
  return (
    <Card className="p-0">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>
            {tx("Tests set for")} {name}
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {access?.is_hr
              ? tx("Every rule that reaches this person, and why.")
              : tx("Rules of your tests that reach this person.")}
          </p>
        </div>
        {canAssign ? (
          <Button size="sm" onClick={() => setAssigning(true)}>
            <Plus className="h-4 w-4" /> {tx("Assign a test")}
          </Button>
        ) : null}
      </CardHeader>
      <div className="px-4 pb-4">
        <QueryState query={rules} subject={tx("tests set for this person")}>
          {(items) =>
            items.length === 0 ? (
              <Empty title={tx("No rule reaches this person yet")}>
                {canAssign ? tx("Use “Assign a test” to give one or more directly.") : null}
              </Empty>
            ) : (
              <ul className="divide-y divide-border">
                {items.map(({ rule, state }) => (
                  <li
                    key={rule.id}
                    className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <Link
                        to="/assessments/bank/$instrumentId"
                        params={{ instrumentId: rule.instrument.id }}
                        className="font-medium hover:underline"
                      >
                        {rule.instrument.title}
                      </Link>{" "}
                      <span className="text-xs text-muted-foreground">{rule.instrument.code}</span>
                      <p className="text-xs text-muted-foreground">
                        {tx.label(DELIVERY_TEXT[rule.delivery])}
                        {tx(", for")} {rule.audience_phrase}. {timingPhrase(rule, formatDay)}.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium">{stateText(state)}</span>
                      <RuleStatusBadge rule={rule} />
                      <RuleActionsMenu rule={rule} onEdit={setEditing} />
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </QueryState>
      </div>
      {assigning ? (
        <AssignTestsDialog
          target={{ employeeIds: [employeeId] }}
          who={name}
          close={() => setAssigning(false)}
        />
      ) : null}
      {editing ? <RuleEditorDialog rule={editing} close={() => setEditing(null)} /> : null}
    </Card>
  );
}
