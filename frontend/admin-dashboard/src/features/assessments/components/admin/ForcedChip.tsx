// Spec 021: red "Force-submitted" chip on result rows (Results, the person
// tables of Employees, Candidates and the profile, and the marking queue).
// Icon and word together: the colour is never the only signal. The hint is
// in the text too (visually hidden), not only a mouse tooltip, so keyboard and
// screen reader users get it. Translated pages pass `label` and `hint`.
import { useAdminText } from "@/i18n/admin-text";
import { LogOut } from "lucide-react";
import { isForced, type SubmitReasonFields } from "../../model/exit-rule";
import "./exit-rule.css";

export function ForcedChip({
  row,
  label: customLabel,
  hint: customHint,
}: {
  row: SubmitReasonFields | null | undefined;
  label?: string;
  hint?: string;
}) {
  const tx = useAdminText();
  if (!isForced(row)) return null;
  const label = customLabel ?? tx("Force-submitted");
  const hint =
    customHint ?? tx("Submitted automatically: the person left the exam page too many times.");
  return (
    <span className="asm-forced-chip" title={hint}>
      <LogOut aria-hidden="true" />
      {label}
      <span className="sr-only">. {hint}</span>
    </span>
  );
}
