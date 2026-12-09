/** HR calendar dates have no timezone; timestamp deadlines do. */
export function dateLabel(value: string | null, timeZone?: string): string {
  if (!value) return "Not recorded";
  const calendarDate = /^\d{4}-\d{2}-\d{2}$/.test(value);
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: calendarDate ? "UTC" : timeZone,
  }).format(new Date(value));
}
