import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { useAdminLanguage, pickAdminStrings } from "../../i18n/admin";
import { resultsAr } from "../../i18n/admin-results-ar";
import { resultsEn } from "../../i18n/admin-results-en";
import { tableAr } from "../../i18n/admin-table-ar";
import { tableEn } from "../../i18n/admin-table-en";
import type { ResultsGrid } from "../../model/contracts";
import { has } from "../../model/admin-access";
import { candidatesEnabled } from "../../model/candidate-view";
import { CELL_TEXT, formatScore, shapeGrid } from "../../model/admin-results";
import type { ResultsSearch } from "../../model/results-list";
import { useAssessmentAccess } from "../../queries/access";
import { useTeamOptions } from "../../queries/admin-common";
import { useResultsGrid } from "../../queries/admin-exams";
import { useSubjects } from "../../queries/admin-bank";
import { canExport } from "../../model/exports";
import { AssessmentsPage, Empty, QueryState } from "./AdminParts";
import { ExportsPanel } from "./ExportsPanel";
import { ResultsList } from "./results/ResultsList";

const ALL = "all";

/**
 * Spec 019 part C: every result company-wide (leaders: their teams), one
 * filter row in the URL for the table and the export. Translated page.
 */
export function ResultsPage({
  search,
  onSearch,
}: {
  search: ResultsSearch;
  onSearch: (next: ResultsSearch) => void;
}) {
  const access = useAssessmentAccess().data;
  const { language } = useAdminLanguage();
  const t = pickAdminStrings(language, resultsEn, resultsAr);
  const tt = pickAdminStrings(language, tableEn, tableAr);
  const isHr = has(access, "assessments.results.all");
  // Spec 018: HR and general admin only; leaders never see Export (the server refuses them too).
  const exporter = canExport(access);
  const viewer = { canSeeCandidates: isHr && candidatesEnabled(access) };
  return (
    <AssessmentsPage title={t.title} description={isHr ? t.descriptionHr : t.descriptionLeader}>
      <ResultsList
        t={t}
        tt={tt}
        search={search}
        onSearch={onSearch}
        isHr={isHr}
        exporter={exporter}
        viewer={viewer}
      />
      {exporter ? <ExportsPanel /> : null}
    </AssessmentsPage>
  );
}

/** Spec 019: the team grid, formerly a tab of Results, now its own page. */
export function TeamGridPage() {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const isHr = has(access, "assessments.results.all");
  return (
    <AssessmentsPage
      title={tx("Team grid")}
      description={tx("Each member of a team against every subject and level.")}
    >
      <TeamGrid isHr={isHr} />
    </AssessmentsPage>
  );
}

function TeamPicker({
  value,
  onChange,
  allowAll,
}: {
  value: string;
  onChange: (value: string) => void;
  allowAll: boolean;
}) {
  const tx = useAdminText();
  const teams = useTeamOptions();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={tx("Team")} className="w-56">
        <SelectValue placeholder={teams.isPending ? tx("Loading teams…") : tx("Choose a team")} />
      </SelectTrigger>
      <SelectContent>
        {allowAll ? <SelectItem value={ALL}>{tx("All teams")}</SelectItem> : null}
        {(teams.data ?? []).map((team) => (
          <SelectItem key={team.id} value={team.id}>
            {team.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TeamGrid({ isHr }: { isHr: boolean }) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const [teamId, setTeamId] = useState(() => access?.leader_team_ids[0] ?? "");
  const [subjectId, setSubjectId] = useState(ALL);
  const subjects = useSubjects();
  const grid = useResultsGrid(
    { team_id: teamId || undefined, subject_id: subjectId === ALL ? undefined : subjectId },
    Boolean(teamId),
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <TeamPicker value={teamId} onChange={setTeamId} allowAll={false} />
        <Select value={subjectId} onValueChange={setSubjectId}>
          <SelectTrigger aria-label={tx("Subject")} className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{tx("All subjects")}</SelectItem>
            {(subjects.data ?? []).map((subject) => (
              <SelectItem key={subject.id} value={subject.id}>
                {subject.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!teamId ? (
        <Empty title={tx("Choose a team")}>
          {tx("The grid shows each member against every subject and level.")}
        </Empty>
      ) : (
        <QueryState query={grid} subject={tx("the team grid")}>
          {(data) => <GridTable data={data} linkProfiles={isHr} />}
        </QueryState>
      )}
    </>
  );
}

function GridTable({ data, linkProfiles }: { data: ResultsGrid; linkProfiles: boolean }) {
  const tx = useAdminText();
  const shaped = shapeGrid(data);
  if (shaped.rows.length === 0 || shaped.groups.length === 0)
    return <Empty title={tx("No levelled exams for this team yet")} />;
  return (
    <Card className="p-0">
      <Table className="asm-grid">
        <caption className="sr-only">{tx("Team members by subject and level")}</caption>
        <TableHeader>
          <TableRow>
            <TableHead rowSpan={2}>{tx("Member")}</TableHead>
            {shaped.groups.map((group) => (
              <TableHead key={group.key} colSpan={group.columns.length} data-group scope="colgroup">
                {group.subject}
              </TableHead>
            ))}
          </TableRow>
          <TableRow>
            {shaped.groups.flatMap((group) =>
              group.columns.map((column) => (
                <TableHead key={column.instrument_id} scope="col" className="text-center">
                  {column.level ? tx("L{0}", column.level) : "—"}
                  <div className="text-[10px] font-normal text-muted-foreground">
                    {shaped.totals[column.instrument_id].passed}/{shaped.rows.length} {tx("passed")}
                  </div>
                </TableHead>
              )),
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shaped.rows.map((row) => (
            <TableRow key={row.employee.id}>
              <TableCell scope="row">
                {linkProfiles ? (
                  <Link
                    to="/employees/$employeeId"
                    params={{ employeeId: row.employee.id }}
                    className="font-medium hover:underline"
                  >
                    {row.employee.name}
                  </Link>
                ) : (
                  <span className="font-medium">{row.employee.name}</span>
                )}
              </TableCell>
              {row.cells.map(({ instrument_id, cell, tone }) => (
                <TableCell key={instrument_id} className="text-center">
                  <span
                    className="asm-cell"
                    data-tone={tone}
                    title={`${CELL_TEXT[tone]}${cell && cell.attempts > 1 ? `, ${cell.attempts} attempts` : ""}`}
                  >
                    {tone === "none"
                      ? "·"
                      : tone === "pending"
                        ? "…"
                        : formatScore(cell?.score_total)}
                    <span className="sr-only"> {tx.label(CELL_TEXT[tone])}</span>
                  </span>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="flex flex-wrap gap-4 px-4 py-3 text-xs text-muted-foreground">
        <span>
          <span className="asm-cell" data-tone="passed">
            8.5
          </span>{" "}
          {tx("passed")}
        </span>
        <span>
          <span className="asm-cell" data-tone="not_yet">
            6.0
          </span>{" "}
          {tx("not yet")}
        </span>
        <span>
          <span className="asm-cell" data-tone="pending">
            …
          </span>{" "}
          {tx("awaiting result")}
        </span>
        <span>
          <span className="asm-cell" data-tone="none">
            ·
          </span>{" "}
          {tx("not taken")}
        </span>
      </p>
    </Card>
  );
}
