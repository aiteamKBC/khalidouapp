/** Display the same instant in the viewer's explicitly named timezone. */
export function assessmentDate(iso: string): string {
  const formatter = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
  return `${formatter.format(new Date(iso))} (${formatter.resolvedOptions().timeZone})`;
}

/** Bound displayed precision without changing stored scores or later aggregates. */
export function assessmentScore(value: number): string {
  return new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 }).format(value);
}
