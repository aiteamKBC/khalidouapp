import { readinessNote } from "../../model/own-device";
import { useTrackerReadiness } from "../../queries/own-device";
import "./own-device.css";

/**
 * Spec 022: beside "Exits allowed". Tracker windows (idle alert, update) can
 * take focus during an exam; trackers from the minimum version on report them
 * so those exits are not counted. Says how many assigned people are below it.
 */
export function TrackerReadinessNote({ instrumentId }: { instrumentId: string }) {
  const readiness = useTrackerReadiness(instrumentId);
  if (!readiness.data) return null;
  return (
    <p
      className="asm-readiness-note"
      data-below={readiness.data.below_count > 0 || undefined}
      role="note"
    >
      {readinessNote(readiness.data)}
    </p>
  );
}
