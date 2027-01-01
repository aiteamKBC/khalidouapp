/** Display-only. Sync always uses the original calendar-day session counters. */
type Snapshot = { date: string; tracked: number; extra: number; manual: number; idle: number };
export type WorkdayDisplay = {
  current: Snapshot; previous?: Snapshot; until?: string;
  checkpoint?: number; started?: string | null;
};

export function visibleWorkday(view: WorkdayDisplay | undefined, today: string, now: number,
  started: string | null, active: number) {
  if (!view || view.current.date !== today) return null;
  const continuing = !!view.previous && now < Date.parse(view.until ?? "");
  const day = continuing ? view.previous! : view.current;
  const delta = view.started === started && view.checkpoint !== undefined
    ? Math.max(0, active - view.checkpoint) : 0;
  // Crossing the cutoff while offline cannot reassign unconfirmed seconds.
  const fresh = !view.previous || continuing;
  const tracked = day.tracked + (fresh ? delta : 0);
  const extra = Math.min(tracked, day.extra + (continuing ? delta : 0));
  return { ...day, continuing, worked: tracked + day.manual, normal: tracked - extra, extra };
}
