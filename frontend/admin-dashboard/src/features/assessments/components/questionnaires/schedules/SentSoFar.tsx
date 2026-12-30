// Every time a questionnaire was given to people, from schedules or directly.
// Counts only: who answered is on the test's own People tab.
import { useState } from "react";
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
import type { SchedulesStrings } from "../../../i18n/questionnaires-schedules-en";
import { percent } from "../../../model/admin-results";
import type { ScheduleCampaign } from "../../../model/admin-types";
import { dayText } from "../../../model/schedules";
import { useSchedule } from "../../../queries/admin-survey";
import { LoadState } from "../assign/states";
import { useAssignStrings } from "../assign/strings";

const FIRST = 10;
const at = (campaign: ScheduleCampaign) => (campaign.opens_at ? Date.parse(campaign.opens_at) : 0);

export function SentSoFar({ s }: { s: SchedulesStrings }) {
  const { t, language } = useAssignStrings();
  const sent = useSchedule();
  const [all, setAll] = useState(false);
  const c = s.sent;
  const dates = (campaign: ScheduleCampaign) => {
    const from = campaign.opens_at ? dayText(campaign.opens_at, language, true) : "";
    return campaign.closes_at
      ? c.to(from, dayText(campaign.closes_at, language, true))
      : c.from(from);
  };
  return (
    <Card className="mt-6 p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">{c.title}</h2>
        <p className="text-xs text-muted-foreground">{c.hint}</p>
      </div>
      <div className="px-5 empty:hidden">
        {sent.data === undefined ? (
          <LoadState t={t} query={sent} subject={c.subject}>
            {() => null}
          </LoadState>
        ) : null}
      </div>
      {sent.data ? (
        <Rows
          rows={[...sent.data.checkins, ...sent.data.rollouts].sort((a, b) => at(b) - at(a))}
          all={all}
          setAll={setAll}
          c={c}
          dates={dates}
        />
      ) : null}
    </Card>
  );
}

function Rows({
  rows,
  all,
  setAll,
  c,
  dates,
}: {
  rows: ScheduleCampaign[];
  all: boolean;
  setAll: (all: boolean) => void;
  c: SchedulesStrings["sent"];
  dates: (campaign: ScheduleCampaign) => string;
}) {
  if (rows.length === 0) return <p className="p-5 text-sm text-muted-foreground">{c.empty}</p>;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{c.paper}</TableHead>
            <TableHead>{c.dates}</TableHead>
            <TableHead>{c.submitted}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(all ? rows : rows.slice(0, FIRST)).map((campaign) => {
            const share = percent(campaign.submitted_count, campaign.assigned_count);
            return (
              <TableRow key={campaign.campaign_id}>
                <TableCell>
                  <div className="font-medium">{campaign.title}</div>
                  <div className="text-xs text-muted-foreground">{campaign.instrument_code}</div>
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm">{dates(campaign)}</TableCell>
                <TableCell className="min-w-32 text-sm tabular-nums">
                  {c.of(campaign.submitted_count, campaign.assigned_count)}
                  {share !== null ? (
                    <span className="asm-bar" aria-hidden="true">
                      <span style={{ width: `${share}%` }} />
                    </span>
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {rows.length > FIRST ? (
        <div className="px-4 py-2">
          <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>
            {all ? c.showFewer : c.showAll(rows.length)}
          </Button>
        </div>
      ) : null}
    </>
  );
}
