// Spec 021: red "Force-submitted" chip on result rows (Results, the person
// tables of Employees, Candidates and the profile, and the marking queue).
// Icon and word together: the colour is never the only signal. The hint is
// in the text too (visually hidden), not only a mouse tooltip, so keyboard and
// screen reader users get it. Translated pages pass `label` and `hint`.
import { LogOut } from "lucide-react";
import { isForced, type SubmitReasonFields } from "../../model/exit-rule";
import "./exit-rule.css";

export function ForcedChip({
  row,
  label = "Force-submitted",
  hint = "Submitted automatically: the person left the exam page too many times.",
}: {
  row: SubmitReasonFields | null | undefined;
  label?: string;
  hint?: string;
}) {
  if (!isForced(row)) return null;
  return (
    <span className="asm-forced-chip" title={hint}>
      <LogOut aria-hidden="true" />
      {label}
      <span className="sr-only">. {hint}</span>
    </span>
  );
}
