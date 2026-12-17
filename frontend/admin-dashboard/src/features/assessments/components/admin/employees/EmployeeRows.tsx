// Spec 020 part 4: one Employees row. The whole row opens the person panel; the
// name is the keyboard way in (a button). Never-assessed people show dashes,
// read out as words. The "exams done" meter is a quiet visual echo of the
// numbers beside it, never the only signal.
import { Link } from "@tanstack/react-router";
import type { EmployeesStrings } from "../../../i18n/admin-employees-en";
import type { TableStrings } from "../../../i18n/admin-table-en";
import { formatScore } from "../../../model/admin-results";
import { examsDone, neverAssessed, type EmployeeRow } from "../../../model/employees-list";
import { formatDayNumeric } from "../../../model/list-search";
import { examDeviceChoiceSearch, needsExamDeviceChoice } from "../../../model/own-device";
import { SelectCell } from "../table/DataTable";
import { FitText } from "../table/FitText";
import { rowClick } from "../table/row-click";
import "../own-device.css";

export type EmployeeRowHandlers = {
  open: (personId: string) => void;
  selection?: { ticked: Set<string>; toggle: (ids: string[], on: boolean) => void };
  /** Spec 022: HR or a general admin: "several devices, none chosen" links to the Devices page. */
  canChooseDevice?: boolean;
};

function Dash({ said }: { said: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{said}</span>
    </>
  );
}

/** Spec 022: several active computers and HR has not marked the exam device. */
function UnchosenDevice({
  t,
  row,
  count,
  link,
}: {
  t: EmployeesStrings;
  row: EmployeeRow;
  count: number;
  link: boolean;
}) {
  const text = t.row.unchosen(count);
  return link ? (
    <Link
      to="/devices"
      search={examDeviceChoiceSearch(row.employee_id)}
      className="asm-exam-unchosen"
      title={t.row.chooseDevice(row.name)}
      aria-label={`${text}. ${t.row.chooseDevice(row.name)}`}
    >
      {text}
    </Link>
  ) : (
    <span className="asm-exam-unchosen" title={text}>
      {text}
    </span>
  );
}

export function EmployeeRows({
  t,
  tt,
  rows,
  current,
  handlers,
}: {
  t: EmployeesStrings;
  tt: TableStrings;
  rows: EmployeeRow[];
  /** The person whose panel is open. */
  current?: string;
  handlers: EmployeeRowHandlers;
}) {
  const { selection } = handlers;
  return (
    <tbody>
      {rows.map((row) => {
        const id = row.employee_id;
        const ticked = selection?.ticked.has(id) ?? false;
        const done = examsDone(row);
        const never = neverAssessed(row);
        return (
          <tr
            key={id}
            data-clickable=""
            data-state={ticked ? "selected" : undefined}
            data-current={current === id || undefined}
            data-never={never || undefined}
            onClick={rowClick(() => handlers.open(id))}
          >
            {selection ? (
              <SelectCell
                t={tt}
                name={row.name}
                on={ticked}
                onChange={(on) => selection.toggle([id], on)}
              />
            ) : null}
            <td className="asm-dt-flex">
              <FitText
                text={row.name}
                trigger={
                  <button
                    type="button"
                    className="asm-dt-name"
                    data-person-trigger={id}
                    aria-label={t.row.open(row.name)}
                    onClick={() => handlers.open(id)}
                  />
                }
              />
            </td>
            <td>
              <FitText text={row.team?.name ?? "—"} className="asm-dt-cap" />
            </td>
            <td className="asm-dt-flex">
              <FitText text={row.job_title ?? "—"} />
            </td>
            <td className="asm-dt-flex">
              {needsExamDeviceChoice(row.exam_device) ? (
                <UnchosenDevice
                  t={t}
                  row={row}
                  count={row.exam_device?.active_devices ?? 0}
                  link={handlers.canChooseDevice ?? false}
                />
              ) : row.assigned_device ? (
                <FitText text={row.assigned_device.name} />
              ) : (
                <Dash said={t.row.noDevice} />
              )}
            </td>
            <td data-align="end" className="asm-dt-num">
              {done ? (
                <span className="asm-emp-done">
                  <bdi dir="ltr" aria-hidden="true">
                    {t.row.doneOf(done.done, done.total)}
                  </bdi>
                  <span className="sr-only">{t.row.doneSr(done.done, done.total)}</span>
                  <span className="asm-emp-meter" aria-hidden="true">
                    <span style={{ inlineSize: `${(done.done / done.total) * 100}%` }} />
                  </span>
                </span>
              ) : (
                <Dash said={t.row.nothing} />
              )}
            </td>
            <td data-align="end" className="asm-dt-num">
              {never ? <Dash said={t.row.never} /> : <bdi dir="ltr">{row.passed}</bdi>}
            </td>
            <td data-align="end" className="asm-dt-num">
              {row.average_score === null ? (
                <Dash said={t.row.noAverage} />
              ) : (
                <bdi dir="ltr">{formatScore(row.average_score)}</bdi>
              )}
            </td>
            <td className="asm-dt-num">
              {row.last_exam_at ? (
                <bdi dir="ltr">{formatDayNumeric(row.last_exam_at)}</bdi>
              ) : (
                <Dash said={t.row.never} />
              )}
            </td>
            <td data-align="end" className="asm-dt-num">
              {row.waiting > 0 ? (
                <span className="asm-dt-outcome" data-tone="wait">
                  <bdi dir="ltr" aria-hidden="true">
                    {row.waiting}
                  </bdi>
                  <span className="sr-only">{t.row.waitingSr(row.waiting)}</span>
                </span>
              ) : (
                <Dash said={t.row.waitingSr(0)} />
              )}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}
