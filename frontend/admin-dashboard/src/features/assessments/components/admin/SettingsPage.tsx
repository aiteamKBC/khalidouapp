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
import { useAssessmentAccess } from "../../queries/access";
import { AssessmentsPage } from "./AdminParts";
import { RulesByTeam } from "./RulesByTeam";

type Cell = "yes" | "no" | "own";
const RULES: { what: string; leader: Cell; hr: Cell; note?: string }[] = [
  {
    what: "First approval of exam requests",
    leader: "own",
    hr: "no",
    note: "HR gives the second approval.",
  },
  { what: "Second approval, codes, attempt reset", leader: "no", hr: "yes" },
  {
    what: "Choose who gets a test (Assignments)",
    leader: "own",
    hr: "yes",
    note: "A leader, only for tests he wrote and people in his teams. Never everyone or candidates.",
  },
  { what: "See team members' exam scores", leader: "own", hr: "yes" },
  { what: "See questionnaire answers of others", leader: "no", hr: "yes" },
  { what: "See correct answers", leader: "no", hr: "yes" },
  {
    what: "See, copy and create tests in the bank",
    leader: "own",
    hr: "yes",
    note: "A leader sees and copies only tests he wrote.",
  },
  { what: "See candidates and their results", leader: "no", hr: "yes" },
  { what: "Edit a test", leader: "own", hr: "yes", note: "A leader edits only tests he wrote." },
  {
    what: "View answer keys",
    leader: "own",
    hr: "yes",
    note: "A leader, only for his own test while it is a draft.",
  },
  {
    what: "Be assigned a test he wrote",
    leader: "no",
    hr: "no",
    note: "Blocked by the server for everyone.",
  },
  {
    what: "Reveal exam codes and close exam sessions",
    leader: "no",
    hr: "yes",
  },
  { what: "Schedules, saved audiences", leader: "no", hr: "yes" },
  { what: "Write development criteria and review plans", leader: "own", hr: "yes" },
];

function Mark({ cell }: { cell: Cell }) {
  if (cell === "yes")
    return (
      <span className="inline-flex items-center gap-1 text-[var(--admin-green)]">
        <Check className="h-4 w-4" aria-hidden="true" /> Yes
      </span>
    );
  if (cell === "own")
    return (
      <span className="inline-flex items-center gap-1 text-[var(--admin-plum-2)]">
        <Minus className="h-4 w-4" aria-hidden="true" /> Own teams or tests
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <X className="h-4 w-4" aria-hidden="true" /> No
    </span>
  );
}

export function SettingsPage() {
  const access = useAssessmentAccess().data;
  const you =
    access?.is_hr && access.is_leader
      ? "HR and a team leader"
      : access?.is_hr
        ? "HR"
        : "a team leader";
  return (
    <AssessmentsPage
      title="Access and tests by team"
      description="Who can do what with assessments, and which tests reach each team."
    >
      <Card className="mb-5 p-0">
        <div className="border-b border-border px-5 py-3">
          <h2 className="text-sm font-semibold">Who can do what</h2>
          <p className="text-xs text-muted-foreground">
            HR means an HR or General Admin account with company scope. A team leader is a team
            owner account and acts only for the teams he owns. You are signed in as {you}
            {access?.is_leader
              ? ` for ${access.leader_team_ids.length} ${access.leader_team_ids.length === 1 ? "team" : "teams"}`
              : ""}
            . This is set by the admin role in People, not here.
          </p>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Action</TableHead>
              <TableHead>Team leader</TableHead>
              <TableHead>HR / General Admin</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {RULES.map((rule) => (
              <TableRow key={rule.what}>
                <TableCell>
                  {rule.what}
                  {rule.note ? (
                    <div className="text-xs text-muted-foreground">{rule.note}</div>
                  ) : null}
                </TableCell>
                <TableCell className="text-sm">
                  <Mark cell={rule.leader} />
                </TableCell>
                <TableCell className="text-sm">
                  <Mark cell={rule.hr} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <RulesByTeam />
    </AssessmentsPage>
  );
}
