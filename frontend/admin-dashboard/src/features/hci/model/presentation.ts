/** Display the same instant in the viewer's explicitly named timezone. */
export function assessmentDate(iso: string): string {
  const formatter = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
  return `${formatter.format(new Date(iso))} (${formatter.resolvedOptions().timeZone})`;
}
