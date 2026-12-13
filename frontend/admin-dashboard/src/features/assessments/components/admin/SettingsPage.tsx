import { useState } from "react";
import { Check, Minus, X } from "lucide-react";
import { toast } from "sonner";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import type { AssessmentKind, TeamPaper } from "../../model/contracts";
import type { PaperRole } from "../../model/admin-types";
import { has } from "../../model/admin-access";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage, useTeamOptions } from "../../queries/admin-common";
import { useReplaceTeamPapers, useTeamPapers } from "../../queries/admin-exams";
import { usePublishedTests } from "../../queries/admin-bank";
import { AssessmentsPage, QueryState } from "./AdminParts";

type Cell = "yes" | "no" | "own";
const RULES: { what: string; leader: Cell; hr: Cell; note?: string }[] = [
  {
    what: "First approval of exam requests",
    leader: "own",
    hr: "no",
    note: "HR gives the second approval.",
  },
  { what: "Second approval, codes, direct assign, attempt reset", leader: "no", hr: "yes" },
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
  { what: "Exam devices, team-to-paper mapping, schedules", leader: "no", hr: "yes" },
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
  const canMap = has(access, "assessments.mapping.manage");
  const you =
    access?.is_hr && access.is_leader
      ? "HR and a team leader"
      : access?.is_hr
        ? "HR"
        : "a team leader";
  return (
    <AssessmentsPage
      title="Access and team papers"
      description="Who can do what with assessments, and which papers each team receives."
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
      {canMap ? <MappingEditor /> : null}
    </AssessmentsPage>
  );
}

const ROLES: { role: PaperRole; label: string; kind: AssessmentKind; hint: string }[] = [
  {
    role: "conduct",
    label: "Conduct",
    kind: "conduct",
    hint: "Rolled out from the schedule to this team.",
  },
  {
    role: "reasoning",
    label: "Reasoning",
    kind: "reasoning",
    hint: "Taken on the employee's own device.",
  },
  {
    role: "specialist",
    label: "Specialist exams",
    kind: "exam",
    hint: "Members may request these at an exam device.",
  },
];

function MappingEditor() {
  const teams = useTeamOptions();
  const [teamId, setTeamId] = useState("");
  const papers = useTeamPapers(teamId);
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">Team papers</h2>
          <p className="text-xs text-muted-foreground">
            An employee can request an exam only when it is mapped to one of his teams.
          </p>
        </div>
        <Select value={teamId} onValueChange={setTeamId}>
          <SelectTrigger aria-label="Team" className="w-60">
            <SelectValue placeholder={teams.isPending ? "Loading teams…" : "Choose a team"} />
          </SelectTrigger>
          <SelectContent>
            {(teams.data ?? []).map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!teamId ? (
        <p className="p-5 text-sm text-muted-foreground">
          Choose a team to see and change its papers.
        </p>
      ) : (
        <div className="p-5">
          <QueryState query={papers} subject="team papers">
            {(rows) => (
              <MappingForm
                key={`${teamId}:${rows.map((row) => row.instrument_id).join(",")}`}
                teamId={teamId}
                rows={rows}
              />
            )}
          </QueryState>
        </div>
      )}
    </Card>
  );
}

function MappingForm({ teamId, rows }: { teamId: string; rows: TeamPaper[] }) {
  const replace = useReplaceTeamPapers();
  const [entries, setEntries] = useState(() =>
    rows.map((row) => ({
      instrument_id: row.instrument_id,
      role: row.role as PaperRole,
      label: `${row.title} (${row.code})`,
    })),
  );
  const [dirty, setDirty] = useState(false);
  const change = (next: typeof entries) => {
    setEntries(next);
    setDirty(true);
  };
  const save = () =>
    replace.mutate(
      { teamId, papers: entries.map(({ instrument_id, role }) => ({ instrument_id, role })) },
      {
        onSuccess: () => {
          setDirty(false);
          toast.success("Team papers saved.");
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't save the team papers.")),
      },
    );
  const known = new Set(ROLES.map((entry) => entry.role));
  const others = entries.filter((entry) => !known.has(entry.role));
  return (
    <div className="grid gap-5">
      <div className="grid gap-5 lg:grid-cols-3">
        {ROLES.map((entry) => (
          <RoleColumn
            key={entry.role}
            {...entry}
            entries={entries.filter((row) => row.role === entry.role)}
            // The server keeps one role per paper and team (422 ASSESSMENT_DUPLICATE_PAPER).
            add={(instrument_id, label) => {
              if (entries.some((row) => row.instrument_id === instrument_id)) {
                toast.error("This paper is already mapped to this team under another role.");
                return;
              }
              change([...entries, { instrument_id, role: entry.role, label }]);
            }}
            remove={(instrument_id) =>
              change(
                entries.filter(
                  (row) => !(row.instrument_id === instrument_id && row.role === entry.role),
                ),
              )
            }
          />
        ))}
      </div>
      {others.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Also mapped: {others.map((entry) => entry.label).join(", ")}. These are kept when you
          save.
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button disabled={!dirty} loading={replace.isPending} onClick={save}>
          Save team papers
        </Button>
      </div>
    </div>
  );
}

function RoleColumn({
  label,
  kind,
  hint,
  entries,
  add,
  remove,
}: {
  label: string;
  kind: AssessmentKind;
  hint: string;
  entries: { instrument_id: string; label: string }[];
  add: (instrumentId: string, label: string) => void;
  remove: (instrumentId: string) => void;
}) {
  const options = usePublishedTests(kind);
  return (
    <div className="grid content-start gap-2">
      <div>
        <h3 className="text-sm font-semibold">{label}</h3>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <ul className="grid gap-1">
        {entries.length === 0 ? <li className="text-sm text-muted-foreground">None</li> : null}
        {entries.map((entry) => (
          <li
            key={entry.instrument_id}
            className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1 text-sm"
          >
            <span className="truncate">{entry.label}</span>
            <button
              type="button"
              className="text-muted-foreground"
              aria-label={`Remove ${entry.label}`}
              onClick={() => remove(entry.instrument_id)}
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      {options.isError ? (
        <p className="text-xs text-destructive">
          Couldn't load papers.{" "}
          <button type="button" className="underline" onClick={() => void options.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <Select
          value=""
          onValueChange={(value) => {
            const row = options.data?.data.find((entry) => entry.instrument_id === value);
            if (row) add(row.instrument_id, `${row.title} (${row.code})`);
          }}
        >
          <SelectTrigger aria-label={`Add a ${label.toLowerCase()} paper`}>
            <SelectValue
              placeholder={options.isPending ? "Loading…" : `Add a ${label.toLowerCase()} paper`}
            />
          </SelectTrigger>
          <SelectContent>
            {(options.data?.data ?? [])
              .filter((row) => !entries.some((entry) => entry.instrument_id === row.instrument_id))
              .map((row) => (
                <SelectItem key={row.instrument_id} value={row.instrument_id}>
                  {row.title} ({row.code})
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
