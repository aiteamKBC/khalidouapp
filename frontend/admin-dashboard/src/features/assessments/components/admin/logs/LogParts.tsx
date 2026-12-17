// Spec 021 part 3: small pieces shared by the Logs rows and the attempt timeline.
import type { LogsStrings } from "../../../i18n/admin-logs-en";
import { detailLines } from "../../../model/logs";

export function Dash({ said }: { said: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{said}</span>
    </>
  );
}

/** Label and value lines; values keep their own direction (routes, codes, ids). */
export function DetailList({
  t,
  details,
  title,
}: {
  t: LogsStrings;
  details: Record<string, unknown> | null | undefined;
  title?: string;
}) {
  const lines = detailLines(details);
  return (
    <div className="asm-log-detail">
      {title ? <p className="asm-log-detail-title">{title}</p> : null}
      {lines.length === 0 ? (
        <p className="asm-log-quiet">{t.row.noDetail}</p>
      ) : (
        <dl>
          {lines.map((line) => (
            <div key={line.key}>
              <dt>
                <bdi dir="ltr">{line.key}</bdi>
              </dt>
              <dd>
                <bdi dir="auto">{line.value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
