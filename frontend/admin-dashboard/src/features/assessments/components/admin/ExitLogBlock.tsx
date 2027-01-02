// Spec 021: the answer sheet's "Leaving the exam page" block (HR only; the
// server sends exit_log to HR and null to everyone else). Every exit is
// listed, counted or not, with the rule that applied to this attempt.
import { useAdminText } from "@/i18n/admin-text";
import type { ExitLog } from "../../model/exit-rule";
import {
  awayText,
  exitLimitText,
  exitCountedText,
  exitSummary,
  submitReasonText,
  unsentLeavesText,
} from "../../model/exit-rule";
import { formatDayTime } from "../../model/list-search";
import { ForcedChip } from "./ForcedChip";
import "./exit-rule.css";

/** "14:05:09" on this computer's clock; the full day and time is in the tooltip. */
const timeText = (iso: string) => {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "—";
  return new Date(time).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
};

export function ExitLogBlock({ log }: { log: ExitLog }) {
  const tx = useAdminText();
  const forced = log.submit_reason === "forced";
  const reason = submitReasonText(log.submit_reason);
  const unsent = unsentLeavesText(log);
  return (
    <section
      className="asm-exit-log"
      aria-labelledby="asm-exit-log-title"
      data-forced={forced || undefined}
    >
      <h2 id="asm-exit-log-title">
        {tx("Leaving the exam page")}
        <ForcedChip row={{ submit_reason: log.submit_reason }} />
      </h2>
      <dl className="asm-exit-facts">
        <div>
          <dt>{tx("Rule")}</dt>
          <dd>
            {log.exempt
              ? tx("No forced submit for this attempt (exits counted only)")
              : exitLimitText(log.limit)}
          </dd>
        </div>
        {log.exempt && log.exempt_reason ? (
          <div>
            <dt>{tx("Reason for no forced submit")}</dt>
            <dd dir="auto">{log.exempt_reason}</dd>
          </div>
        ) : null}
        <div>
          <dt>{tx("Rule acknowledged")}</dt>
          <dd>
            {log.acknowledged_at
              ? tx.time(formatDayTime(log.acknowledged_at))
              : log.limit === null
                ? tx("Not needed (no forced submit)")
                : tx("Not acknowledged")}
          </dd>
        </div>
        <div>
          <dt>{tx("Submitted by")}</dt>
          <dd>{reason || tx("Not recorded (older attempt)")}</dd>
        </div>
        <div>
          <dt>{tx("Exits")}</dt>
          <dd>{exitSummary(log)}</dd>
        </div>
      </dl>
      {unsent ? (
        <p className="asm-exit-note" data-unsent>
          {unsent}
        </p>
      ) : null}
      {log.exits.length === 0 ? (
        <p className="asm-exit-note">{tx("The person never left the exam page.")}</p>
      ) : (
        <table className="asm-exit-table">
          <caption className="sr-only">{tx("Each time the person left the exam page")}</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{tx("Left at")}</th>
              <th scope="col">{tx("Returned at")}</th>
              <th scope="col">{tx("Time away")}</th>
              <th scope="col">{tx("Counted")}</th>
            </tr>
          </thead>
          <tbody>
            {log.exits.map((exit, index) => (
              <tr key={`${exit.left_at}-${index}`}>
                <td>{index + 1}</td>
                <td>
                  <time dateTime={exit.left_at} title={tx.time(formatDayTime(exit.left_at))}>
                    {timeText(exit.left_at)}
                  </time>
                </td>
                <td>
                  <time
                    dateTime={exit.returned_at}
                    title={tx.time(formatDayTime(exit.returned_at))}
                  >
                    {timeText(exit.returned_at)}
                  </time>
                </td>
                <td>{awayText(exit.seconds_away)}</td>
                <td data-counted={exit.counted}>{exitCountedText(exit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
