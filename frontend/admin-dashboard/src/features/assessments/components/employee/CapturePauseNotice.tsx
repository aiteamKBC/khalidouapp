// Shown instead of survey or check-in questions until his desktop confirms
// that screenshots are paused, or once the pause time limit is used up.
import { capMinutes, type CapturePauseGate } from "../../model/employeeAssessments";

export function CapturePauseNotice({
  gate,
  capSeconds,
  saved,
}: {
  gate: Exclude<CapturePauseGate, "off" | "ready">;
  capSeconds: number | null;
  /** What happens to answers already given on this page. */
  saved: string;
}) {
  if (gate === "limit")
    return (
      <div role="alert" className="px-3.5 py-5">
        <p className="text-[14px] font-semibold text-ew-plum">The questions are hidden now</p>
        <p className="mt-1 max-w-[62ch] text-[12.5px] text-ew-ink-2">
          Screenshots can be paused for
          {capSeconds ? ` ${capMinutes(capSeconds)} minutes` : " a limited time"} in total for
          this, and that time is used up. {saved}
        </p>
      </div>
    );
  return (
    <div role="status" aria-live="polite" className="px-3.5 py-5">
      <p className="text-[14px] font-semibold text-ew-plum">Pausing screenshots on your computer…</p>
      <p className="mt-1 max-w-[62ch] text-[12.5px] text-ew-ink-2">
        The questions appear as soon as your Khaliduo desktop app confirms the pause, usually
        within a few seconds. Keep this page open and in front.
      </p>
    </div>
  );
}
