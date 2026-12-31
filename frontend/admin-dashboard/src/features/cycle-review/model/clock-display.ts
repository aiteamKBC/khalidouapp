import { duration } from "./ledger";
import { difference, type Observation } from "./overview";
export const exact = (value?: number | null) => duration(value, true);
export function gapText(d: Observation) {
  const seconds = difference(d);
  if (seconds == null) return "—";
  return (seconds < 0 ? "−" : "") + exact(Math.abs(seconds));
}
