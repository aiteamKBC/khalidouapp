// Shown instead of survey or check-in questions until his desktop confirms
// that screenshots are paused, or once the pause time limit is used up.
import type { Strings } from "../../i18n";
import type { CapturePauseGate } from "../../model/employeeAssessments";

export function CapturePauseNotice({
  t,
  gate,
  minutes,
  saved,
}: {
  t: Strings;
  gate: Exclude<CapturePauseGate, "off" | "ready">;
  minutes: number | null;
  /** What happens to answers already given on this page. */
  saved: string;
}) {
  if (gate === "limit")
    return (
      <div role="alert" className="ea-pause">
        <p className="ea-pause-title">{t.pauseLimitTitle}</p>
        <p>
          {t.pauseLimitBody(minutes)} {saved}
        </p>
      </div>
    );
  return (
    <div role="status" aria-live="polite" className="ea-pause">
      <span className="ea-pause-pulse" aria-hidden="true" />
      <p className="ea-pause-title">{t.pauseWaitingTitle}</p>
      <p>{t.pauseWaitingBody}</p>
    </div>
  );
}
