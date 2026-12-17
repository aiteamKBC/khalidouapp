// Spec 021 part 3: Activity and Errors rows. A row opens to show its technical
// detail (route, status, error code, request id, counts: never answers). A
// grouped error row says how often it was seen, first and last time.
import { Fragment, useState } from "react";
import { ChevronDown, History } from "lucide-react";
import { Button } from "@/components/admin/button";
import type { LogsStrings } from "../../../i18n/admin-logs-en";
import { formatDayTime } from "../../../model/list-search";
import { repeatCount, type LogEvent, type LogPerson } from "../../../model/logs";
import { FitText } from "../table/FitText";
import { Dash, DetailList } from "./LogParts";
import { personText, testText } from "./log-text";

export function EventRows({
  t,
  rows,
  grouped,
  columns,
  onPerson,
  onTimeline,
}: {
  t: LogsStrings;
  rows: LogEvent[];
  grouped: boolean;
  columns: number;
  onPerson: (person: LogPerson) => void;
  onTimeline: (attemptId: string, name: string | null) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <tbody>
      {rows.map((row) => {
        const label = t.events[row.event_type] ?? row.event_type;
        const expanded = open.has(row.id);
        const detailId = `asm-log-detail-${row.id}`;
        const count = repeatCount(row);
        const name = personText(t, row.person);
        return (
          <Fragment key={row.id}>
            <tr data-kind={row.kind} data-open={expanded || undefined}>
              <td className="asm-log-toggle">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={detailId}
                  aria-label={expanded ? t.row.hideDetail(label) : t.row.showDetail(label)}
                  onClick={() => toggle(row.id)}
                >
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </button>
              </td>
              <td className="asm-dt-num">
                <bdi dir="ltr">
                  {formatDayTime(grouped ? (row.last_at ?? row.occurred_at) : row.occurred_at)}
                </bdi>
              </td>
              <td>
                <span className="asm-log-event" data-kind={row.kind}>
                  {label}
                </span>
              </td>
              <td className="asm-dt-flex">
                <FitText text={row.summary} />
              </td>
              <td>
                {row.person && name ? (
                  <FitText
                    text={name}
                    trigger={
                      <button
                        type="button"
                        className="asm-dt-name"
                        aria-label={t.row.filterPerson(row.person.name)}
                        onClick={() => onPerson(row.person!)}
                      />
                    }
                  />
                ) : (
                  <Dash said={t.row.noPerson} />
                )}
              </td>
              <td>
                {row.test ? (
                  <FitText text={testText(row.test) ?? ""} />
                ) : (
                  <Dash said={t.row.noTest} />
                )}
              </td>
              {grouped ? (
                <td data-align="end" className="asm-dt-num">
                  <bdi dir="ltr">{t.row.timesSeen(row.count ?? 1)}</bdi>
                </td>
              ) : null}
              <td>
                {row.admin ? <FitText text={row.admin.name} /> : <Dash said={t.row.system} />}
              </td>
            </tr>
            {expanded ? (
              <tr className="asm-log-detail-row" id={detailId}>
                <td colSpan={columns}>
                  {count && row.first_at ? (
                    <p className="asm-log-quiet">
                      {t.row.firstLast(
                        formatDayTime(row.first_at),
                        formatDayTime(row.last_at ?? row.occurred_at),
                      )}
                    </p>
                  ) : null}
                  <DetailList t={t} details={row.details} title={t.row.detail} />
                  {row.attempt_id ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onTimeline(row.attempt_id!, row.person?.name ?? null)}
                    >
                      <History className="h-4 w-4" aria-hidden="true" /> {t.row.viewLog}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ) : (
              <tr hidden id={detailId} />
            )}
          </Fragment>
        );
      })}
    </tbody>
  );
}
