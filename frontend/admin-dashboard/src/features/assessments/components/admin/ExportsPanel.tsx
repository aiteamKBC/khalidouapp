// Spec 018: this admin's recent exports (last 7 days, newest first) with
// status, progress and download. Shown under the Results table and the
// candidate list, HR only.
import { useAdminText } from "@/i18n/admin-text";
import { Download } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Progress } from "@/components/ui/progress";
import {
  TTL_HOURS,
  canDownload,
  formatLabel,
  isExpired,
  isRunning,
  peopleText,
  progressIndeterminate,
  progressPercent,
  statusText,
  statusTone,
  type ExportJob,
} from "../../model/exports";
import { useRecentExports } from "../../queries/exports";
import { Badge, QueryState } from "./AdminParts";
import { formatDayTime } from "../../model/list-search";
import { useSaveExport } from "./export-ui";

function jobStatus(tx: ReturnType<typeof useAdminText>, job: ExportJob) {
  if (!tx.rtl || isExpired(job)) return tx.label(statusText(job));
  if (job.status === "running" && !progressIndeterminate(job)) {
    return tx(
      job.kind === "summaries" ? "Writing summaries: {0} of {1}…" : "Building {0} of {1}…",
      job.progress_done,
      job.progress_total,
    );
  }
  if (job.status === "ready" && job.kind === "summaries")
    return tx("Summaries written: {0}", job.row_count);
  if (job.status === "failed" && job.error) return tx("Failed: {0}", job.error);
  return tx.label(statusText(job));
}

/** Status line plus a progress bar while the job is working. */
export function JobProgress({ job }: { job: ExportJob }) {
  const tx = useAdminText();
  const running = isRunning(job);
  // Exports jump from 0 to done, so a running export shows a pulsing full bar.
  const indeterminate = progressIndeterminate(job);
  const percent = indeterminate ? 100 : progressPercent(job);
  return (
    <div className="grid gap-1.5" aria-live="polite">
      <p className="text-sm">{jobStatus(tx, job)}</p>
      {running ? (
        <Progress
          value={percent}
          className={indeterminate ? "h-1.5 animate-pulse motion-reduce:animate-none" : "h-1.5"}
          aria-label={job.kind === "summaries" ? tx("Summaries progress") : tx("Export progress")}
          aria-valuetext={jobStatus(tx, job)}
        />
      ) : null}
    </div>
  );
}

export function ExportsPanel() {
  const tx = useAdminText();
  const list = useRecentExports();
  const { save, savingId } = useSaveExport();
  return (
    <section className="mt-6" aria-labelledby="recent-exports-title">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="recent-exports-title" className="text-sm font-semibold">
          {tx("Your recent exports")}
        </h2>
        <p className="text-xs text-muted-foreground">
          {tx("The last 7 days. Each file can be downloaded for")} {TTL_HOURS} {tx("hours.")}
        </p>
      </div>
      <Card className="p-0">
        <QueryState query={list} subject={tx("your exports")}>
          {(jobs) =>
            jobs.length === 0 ? (
              <p className="px-4 py-5 text-sm text-muted-foreground">
                {tx("No exports in the last 7 days. Use Export above to download results.")}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Export")}</TableHead>
                    <TableHead className="text-right">{tx("People")}</TableHead>
                    <TableHead>{tx("Status")}</TableHead>
                    <TableHead>{tx("Created")}</TableHead>
                    <TableHead>{tx("Expires")}</TableHead>
                    <TableHead>
                      <span className="sr-only">{tx("Download")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.map((job) => (
                    <ExportRow
                      key={job.id}
                      job={job}
                      saving={savingId === job.id}
                      busy={savingId !== undefined}
                      onSave={() => save(job)}
                    />
                  ))}
                </TableBody>
              </Table>
            )
          }
        </QueryState>
      </Card>
    </section>
  );
}

function ExportRow({
  job,
  saving,
  busy,
  onSave,
}: {
  job: ExportJob;
  saving: boolean;
  busy: boolean;
  onSave: () => void;
}) {
  const tx = useAdminText();
  const expired = isExpired(job);
  const summaries = job.kind === "summaries";
  return (
    <TableRow>
      <TableCell className="font-medium">
        {summaries ? tx("AI summaries") : formatLabel(job.format)}
      </TableCell>
      <TableCell className="text-right font-mono-numeric">{peopleText(job.people_count)}</TableCell>
      <TableCell className="min-w-48">
        {isRunning(job) ? (
          <JobProgress job={job} />
        ) : (
          <Badge status={statusTone(job)} label={jobStatus(tx, job)} />
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm">
        {tx.time(formatDayTime(job.created_at))}
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm">
        {summaries || !job.expires_at ? "—" : tx.time(formatDayTime(job.expires_at))}
      </TableCell>
      <TableCell className="text-right">
        {summaries ? null : canDownload(job) ? (
          <Button
            size="sm"
            variant="outline"
            loading={saving}
            disabled={busy && !saving}
            onClick={onSave}
            aria-label={tx(
              "Download {0} of {1}",
              formatLabel(job.format),
              tx.time(formatDayTime(job.created_at)),
            )}
          >
            <Download className="h-4 w-4" /> {tx("Download")}
          </Button>
        ) : expired ? (
          <span className="text-xs text-muted-foreground">{tx("Expired")}</span>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
