import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Download } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import type { PersonAssessmentStatus, TestPeopleFilters } from "../../model/admin-types";
import { exportFileName, PERSON_STATUS, summaryTiles } from "../../model/person-assessments";
import { errorMessage, useTeamOptions } from "../../queries/admin-common";
import { useExportTestPeople, useTestPeople } from "../../queries/admin-bank";
import { Empty, ErrorNote, Pager } from "./AdminParts";
import { downloadBlob, useDebounced } from "./admin-ui";
import { PersonAssessmentsTable } from "./PersonAssessmentsTable";
import "./person-assessments.css";

const ALL = "all";

/**
 * Bank test page, "People": everyone given or requesting this test, their
 * latest attempt and score. Leaders see their teams' people only (server rule),
 * also on a test whose questions are hidden from them. HR can export.
 */
export function TestPeopleTab({
  instrumentId,
  code,
  isHr,
  ownDevice,
}: {
  instrumentId: string;
  code: string;
  isHr: boolean;
  ownDevice: boolean;
}) {
  const tx = useAdminText();
  const [personType, setPersonType] = useState(ALL);
  const [teamId, setTeamId] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [searchText, setSearchText] = useState("");
  const [page, setPage] = useState(1);
  const search = useDebounced(searchText, 300);
  const teams = useTeamOptions();
  const filters: TestPeopleFilters = {
    person_type: personType === ALL ? undefined : (personType as "employee" | "candidate"),
    team_id: teamId === ALL ? undefined : teamId,
    status: status === ALL ? undefined : (status as PersonAssessmentStatus),
    taken_from: from || undefined,
    taken_to: to || undefined,
    search: search.trim() || undefined,
  };
  const people = useTestPeople(instrumentId, { ...filters, page });
  const exporter = useExportTestPeople(instrumentId);
  const filtered = Object.values(filters).some(Boolean);
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
    };
  const clear = () => {
    setPersonType(ALL);
    setTeamId(ALL);
    setStatus(ALL);
    setFrom("");
    setTo("");
    setSearchText("");
    setPage(1);
  };
  const exportCsv = () =>
    exporter.mutate(filters, {
      onSuccess: (blob) => downloadBlob(blob, exportFileName(code)),
      onError: (error) => toast.error(errorMessage(error, tx("Couldn't export the results."))),
    });

  return (
    <div className="grid gap-4">
      {people.data ? (
        <dl className="pa-summary" data-stale={people.isPlaceholderData} aria-live="polite">
          {summaryTiles(people.data.data.summary).map((tile) => (
            <div key={tile.key}>
              <dt>{tile.label}</dt>
              <dd>
                <b>{tile.value}</b>
                {tile.note ? <span>{tile.note}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <Card className="p-4">
        <div className="pa-filters">
          <label>
            {tx("Search")}
            <Input
              className="w-44"
              placeholder={tx("Name")}
              aria-label={tx("Search by name")}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            {tx("Type")}
            <Select value={personType} onValueChange={change(setPersonType)}>
              <SelectTrigger aria-label={tx("Type")} className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{tx("Everyone")}</SelectItem>
                <SelectItem value="employee">{tx("Employees")}</SelectItem>
                <SelectItem value="candidate">{tx("Candidates")}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label>
            {tx("Team")}
            <Select value={teamId} onValueChange={change(setTeamId)}>
              <SelectTrigger aria-label={tx("Team")} className="w-40">
                <SelectValue
                  placeholder={teams.isPending ? tx("Loading teams…") : tx("All teams")}
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{tx("All teams")}</SelectItem>
                {(teams.data ?? []).map((team) => (
                  <SelectItem key={team.id} value={team.id}>
                    {team.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label>
            {tx("Status")}
            <Select value={status} onValueChange={change(setStatus)}>
              <SelectTrigger aria-label={tx("Status")} className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{tx("Any status")}</SelectItem>
                {(Object.keys(PERSON_STATUS) as PersonAssessmentStatus[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {tx.label(PERSON_STATUS[key].label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <fieldset className="pa-range">
            <legend>{tx("Taken between")}</legend>
            <Input
              type="date"
              className="w-36"
              aria-label={tx("Taken from")}
              value={from}
              max={to || undefined}
              onChange={(event) => change(setFrom)(event.target.value)}
            />
            <span aria-hidden="true">–</span>
            <Input
              type="date"
              className="w-36"
              aria-label={tx("Taken to")}
              value={to}
              min={from || undefined}
              onChange={(event) => change(setTo)(event.target.value)}
            />
          </fieldset>
          {filtered ? (
            <Button variant="ghost" size="sm" onClick={clear}>
              {tx("Clear filters")}
            </Button>
          ) : null}
          {isHr ? (
            <Button
              variant="outline"
              className="ms-auto"
              loading={exporter.isPending}
              disabled={!people.data || people.data.meta.total === 0}
              onClick={exportCsv}
            >
              <Download className="h-4 w-4" /> {tx("Export CSV")}
            </Button>
          ) : null}
        </div>
      </Card>

      {people.isPending ? (
        <p role="status" className="py-6 text-sm text-muted-foreground">
          {tx("Loading who took this test…")}
        </p>
      ) : people.isError && !people.data ? (
        <ErrorNote
          error={people.error}
          subject={tx("who took this test")}
          retry={() => void people.refetch()}
        />
      ) : people.data ? (
        <Card className="p-0">
          {people.isError ? (
            <div className="p-3">
              <ErrorNote
                error={people.error}
                subject={tx("who took this test")}
                retry={() => void people.refetch()}
                stale
              />
            </div>
          ) : null}
          {people.data.data.truncated ? (
            <p className="px-4 pt-3 text-xs text-muted-foreground" role="note">
              {tx(
                "This test has more people than one view can count. Narrow the filters to see exact totals.",
              )}
            </p>
          ) : null}
          {people.data.data.rows.length === 0 ? (
            <div className="p-4">
              <Empty
                title={
                  filtered ? tx("No one matches these filters") : tx("No one has this test yet")
                }
              >
                {filtered
                  ? tx("Change or clear the filters.")
                  : !isHr && ownDevice
                    ? tx("Answers to own-device papers are shown to HR only.")
                    : isHr
                      ? tx("Give it to people under Audience and delivery, or from Assignments.")
                      : tx("No one in your teams has requested or been given it.")}
              </Empty>
            </div>
          ) : (
            <div className="p-2">
              <PersonAssessmentsTable
                rows={people.data.data.rows}
                mode="test"
                caption={tx("People who were given {0}", code)}
              />
              <div className="px-2 pb-2">
                <Pager meta={people.data.meta} onPage={setPage} />
              </div>
            </div>
          )}
          {!isHr ? (
            <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
              {tx(
                "You see people in your teams only: employees whose request was made in your team and candidates who applied to it. Scores only; correct answers stay with HR.",
              )}
            </p>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
