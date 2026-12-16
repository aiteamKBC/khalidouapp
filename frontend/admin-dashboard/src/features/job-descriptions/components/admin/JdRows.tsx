// Spec 022: one row per job description (or per employee without one). One
// line each, text cut at its own end with the full text in a tooltip (the
// spec 019/020 table pattern). The whole row opens it; the name is the
// keyboard way in. Row actions sit in a menu; in the "Not responded" view,
// "Send reminder" is a visible button.
import { Fragment } from "react";
import { FilePlus2, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/admin/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/admin/dropdown-menu";
import { SelectCell } from "../../../assessments/components/admin/table/DataTable";
import { FitText } from "../../../assessments/components/admin/table/FitText";
import { rowClick } from "../../../assessments/components/admin/table/row-click";
import type { TableStrings } from "../../../assessments/i18n/admin-table-en";
import { formatDayNumeric } from "../../../assessments/model/list-search";
import type { JdAdminStrings } from "../../i18n/admin-en";
import { canSendRow, rowActions, type RowAction } from "../../model/states";
import type { JdListRow } from "../../model/types";
import { StateChip } from "./JdShell";
import { rowName } from "./strings";

export type RowHandlers = {
  open: (row: JdListRow) => void;
  act: (action: RowAction, row: JdListRow) => void;
  selection?: { ticked: Set<string>; toggle: (ids: string[], on: boolean) => void };
};

function Dash({ said }: { said: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{said}</span>
    </>
  );
}

export function JdRows({
  t,
  tt,
  rows,
  notResponded,
  busy,
  handlers,
}: {
  t: JdAdminStrings;
  tt: TableStrings;
  rows: JdListRow[];
  notResponded: boolean;
  /** Row ids with an action running (their buttons wait). */
  busy: Set<string>;
  handlers: RowHandlers;
}) {
  const { selection } = handlers;
  const label: Record<RowAction, string> = {
    open: t.list.actions.open,
    edit: t.list.actions.edit,
    send: t.list.actions.send,
    withdraw: t.list.actions.withdraw,
    remind: t.list.actions.remind,
    pdf: t.list.actions.pdf,
    attach: t.list.actions.attach,
    create: t.list.actions.create,
  };
  return (
    <tbody>
      {rows.map((row) => {
        const key = row.id ?? `none-${row.employee?.id}`;
        const name = rowName(t, row);
        const ticked = row.id ? (selection?.ticked.has(row.id) ?? false) : false;
        const actions = rowActions(row);
        const running = row.id ? busy.has(row.id) : false;
        return (
          <tr
            key={key}
            data-clickable={row.id ? "" : undefined}
            data-state={ticked ? "selected" : undefined}
            data-none={row.id ? undefined : ""}
            onClick={row.id ? rowClick(() => handlers.open(row)) : undefined}
          >
            {selection ? (
              row.id ? (
                <SelectCell
                  t={tt}
                  name={name}
                  on={ticked}
                  onChange={(on) => selection.toggle([row.id as string], on)}
                />
              ) : (
                <td className="asm-dt-check" />
              )
            ) : null}
            <td className="asm-dt-flex">
              {row.id ? (
                <FitText
                  text={name}
                  trigger={
                    <button
                      type="button"
                      className="asm-dt-name"
                      aria-label={t.list.row.open(name)}
                      onClick={() => handlers.open(row)}
                    />
                  }
                />
              ) : (
                <FitText text={name} />
              )}
            </td>
            <td>
              <FitText text={row.team?.name ?? "—"} className="asm-dt-cap" />
            </td>
            <td className="asm-dt-flex">
              <FitText text={row.job_title ?? "—"} />
            </td>
            <td>
              <StateChip state={row.state} label={t.states[row.state]} />
            </td>
            <td className="asm-dt-num">
              {row.latest_version ? (
                <>
                  <bdi dir="ltr" aria-hidden="true">
                    {t.list.row.version(row.latest_version.number)}
                  </bdi>
                  <span className="sr-only">{t.list.row.versionSr(row.latest_version.number)}</span>
                </>
              ) : (
                <Dash said={t.list.row.noValue} />
              )}
            </td>
            <td className="asm-dt-num">
              {row.sent_at ? (
                <bdi dir="ltr">{formatDayNumeric(row.sent_at)}</bdi>
              ) : (
                <Dash said={t.list.row.notSent} />
              )}
            </td>
            <td className="asm-dt-num" data-align="end">
              {row.days_waiting !== null && row.state === "waiting" ? (
                <span className="jd-wait">
                  <span className="jd-wait-days" data-long={row.days_waiting >= 7 || undefined}>
                    {t.list.row.days(row.days_waiting)}
                  </span>
                  {notResponded && row.reminder_sent_at ? (
                    <span className="jd-wait-note">
                      {t.list.row.reminded(formatDayNumeric(row.reminder_sent_at))}
                    </span>
                  ) : null}
                </span>
              ) : (
                <Dash said={t.list.row.noValue} />
              )}
            </td>
            <td className="asm-dt-num">
              {row.signed_on_paper_on ? (
                <bdi dir="ltr">{formatDayNumeric(row.signed_on_paper_on)}</bdi>
              ) : (
                <Dash said={t.list.row.notSigned} />
              )}
            </td>
            <td className="jd-actions-cell">
              {actions.length === 1 && actions[0] === "create" ? (
                <div className="jd-row-actions">
                  {/* Icon-sized like the menu button, so the column keeps its width. */}
                  <Button
                    size="sm"
                    variant="outline"
                    className="jd-icon-btn"
                    aria-label={`${t.list.actions.create}: ${name}`}
                    title={t.list.actions.create}
                    onClick={() => handlers.act("create", row)}
                  >
                    <FilePlus2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ) : actions.length > 0 ? (
                <div className="jd-row-actions">
                  {notResponded && actions.includes("remind") ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={running}
                      onClick={() => handlers.act("remind", row)}
                    >
                      {t.list.actions.remind}
                    </Button>
                  ) : null}
                  <DropdownMenu dir={t.lang === "ar" ? "rtl" : "ltr"}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="jd-icon-btn"
                        aria-label={t.list.row.actionsFor(name)}
                        disabled={running}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" lang={t.lang}>
                      {actions.map((action, index) => (
                        <Fragment key={action}>
                          {index === 1 ? <DropdownMenuSeparator /> : null}
                          <DropdownMenuItem
                            disabled={action === "send" && !canSendRow(row)}
                            onSelect={() => handlers.act(action, row)}
                          >
                            {label[action]}
                          </DropdownMenuItem>
                        </Fragment>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ) : null}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}
