// Who can do what with assessments: a plain description of the server's rules.
import { Check, Minus, X } from "lucide-react";
import { Card } from "@/components/admin/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import type { SettingsStrings } from "../../../i18n/questionnaires-settings-en";
import { useAssessmentAccess } from "../../../queries/access";

type Cell = "yes" | "no" | "own";
type RuleKey = keyof SettingsStrings["access"]["rules"];

const RULES: [RuleKey, leader: Cell, hr: Cell][] = [
  ["firstApproval", "own", "no"],
  ["secondApproval", "no", "yes"],
  ["assign", "own", "yes"],
  ["schedules", "own", "yes"],
  ["scores", "own", "yes"],
  ["questionnaires", "no", "yes"],
  ["correct", "no", "yes"],
  ["bank", "own", "yes"],
  ["candidates", "no", "yes"],
  ["edit", "own", "yes"],
  ["keys", "own", "yes"],
  ["ownTest", "no", "no"],
  ["codes", "no", "yes"],
  ["audiences", "no", "yes"],
  ["plans", "own", "yes"],
];

const LOOK = {
  yes: { Icon: Check, tone: "text-[var(--admin-green)]" },
  own: { Icon: Minus, tone: "text-[var(--admin-plum-2)]" },
  no: { Icon: X, tone: "text-muted-foreground" },
} as const;

function Mark({ cell, a }: { cell: Cell; a: SettingsStrings["access"] }) {
  const { Icon, tone } = LOOK[cell];
  return (
    <span className={`inline-flex items-center gap-1 text-sm ${tone}`}>
      <Icon className="h-4 w-4" aria-hidden="true" /> {a[cell]}
    </span>
  );
}

export function AccessTable({ s }: { s: SettingsStrings }) {
  const access = useAssessmentAccess().data;
  const a = s.access;
  const role = access?.is_hr ? (access.is_leader ? "both" : "hr") : "leader";
  return (
    <Card className="p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">{a.title}</h2>
        <p className="text-xs text-muted-foreground">
          {a.intro} {a.you(role, access?.is_leader ? access.leader_team_ids.length : 0)}
        </p>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{a.action}</TableHead>
            <TableHead>{a.leader}</TableHead>
            <TableHead>{a.hr}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {RULES.map(([key, leader, hr]) => {
            const [what, note] = a.rules[key];
            return (
              <TableRow key={key}>
                <TableCell>
                  {what}
                  {note ? <div className="text-xs text-muted-foreground">{note}</div> : null}
                </TableCell>
                <TableCell>
                  <Mark cell={leader} a={a} />
                </TableCell>
                <TableCell>
                  <Mark cell={hr} a={a} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
