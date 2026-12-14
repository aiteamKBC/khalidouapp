import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { Card } from "@/components/admin/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/admin/tabs";
import type { CandidateListStatus, CandidateRow } from "../../model/candidates";
import {
  STATUS_FILTERS,
  canManageCandidates,
  daysLeft,
  examsProgress,
  outcomeText,
  visibleRow,
} from "../../model/candidate-view";
import { useAssessmentAccess } from "../../queries/access";
import { useCandidates } from "../../queries/candidates";
import { Badge, Empty, Pager, QueryState } from "../admin/AdminParts";
import { useDebounced } from "../admin/admin-ui";
import { dayText } from "./format";
import "./candidates.css";

const EMPTY_TEXT: Record<CandidateListStatus, { title: string; hr: string; leader: string }> = {
  open: {
    title: "No open candidates",
    hr: "Add a candidate to give him exams to take at the exam link during his interview.",
    leader: "Candidates who apply to your teams appear here while their interviews are open.",
  },
  hired: {
    title: "Nobody hired yet",
    hr: "Hired candidates become employees and are listed here for reference.",
    leader: "Hired candidates for your teams are listed here.",
  },
  not_hired: {
    title: "No candidates marked not hired",
    hr: "Their details are deleted six months after the decision.",
    leader: "Their details are deleted six months after the decision.",
  },
  all: {
    title: "No candidates yet",
    hr: "Add a candidate to start interview testing.",
    leader: "Nobody has applied to your teams yet.",
  },
};

/**
 * The candidate list for HR (People page tab, Assessments > Candidates) and the
 * leader's read-only list (Assessments > Candidates, his teams only; the server
 * scopes rows and leaves out HR-only fields).
 */
export function CandidatesBoard() {
  const access = useAssessmentAccess().data;
  const hr = canManageCandidates(access);
  const [status, setStatus] = useState<CandidateListStatus>("open");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = useDebounced(search, 300);
  const list = useCandidates({ status, search: term, page });

  return (
    <Card className="p-0">
      <div className="cand-toolbar">
        <Tabs
          value={status}
          onValueChange={(value) => {
            setStatus(value as CandidateListStatus);
            setPage(1);
          }}
        >
          <TabsList aria-label="Show candidates">
            {STATUS_FILTERS.map((filter) => (
              <TabsTrigger key={filter.value} value={filter.value}>
                {filter.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="cand-search relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search candidates"
            placeholder={hr ? "Search name, email or position" : "Search name or position"}
            className="pl-9"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      <QueryState query={list} subject="candidates">
        {(result) =>
          result.data.length === 0 ? (
            <div className="p-4">
              {term.trim() ? (
                <Empty title="No candidate matches that search">
                  Check the spelling, or look under another status.
                </Empty>
              ) : (
                <Empty title={EMPTY_TEXT[status].title}>
                  {hr ? EMPTY_TEXT[status].hr : EMPTY_TEXT[status].leader}
                </Empty>
              )}
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Candidate</TableHead>
                    <TableHead>Position</TableHead>
                    <TableHead>Team applied to</TableHead>
                    <TableHead>Interview</TableHead>
                    <TableHead>Exams done</TableHead>
                    <TableHead>Days left</TableHead>
                    <TableHead>Outcome</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.data.map((row) => (
                    <CandidateLine key={row.id} row={visibleRow(row, hr)} hr={hr} />
                  ))}
                </TableBody>
              </Table>
              <div className="px-4 pb-3">
                <Pager meta={result.meta} onPage={setPage} />
              </div>
            </>
          )
        }
      </QueryState>
    </Card>
  );
}

function CandidateLine({ row, hr }: { row: CandidateRow; hr: boolean }) {
  const outcome = outcomeText(row);
  const days = daysLeft(row);
  return (
    <TableRow>
      <TableCell>
        <Link
          to="/assessments/candidates/$candidateId"
          params={{ candidateId: row.id }}
          className="cand-name-link"
        >
          {row.name}
        </Link>
        {hr && row.email ? <div className="text-xs text-muted-foreground">{row.email}</div> : null}
      </TableCell>
      <TableCell>{row.position}</TableCell>
      <TableCell>{row.applied_team?.name ?? "—"}</TableCell>
      <TableCell className="whitespace-nowrap">{dayText(row.interview_date)}</TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">{examsProgress(row)}</TableCell>
      <TableCell>
        <span className="cand-fuse" data-tone={days.tone}>
          {days.label}
          {days.tone === "calm" || days.tone === "soon" ? (
            <span className="cand-fuse-track" aria-hidden="true">
              <span style={{ width: `${days.fraction * 100}%` }} />
            </span>
          ) : null}
        </span>
      </TableCell>
      <TableCell>
        <Badge status={outcome.tone} label={outcome.label} />
      </TableCell>
    </TableRow>
  );
}
