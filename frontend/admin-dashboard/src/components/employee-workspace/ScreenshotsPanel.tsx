import { lazy, Suspense, useId, useState } from "react";
import type { PortalScreenshot, PortalSummary } from "@/api/employee-portal";
import { ProtectedImage } from "@/components/ProtectedImage";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useEmployeeScreenshotHistory } from "@/features/employee-workspace/queries/useEmployeeScreenshotHistory";

const DayDetails = lazy(() => import("./DayDetails"));

export default function ScreenshotsPanel({ token, summary }: { token: string; summary: PortalSummary }) {
  const today = summary.todayTimeline.date;
  const [mode, setMode] = useState<"day" | "month">("day");
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [page, setPage] = useState(1);
  const [showTimeline, setShowTimeline] = useState(false);
  const [preview, setPreview] = useState<PortalScreenshot | null>(null);
  const id = useId();
  const screenshots = useEmployeeScreenshotHistory(token, mode, mode === "day" ? day : month, page, today);
  const zone = screenshots.data?.timezone ?? summary.todayTimeline.timezone;
  const timestamp = (value: string) => new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, dateStyle: "medium", timeStyle: "medium",
  }).format(new Date(value));
  const reset = () => { setPage(1); setPreview(null); };
  const openDay = (capturedAt: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(capturedAt));
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    setDay(`${part("year")}-${part("month")}-${part("day")}`);
    setMode("day"); setShowTimeline(true); reset();
  };
  const pagination = (
    <nav className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm" aria-label="Screenshot pages">
      <button type="button" className="rounded-lg border border-ew-line bg-ew-card px-3 py-2 text-sm font-medium text-ew-plum disabled:cursor-not-allowed disabled:opacity-40" disabled={page <= 1 || screenshots.isFetching}
        onClick={() => { setPage(page - 1); setPreview(null); }}>Newer screenshots</button>
      <span role="status">Page {page} of {screenshots.data?.pages ?? "…"} · {screenshots.data?.total ?? "…"} screenshots</span>
      <button type="button" className="rounded-lg border border-ew-line bg-ew-card px-3 py-2 text-sm font-medium text-ew-plum disabled:cursor-not-allowed disabled:opacity-40"
        disabled={!screenshots.data || page >= screenshots.data.pages || screenshots.isFetching}
        onClick={() => { setPage(page + 1); setPreview(null); }}>Older screenshots</button>
    </nav>
  );
  return (
    <section className="k-card p-3.5" aria-label="My screenshot history">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-ew-heading text-sm font-semibold text-ew-plum">My screenshots</h2>
          <p className="mt-1 text-xs text-ew-muted">Browse every available capture, newest first. Times in {zone}.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={`${id}-view`} className="k-field-label">View</label>
            <select id={`${id}-view`} className="k-input" value={mode}
              onChange={(event) => { setMode(event.target.value as "day" | "month"); reset(); }}>
              <option value="day">Day</option><option value="month">Calendar month</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-date`} className="k-field-label">{mode === "day" ? "Date" : "Month"}</label>
            <input id={`${id}-date`} type={mode === "day" ? "date" : "month"} className="k-input"
              value={mode === "day" ? day : month} max={mode === "day" ? today : today.slice(0, 7)}
              onChange={(event) => {
                if (!event.target.value) return;
                if (mode === "day") setDay(event.target.value); else setMonth(event.target.value);
                reset();
              }} />
          </div>
        </div>
      </div>
      {mode === "day" ? (
        <div className="mb-4">
          <button type="button" className="rounded-lg border border-ew-line bg-ew-card px-3 py-2 text-sm font-medium text-ew-plum disabled:cursor-not-allowed disabled:opacity-40" aria-expanded={showTimeline}
            onClick={() => setShowTimeline(!showTimeline)}>{showTimeline ? "Hide day timeline" : "Show day timeline"}</button>
          {showTimeline ? <Suspense fallback={<p role="status">Loading day details…</p>}>
            <DayDetails token={token} summary={summary} day={day} showFilter={false} expanded />
          </Suspense> : null}
        </div>
      ) : null}
      {pagination}
      {screenshots.isPending ? <p role="status" className="py-8 text-center text-ew-muted">Loading screenshots…</p> : null}
      {screenshots.isError ? <div role="alert" className="text-sm text-ew-bad">Could not load screenshots. <button className="underline" onClick={() => void screenshots.refetch()}>Try again</button></div> : null}
      {screenshots.data?.total === 0 ? <p className="py-8 text-center text-ew-muted">No screenshots available for this {mode}.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(screenshots.data?.items ?? []).map((shot) => (
          <figure key={shot.id} className="overflow-hidden rounded-xl border border-ew-line">
            <button type="button" className="block w-full cursor-zoom-in" onClick={() => setPreview(shot)}
              aria-label={`Preview screenshot from ${timestamp(shot.captured_at)}`}>
              <ProtectedImage src={shot.thumbnailUrl || shot.fullUrl} authToken={token} alt="Work screenshot"
                className="aspect-video w-full object-cover" />
            </button>
            <figcaption className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs text-ew-muted">
              <time dateTime={shot.captured_at}>{timestamp(shot.captured_at)}</time>
              {mode === "month" ? <button type="button" className="underline" onClick={() => openDay(shot.captured_at)}>Open day</button> : null}
            </figcaption>
          </figure>
        ))}
      </div>
      {(screenshots.data?.total ?? 0) > 24 ? pagination : null}
      <p className="mt-3 text-xs text-ew-muted">Only retained captures are available. Screenshot availability does not determine credited work time. WhatsApp captures are obscured on the device before upload.</p>
      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-6xl"><DialogTitle>Screenshot preview</DialogTitle>
          {preview ? <><ProtectedImage src={preview.fullUrl} authToken={token} eager alt="Full work screenshot preview"
            className="max-h-[75vh] w-full rounded-lg object-contain" /><p className="text-xs text-muted-foreground">{timestamp(preview.captured_at)} · {zone}</p></> : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
