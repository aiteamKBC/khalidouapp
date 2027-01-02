import { useAdminText } from "@/i18n/admin-text";
import { Link } from "@tanstack/react-router";
import { SyncHealth } from "./sync-health";
import { BackupComputers } from "./backup-computers";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useEffect, useState } from "react";
import { Fingerprint, RefreshCw, Search, UsersRound, Info } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { permissions, hasHrAuthority } from "@/lib/permissions";
import { PunchLedger } from "./punch-ledger";
import { useReview } from "../use-review";

export function FingerprintsPage() {
  const tx = useAdminText();
  const { user, can } = useAuth();
  if (
    !user ||
    !hasHrAuthority(user) ||
    user.dataScope !== "company" ||
    !can(permissions.devicesManage) ||
    !can(permissions.peopleView)
  )
    return <p>{tx("Company HR access is required to review terminal names.")}</p>;
  return <ReviewPage key={user.id} />;
}

const changeNames: Record<string, string> = {
  renamed: "Name changed",
  missing: "ID missing",
  added: "New ID",
  returned: "ID returned",
  verify: "Waiting for verification",
};

type Registration = { number: string; name: string };
type Decision = {
  person: Registration;
  employee: { id: string; name: string; code: string };
  action: "link" | "unlink";
};

function ReviewPage() {
  const tx = useAdminText();
  const { busy, error, filter, data, run } = useReview();
  const { can } = useAuth();
  const manage = can(permissions.peopleManage);
  const [choosing, choose] = useState<Registration>();
  const [decision, confirm] = useState<Decision>();
  const [search, setSearch] = useState("");
  const terminal = filter.tab !== "employees";
  const changes = filter.tab === "changes";
  const [resolving, resolve] = useState<{
    number: string;
    token: string;
    employee_id: string | null;
    name: string;
    profile?: string;
  }>();
  const [editing, edit] = useState<{
    name: string;
    number?: string;
    employee_id?: string;
    label: string;
  }>();
  const [ledger, showLedger] = useState<"dashboard" | "ledger" | false>(false);
  const paused = Boolean(ledger || choosing || decision || editing || resolving);
  useEffect(() => {
    if (paused || !data?.connection?.directory_at) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void run(filter);
    }, 60000);
    return () => window.clearInterval(timer);
  }, [paused, filter, run, data?.connection?.directory_at]);
  const ready = Boolean(data?.imported_at);
  const [digits, setDigits] = useState("");
  const [disconnect, setDisconnect] = useState<string>();
  const station = data?.connection;
  if (ledger)
    return (
      <PunchLedger
        dashboard={ledger === "dashboard"}
        onBack={() => {
          showLedger(false);
          void run(filter);
        }}
      />
    );
  return (
    <div className="space-y-5" aria-busy={busy}>
      <PageHeader
        title={tx("Fingerprints")}
        description={tx(
          "Connect approved HR computers and link MB20 registrations to employee profiles. Punches are for review only.",
        )}
        actions={
          <Button variant="outline" disabled={busy} onClick={() => void run(filter)}>
            <RefreshCw className={busy ? "animate-spin" : ""} />
            {tx("Refresh")}
          </Button>
        }
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {data && (
        <>
          <div className="flex items-center flex-wrap gap-2">
            <Button disabled={busy} onClick={() => showLedger("dashboard")}>
              <Fingerprint />
              {tx("Fingerprint dashboard")}
            </Button>
            <Button disabled={busy} variant="outline" onClick={() => showLedger("ledger")}>
              <Fingerprint />
              {tx("Attendance")}
            </Button>
            {(["terminal", "employees", "changes"] as const).map((tab) => (
              <Button
                key={tab}
                disabled={busy}
                variant={tab === filter.tab ? "default" : "outline"}
                aria-pressed={tab === filter.tab}
                onClick={() => {
                  choose(undefined);
                  setSearch("");
                  void run({ tab, page: 1, search: "" });
                }}
              >
                {tab === "changes" ? (
                  <>
                    <Info className={data.alerts ? "text-amber-500" : ""} />
                    {tx("Changes ·")} {data.alerts ?? 0}
                  </>
                ) : tab === "terminal" ? (
                  <>
                    <Fingerprint />
                    {tx("Terminal ·")} {data.count}
                  </>
                ) : (
                  <>
                    <UsersRound />
                    {tx("Employees ·")} {data.employees}
                  </>
                )}
              </Button>
            ))}
          </div>
          <Dialog
            open={Boolean(resolving)}
            onOpenChange={(v) => {
              if (!v && !busy) resolve(undefined);
            }}
          >
            {resolving && (
              <DialogContent>
                <DialogTitle>
                  {tx("Review terminal ID #")}
                  {resolving.number}
                </DialogTitle>
                <DialogDescription>
                  {tx(
                    "Check the registration before clearing this alert. If it belongs to a different person, cancel and unlink the old profile first.",
                  )}
                </DialogDescription>
                <p className="rounded-lg bg-muted p-4">
                  <bdi>{resolving.name || tx("Unnamed")}</bdi> ·{" "}
                  <bdi>{resolving.profile || tx("Unlinked")}</bdi>
                </p>
                <DialogFooter>
                  <Button variant="outline" disabled={busy} onClick={() => resolve(undefined)}>
                    {tx("Cancel")}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      await run(
                        { ...filter, page: 1 },
                        {
                          action: "acknowledge",
                          number: resolving.number,
                          employee_id: resolving.employee_id,
                          token: resolving.token,
                        },
                      );
                      resolve(undefined);
                    }}
                  >
                    {resolving.employee_id ? tx("Keep current link") : tx("Mark reviewed")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            )}
          </Dialog>
          <Dialog
            open={Boolean(editing)}
            onOpenChange={(v) => {
              if (!v && !busy) edit(undefined);
            }}
          >
            {editing && (
              <DialogContent>
                <DialogTitle>{tx("Directory label")}</DialogTitle>
                <DialogDescription>
                  {tx(
                    "Shown in Fingerprints only. This will not change the terminal, role, or attendance.",
                  )}
                </DialogDescription>
                <label className="grid gap-2">
                  <bdi>{editing.name || editing.number}</bdi>
                  <select
                    className="rounded-md border bg-background p-2"
                    value={editing.label}
                    onChange={(e) => edit({ ...editing, label: e.target.value })}
                  >
                    <option value="">{tx("No label")}</option>
                    {["IT", "Sales", "Remote", "Terminal only"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <DialogFooter>
                  <Button variant="outline" disabled={busy} onClick={() => edit(undefined)}>
                    {tx("Cancel")}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      await run(filter, {
                        action: "label",
                        expected_name: editing.name,
                        number: editing.number,
                        employee_id: editing.employee_id,
                        label: editing.label || null,
                      });
                      edit(undefined);
                    }}
                  >
                    {tx("Save label")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            )}
          </Dialog>
          {choosing && !terminal && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/5 rounded-lg border p-4">
              <div>
                {tx("Choose a profile for")}{" "}
                <strong>
                  #{choosing.number} · <bdi>{choosing.name || tx("Unnamed")}</bdi>
                </strong>
              </div>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  choose(undefined);
                  setSearch("");
                  void run({ tab: "terminal", page: 1, search: "" });
                }}
              >
                {tx("Cancel")}
              </Button>
            </div>
          )}
          <Dialog
            open={Boolean(decision)}
            onOpenChange={(open) => {
              if (!busy && !open) confirm(undefined);
            }}
          >
            {decision && (
              <DialogContent>
                <DialogTitle>
                  {decision.action === "link"
                    ? tx("Confirm profile link")
                    : tx("Remove profile link?")}
                </DialogTitle>
                <DialogDescription>
                  {tx("Check both IDs before you confirm. Recorded hours will stay unchanged.")}
                </DialogDescription>
                <div className="space-y-3 rounded-lg bg-muted p-4">
                  <div>
                    <p className="text-xs text-muted-foreground">{tx("MB20 terminal ID")}</p>#
                    {decision.person.number} · <bdi>{decision.person.name || tx("Unnamed")}</bdi>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{tx("Khaliduo profile")}</p>
                    {decision.employee.code} · <bdi>{decision.employee.name}</bdi>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" disabled={busy} onClick={() => confirm(undefined)}>
                    {tx("Cancel")}
                  </Button>
                  <Button
                    disabled={busy}
                    variant={decision.action === "link" ? "default" : "destructive"}
                    onClick={async () => {
                      const done = await run(
                        { tab: "terminal", page: 1, search: decision.person.number },
                        {
                          action: decision.action,
                          employee_id: decision.employee.id,
                          expected_name: decision.person.name,
                          number: decision.person.number,
                        },
                      );
                      if (done) {
                        setSearch(decision.person.number);
                        choose(undefined);
                      }
                      confirm(undefined);
                    }}
                  >
                    {decision.action === "link" ? tx("Confirm link") : tx("Confirm unlink")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            )}
          </Dialog>
          {filter.tab === "terminal" && (
            <section className="rounded-xl border bg-card p-5 space-y-3">
              {station ? (
                <>
                  <div className="flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-3">
                      <Fingerprint className="text-primary" size={28} />
                      <div>
                        <h2 className="font-semibold">{tx("Primary HR computer approved")}</h2>
                        <SyncHealth status={station} failed={!!error} />
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setDisconnect(station.id)}
                    >
                      {station.backups?.length ? tx("Disconnect all") : tx("Disconnect")}
                    </Button>
                  </div>
                  <BackupComputers
                    key={station.id}
                    station={station}
                    busy={busy}
                    submit={(command) => run(filter, command)}
                  />
                  {!station.directory_at && (
                    <p className="text-sm text-muted-foreground">
                      {tx(
                        "Keep Khaliduo HR running. Names will appear here after the first upload. Select Refresh to check again.",
                      )}
                    </p>
                  )}
                  <Dialog
                    open={disconnect === station.id}
                    onOpenChange={(v) => {
                      if (!v) setDisconnect(undefined);
                    }}
                  >
                    <DialogContent>
                      <DialogTitle>{tx("Disconnect all approved HR computers?")}</DialogTitle>
                      <DialogDescription>
                        {tx(
                          "The primary and all backups will stop uploading. Existing names, profile links and punches will remain. A new device number will be needed to reconnect.",
                        )}
                      </DialogDescription>
                      <DialogFooter>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => setDisconnect(undefined)}
                        >
                          {tx("Cancel")}
                        </Button>
                        <Button
                          variant="destructive"
                          disabled={busy}
                          onClick={async () => {
                            if (disconnect) await run(filter, { connection_id: disconnect });
                            setDisconnect(undefined);
                          }}
                        >
                          {tx("Confirm disconnect")}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-3">
                    <div className="rounded-lg bg-primary/10 text-primary p-2">
                      <Fingerprint size={28} />
                    </div>
                    <div>
                      <h2 className="text-lg font-semibold">{tx("Approve an HR computer")}</h2>
                      <p className="text-sm text-muted-foreground">
                        {tx(
                          "In Khaliduo HR (Build 7 or later), connect the MB20 and select Get device number.",
                        )}
                      </p>
                    </div>
                  </div>
                  <form
                    className="flex flex-wrap items-end gap-3"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (digits.length !== 10 || busy) return;
                      setDigits("");
                      setSearch("");
                      await run(
                        { tab: "terminal", page: 1, search: "" },
                        { device_number: digits },
                      );
                    }}
                  >
                    <label className="space-y-1 text-sm font-medium">
                      {tx("Device number")}
                      <Input
                        className="max-w-full font-mono text-base tracking-widest"
                        autoComplete="off"
                        inputMode="numeric"
                        value={digits}
                        onChange={(e) =>
                          setDigits(e.target.value.replace(/[^0-9]/g, "").slice(0, 10))
                        }
                        placeholder="00000 00000"
                        disabled={busy}
                      />
                    </label>
                    <Button disabled={busy || digits.length !== 10} type="submit">
                      {tx("Approve")}
                    </Button>
                  </form>
                  <p className="text-sm text-muted-foreground">
                    {tx(
                      "The number expires in 10 minutes. Approve only your own HR computer. Approval allows it to send terminal IDs, names and punch times until disconnected.",
                    )}
                  </p>
                </>
              )}
            </section>
          )}
          {(!terminal || ready) && (
            <section className="overflow-hidden rounded-xl border bg-card">
              <div className="flex flex-wrap items-center gap-3 justify-between p-4">
                <div>
                  <h2 className="font-semibold">
                    {changes
                      ? tx("Changes to review")
                      : terminal
                        ? tx("Terminal registrations")
                        : tx("Active employees")}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {changes
                      ? tx(
                          "A missing ID and a new ID may belong to different people. Review both before linking.",
                        )
                      : terminal
                        ? "Last directory update " + new Date(data.imported_at!).toLocaleString()
                        : tx("Company directory")}
                  </p>
                </div>
                <form
                  className="flex max-w-full gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run({ ...filter, page: 1, search: search.trim() });
                  }}
                >
                  <Input
                    aria-label={tx("Name or number")}
                    placeholder={tx("Name or number")}
                    maxLength={80}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <Button
                    type="submit"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    aria-label={tx("Search")}
                  >
                    <Search />
                  </Button>
                </form>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="border-y bg-muted/60 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">
                        {terminal ? tx("Terminal ID") : tx("Employee code")}
                      </th>
                      <th className="px-4 py-3">
                        {terminal ? tx("Terminal name") : tx("Employee name")}
                      </th>
                      {terminal && <th className="px-4 py-3">{tx("Last punch · Cairo")}</th>}
                      <th className="px-4 py-3">
                        {terminal ? tx("Employee profile") : tx("Terminal ID")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.id ?? row.number} className="border-b">
                        <td className="p-4 font-mono">{row.number}</td>
                        <td className="p-4 font-medium">
                          <bdi>{row.name || tx("Unnamed")}</bdi>
                          {row.label && (
                            <span className="ml-2 rounded-md bg-muted px-2 py-1 text-xs">
                              {row.label}
                            </span>
                          )}
                          {row.change && (
                            <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                              <p className="flex items-center gap-2">
                                <Info size={15} />
                                {changeNames[row.change.kind] ?? tx("Review change")}
                              </p>
                              {row.change.before != null && row.change.before !== row.name && (
                                <p className="mt-1">
                                  {tx("Previously")} <bdi>{row.change.before || tx("Unnamed")}</bdi>
                                </p>
                              )}
                              {row.change.at && (
                                <p className="text-xs font-normal">
                                  {new Date(row.change.at).toLocaleString()}
                                </p>
                              )}
                              {manage &&
                                (row.employee && !row.present ? (
                                  <p className="text-xs">
                                    {tx("Check the old link before removing it.")}
                                  </p>
                                ) : (
                                  <Button
                                    className="mt-2"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy || row.change.kind === "verify"}
                                    onClick={() =>
                                      resolve({
                                        token: row.change!.token,
                                        number: row.number,
                                        employee_id: row.employee?.id ?? null,
                                        name: row.name,
                                        profile: row.employee?.name,
                                      })
                                    }
                                  >
                                    {tx("Review change")}
                                  </Button>
                                ))}
                            </div>
                          )}
                          {manage && !row.change && row.present !== false && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="ml-1 text-xs text-muted-foreground"
                              disabled={busy}
                              onClick={() =>
                                edit({
                                  name: row.name,
                                  ...(terminal ? { number: row.number } : { employee_id: row.id }),
                                  label: row.label ?? "",
                                })
                              }
                            >
                              {row.label ? tx("Edit label") : tx("Add label")}
                            </Button>
                          )}
                          {terminal && row.present === false && !row.change && (
                            <p className="text-xs text-muted-foreground">
                              {tx("Registration missing or changed")}
                            </p>
                          )}
                        </td>
                        {terminal && (
                          <td className="p-4 tabular-nums">
                            {row.last_punch?.replace("T", " ") || "—"}
                          </td>
                        )}
                        <td className="p-4">
                          <div className="flex flex-wrap items-center gap-2">
                            {terminal ? (
                              row.employee ? (
                                <>
                                  <Link
                                    className="font-medium text-primary underline-offset-4 hover:underline"
                                    to="/employees/$employeeId"
                                    params={{ employeeId: row.employee.id }}
                                  >
                                    <bdi>{row.employee.name}</bdi> · {row.employee.code}
                                  </Link>
                                  {manage && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={busy}
                                      onClick={() =>
                                        confirm({
                                          person: row,
                                          employee: row.employee!,
                                          action: "unlink",
                                        })
                                      }
                                    >
                                      {tx("Unlink")}
                                    </Button>
                                  )}
                                </>
                              ) : manage && row.present !== false && !row.change ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  onClick={async () => {
                                    if (await run({ tab: "employees", search: "", page: 1 })) {
                                      setSearch("");
                                      choose(row);
                                    }
                                  }}
                                >
                                  {tx("Link profile")}
                                </Button>
                              ) : (
                                tx("Unlinked")
                              )
                            ) : row.linked ? (
                              "#" + row.linked
                            ) : choosing && manage && row.id ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  confirm({
                                    person: choosing,
                                    employee: { id: row.id!, name: row.name, code: row.number },
                                    action: "link",
                                  })
                                }
                              >
                                {tx("Select")}
                              </Button>
                            ) : (
                              tx("Unlinked")
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!data.rows.length && (
                <p className="p-6 text-center text-sm text-muted-foreground">
                  {changes ? tx("No changes to review") : tx("No results")}
                </p>
              )}
              <div className="flex items-center justify-end gap-3 p-3 text-sm">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || filter.page === 1}
                  onClick={() => void run({ ...filter, page: filter.page - 1 })}
                >
                  {tx("Previous")}
                </Button>
                {tx("Page")} {filter.page}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !data.more}
                  onClick={() => void run({ ...filter, page: filter.page + 1 })}
                >
                  {tx("Next")}
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
