import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Download, Fingerprint, RefreshCw, Upload, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth";
import { permissions } from "@/lib/permissions";
import { cairoDate, readPunches, regularPeriod, type Punch } from "../model/punches";
import { useLedger } from "../use-ledger";
import { SyncHealth } from "./sync-health";
import { ArrivalReport } from "./arrival-report";

type LedgerProps = {
  employeeId?: string;
  onBack?: () => void;
  onWorkday?: (day: string) => void;
  dashboard?: boolean;
};

export function PunchLedger(props: LedgerProps) {
  const tx = useAdminText();
  const [report, show] = useState(props.dashboard ?? !!props.employeeId);
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap gap-2">
        {props.onBack && (
          <Button variant="ghost" onClick={props.onBack}>
            <ArrowLeft /> {tx("Fingerprint directory")}
          </Button>
        )}
        <Button
          aria-pressed={report}
          variant={report ? "default" : "outline"}
          onClick={() => show(true)}
        >
          {tx("Dashboard")}
        </Button>
        <Button
          aria-pressed={!report}
          variant={!report ? "default" : "outline"}
          onClick={() => show(false)}
        >
          {tx("Punch log")}
        </Button>
      </div>
      {report ? (
        <ArrivalReport key={props.employeeId} employeeId={props.employeeId} />
      ) : (
        <Log employeeId={props.employeeId} onWorkday={props.onWorkday} />
      )}
    </div>
  );
}
function Log({ employeeId, onWorkday }: LedgerProps) {
  const tx = useAdminText();
  const { can } = useAuth();
  const { query, result, busy, run, error, receipt } = useLedger(employeeId);
  const [search, setSearch] = useState("");
  const [preview, stage] = useState<Punch[]>();
  const [fileError, fail] = useState("");
  const today = cairoDate();
  const month = query.period.length === 7;
  const regular = regularPeriod(query.period);
  const go = (period: string) => {
    if (period && period >= (period.length === 7 ? "2026-12" : "2026-12-26"))
      void run({ ...query, period, page: 1 });
  };
  return (
    <section className="space-y-4 min-w-0">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold flex gap-2 items-center">
            <Fingerprint className="text-primary" />
            {tx("Fingerprint attendance")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Cairo time · Fingerprints from 30 Dec 2026 · Separate from tracked work and payroll",
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!month && onWorkday && (
            <Button variant="outline" disabled={busy} onClick={() => onWorkday(query.period)}>
              {tx("View tracker for this day")}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => void run(query)}>
            <RefreshCw className={busy ? "animate-spin" : ""} />
            {tx("Refresh")}
          </Button>
          {!employeeId && can(permissions.peopleManage) && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                fail("");
                stage([]);
              }}
            >
              <Upload />
              {tx("Import CSV")}
            </Button>
          )}
          <Button disabled={busy || !result?.total} onClick={() => void run(query, "export")}>
            <Download />
            {tx("Export Excel")}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 rounded-xl border bg-card px-5 py-4 items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            {tx("Recorded punches")}
          </p>
          <p className="text-2xl tabular-nums font-semibold">
            {result ? result.total.toLocaleString() : "—"}
          </p>
        </div>
        <SyncHealth status={result} failed={!!error} />
        <div className="text-xs text-muted-foreground max-w-sm">
          {tx(
            "Repeats within 5 seconds of the first punch are grouped. A missing punch does not establish absence or checkout.",
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {receipt && (
        <p role="status" className="text-sm font-medium">
          {receipt}
        </p>
      )}
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap justify-between gap-3 p-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant={!month ? "default" : "outline"}
              aria-pressed={!month}
              disabled={busy}
              onClick={() => {
                if (month)
                  go(
                    query.period === today.slice(0, 7)
                      ? today
                      : query.period === "2026-12"
                        ? "2026-12-26"
                        : query.period + "-01",
                  );
              }}
            >
              {tx("Day")}
            </Button>
            <Button
              variant={month ? "default" : "outline"}
              aria-pressed={month}
              disabled={busy}
              onClick={() => {
                if (!month) go(query.period.slice(0, 7));
              }}
            >
              {tx("Month")}
            </Button>
            <Input
              aria-label={tx("Attendance period")}
              type={month ? "month" : "date"}
              value={query.period}
              min={month ? "2026-12" : "2026-12-26"}
              max={month ? today.slice(0, 7) : today}
              className="w-auto"
              disabled={busy}
              onChange={(e) => {
                if (e.target.validity.valid) go(e.target.value);
              }}
            />
          </div>
          {!employeeId && (
            <form
              className="flex gap-2 max-w-full"
              onSubmit={(e) => {
                e.preventDefault();
                void run({ ...query, page: 1, search: search.trim() });
              }}
            >
              <Input
                maxLength={80}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={tx("Search punches")}
                placeholder={tx("Employee or terminal ID")}
              />
              <Button
                type="submit"
                variant="outline"
                aria-label={tx("Filter punches")}
                size="icon"
                disabled={busy}
              >
                <Search />
              </Button>
            </form>
          )}
        </div>
        {regular && <p className="px-4 py-3 text-sm font-medium bg-muted/50">{regular}</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-y bg-muted/60 text-xs text-muted-foreground">
              <tr>
                {[
                  "Date",
                  "Punch · Cairo",
                  "Terminal ID",
                  "Confirmed profile",
                  "Daily sequence",
                  "Device code",
                  "Source",
                ].map((title) => (
                  <th key={title} className="whitespace-nowrap px-4 py-3">
                    {tx.label(title)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result?.rows.map((row) => (
                <tr
                  key={row.number + ":" + row.time + ":" + row.kind}
                  className="border-b tabular-nums"
                >
                  <td className="p-4 whitespace-nowrap">{row.time.slice(0, 10)}</td>
                  <td className="p-4 font-semibold">{row.time.slice(11)}</td>
                  <td className="p-4 font-mono">#{row.number}</td>
                  <td className="p-4">
                    {row.id && row.employee ? (
                      <Link
                        to="/employees/$employeeId"
                        params={{ employeeId: row.id }}
                        search={{ tab: "fingerprints" }}
                        className="font-medium text-primary hover:underline"
                      >
                        <bdi>{row.employee}</bdi>
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">{tx("Unassigned")}</span>
                    )}
                  </td>
                  <td className="p-4 whitespace-nowrap">
                    {row.position} {tx("of")} {row.punches}
                    {row.punches === 1 && (
                      <span className="ml-2 text-xs text-amber-700">{tx("Single punch")}</span>
                    )}
                  </td>
                  <td className="p-4">{row.kind}</td>
                  <td className="p-4">{row.origin === "import" ? tx("HR import") : "MB20"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {result && !result.rows.length && (!regular || month) && (
          <div className="space-y-2 p-9 text-center">
            <Fingerprint className="mx-auto text-muted-foreground" size={32} />
            <p className="font-medium">{tx("No punches received for this period")}</p>
            <p className="text-sm text-muted-foreground">
              {employeeId
                ? tx("Only verified profile links are shown here.")
                : tx("Check the date, filter and terminal connection.")}
            </p>
          </div>
        )}
        <div className="flex justify-end gap-3 items-center p-3 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || query.page === 1}
            onClick={() => void run({ ...query, page: query.page - 1 })}
          >
            {tx("Previous")}
          </Button>{" "}
          {tx("Page")} {query.page}
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !result?.more}
            onClick={() => void run({ ...query, page: query.page + 1 })}
          >
            {tx("Next")}
          </Button>
        </div>
      </div>
      <Dialog
        open={Boolean(preview)}
        onOpenChange={(v) => {
          if (!v && !busy) stage(undefined);
        }}
      >
        {preview && (
          <DialogContent>
            <DialogTitle>{tx("Import missing punches")}</DialogTitle>
            <DialogDescription>
              {tx(
                "Choose a CSV from this MB20, in Cairo time. Use up to 2,000 rows from 30 Dec 2026 onward. Only the three fields below are accepted. Existing punches are skipped.",
              )}
            </DialogDescription>
            <code className="rounded-lg bg-muted p-3 text-sm">
              number,occurred_at,kind
              <br />
              007,2026-12-30 10:03:00,0
            </code>
            <Input
              type="file"
              accept=".csv"
              disabled={busy}
              aria-label={tx("Attendance CSV")}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                stage([]);
                fail("");
                if (!file) return;
                if (file.size > 512000) {
                  fail(tx("Use a file smaller than 500 KB."));
                  return;
                }
                try {
                  stage(readPunches(await file.text()));
                } catch (err) {
                  fail(err instanceof Error ? err.message : tx("Check your CSV."));
                }
              }}
            />
            {fileError && (
              <p role="alert" className="text-sm text-destructive">
                {fileError}
              </p>
            )}
            {!!preview.length && (
              <p>
                {preview.length} {tx("rows ·")} {new Set(preview.map((r) => r.number)).size}{" "}
                {tx("terminal IDs · First row #")}
                {preview[0].number} {tx("at")} {preview[0].occurred_at.replace("T", " ")}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => stage(undefined)}>
                {tx("Cancel")}
              </Button>
              <Button
                disabled={busy || !preview.length}
                onClick={async () => {
                  await run(
                    { period: preview[0].occurred_at.slice(0, 7), page: 1, search: "" },
                    preview,
                  );
                  setSearch("");
                  stage(undefined);
                }}
              >
                {tx("Confirm import")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
