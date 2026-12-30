import { Link } from "@tanstack/react-router";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useState } from "react";
import { Fingerprint, RefreshCw, Search, UsersRound } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { permissions, hasHrAuthority } from "@/lib/permissions";
import { useReview } from "../use-review";

export function FingerprintsPage() {
  const { user, can } = useAuth();
  if (
    !user ||
    !hasHrAuthority(user) ||
    user.dataScope !== "company" ||
    !can(permissions.devicesManage) ||
    !can(permissions.peopleView)
  )
    return <p>Company HR access is required to review terminal names.</p>;
  return <ReviewPage key={user.id} />;
}

type Registration = { number: string; name: string };
type Decision = {
  person: Registration;
  employee: { id: string; name: string; code: string };
  action: "link" | "unlink";
};

function ReviewPage() {
  const { busy, error, filter, data, run } = useReview();
  const { can } = useAuth();
  const manage = can(permissions.peopleManage);
  const [choosing, choose] = useState<Registration>();
  const [decision, confirm] = useState<Decision>();
  const [search, setSearch] = useState("");
  const terminal = filter.tab === "terminal";
  const ready = Boolean(data?.imported_at);
  const [digits, setDigits] = useState("");
  const [disconnect, setDisconnect] = useState<string>();
  const station = data?.connection;
  const status: Record<string, string> = {
    waiting: "Waiting for the HR computer",
    directory: "Directory received",
    range: "Minute sync enabled",
    live: "Live events enabled",
    gap: "Live events only. Earlier records may be missing.",
    offline: "Terminal unavailable",
    clock: "Check terminal time",
  };
  return (
    <div className="space-y-5" aria-busy={busy}>
      <PageHeader
        title="Fingerprints"
        description="Connect one HR computer and link MB20 registrations to employee profiles. Punches are for review only."
        actions={
          <Button variant="outline" disabled={busy} onClick={() => void run(filter)}>
            <RefreshCw className={busy ? "animate-spin" : ""} />
            Refresh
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
            {(["terminal", "employees"] as const).map((tab) => (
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
                {tab === "terminal" ? (
                  <>
                    <Fingerprint />
                    Terminal · {data.count}
                  </>
                ) : (
                  <>
                    <UsersRound />
                    Employees · {data.employees}
                  </>
                )}
              </Button>
            ))}
          </div>
          {choosing && !terminal && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/5 rounded-lg border p-4">
              <div>
                Choose a profile for{" "}
                <strong>
                  #{choosing.number} · <bdi>{choosing.name || "Unnamed"}</bdi>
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
                Cancel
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
                  {decision.action === "link" ? "Confirm profile link" : "Remove profile link?"}
                </DialogTitle>
                <DialogDescription>
                  Check both IDs before you confirm. Recorded hours will stay unchanged.
                </DialogDescription>
                <div className="space-y-3 rounded-lg bg-muted p-4">
                  <div>
                    <p className="text-xs text-muted-foreground">MB20 terminal ID</p>#
                    {decision.person.number} · <bdi>{decision.person.name || "Unnamed"}</bdi>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Khaliduo profile</p>
                    {decision.employee.code} · <bdi>{decision.employee.name}</bdi>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" disabled={busy} onClick={() => confirm(undefined)}>
                    Cancel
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
                    {decision.action === "link" ? "Confirm link" : "Confirm unlink"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            )}
          </Dialog>
          {terminal && (
            <section className="rounded-xl border bg-card p-5 space-y-3">
              {station ? (
                <>
                  <div className="flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-3">
                      <Fingerprint className="text-primary" size={28} />
                      <div>
                        <h2 className="font-semibold">HR computer approved</h2>
                        <p role="status" className="text-sm text-muted-foreground">
                          {status[station.mode] || "Waiting for the HR computer"}
                          {station.last_seen &&
                            " · Last contact " + new Date(station.last_seen).toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setDisconnect(station.id)}
                    >
                      Disconnect
                    </Button>
                  </div>
                  {!station.directory_at && (
                    <p className="text-sm text-muted-foreground">
                      Keep Khaliduo HR running. Names will appear here after the first upload.
                      Select Refresh to check again.
                    </p>
                  )}
                  <Dialog
                    open={disconnect === station.id}
                    onOpenChange={(v) => {
                      if (!v) setDisconnect(undefined);
                    }}
                  >
                    <DialogContent>
                      <DialogTitle>Disconnect this HR computer?</DialogTitle>
                      <DialogDescription>
                        New uploads will stop. Existing names, profile links and punches will
                        remain. A new device number will be needed to reconnect.
                      </DialogDescription>
                      <DialogFooter>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => setDisconnect(undefined)}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="destructive"
                          disabled={busy}
                          onClick={async () => {
                            if (disconnect) await run(filter, { connection_id: disconnect });
                            setDisconnect(undefined);
                          }}
                        >
                          Confirm disconnect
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
                      <h2 className="text-lg font-semibold">Approve an HR computer</h2>
                      <p className="text-sm text-muted-foreground">
                        In Khaliduo HR (Build 7 or later), connect the MB20 and select Get device
                        number.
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
                      Device number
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
                      Approve
                    </Button>
                  </form>
                  <p className="text-sm text-muted-foreground">
                    The number expires in 10 minutes. Approve only your own HR computer. Approval
                    allows it to send terminal IDs, names and punch times until disconnected.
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
                    {terminal ? "Terminal registrations" : "Active employees"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {terminal
                      ? "Received " + new Date(data.imported_at!).toLocaleString()
                      : "Company directory"}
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
                    aria-label="Name or number"
                    placeholder="Name or number"
                    maxLength={80}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <Button
                    type="submit"
                    size="icon"
                    variant="outline"
                    disabled={busy}
                    aria-label="Search"
                  >
                    <Search />
                  </Button>
                </form>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-y bg-muted/60 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">{terminal ? "Terminal ID" : "Employee code"}</th>
                      <th className="px-4 py-3">{terminal ? "Terminal name" : "Employee name"}</th>
                      {terminal && <th className="px-4 py-3">Last punch · Cairo</th>}
                      <th className="px-4 py-3">{terminal ? "Employee profile" : "Terminal ID"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.id ?? row.number} className="border-b">
                        <td className="p-4 font-mono">{row.number}</td>
                        <td className="p-4 font-medium">
                          <bdi>{row.name || "Unnamed"}</bdi>
                          {terminal && row.present === false && (
                            <p className="text-xs text-muted-foreground">
                              Registration missing or changed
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
                                      Unlink
                                    </Button>
                                  )}
                                </>
                              ) : manage && row.present !== false ? (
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
                                  Link profile
                                </Button>
                              ) : (
                                "Unlinked"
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
                                Select
                              </Button>
                            ) : (
                              "Unlinked"
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!data.rows.length && (
                <p className="p-6 text-center text-sm text-muted-foreground">No results</p>
              )}
              <div className="flex items-center justify-end gap-3 p-3 text-sm">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || filter.page === 1}
                  onClick={() => void run({ ...filter, page: filter.page - 1 })}
                >
                  Previous
                </Button>
                Page {filter.page}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !data.more}
                  onClick={() => void run({ ...filter, page: filter.page + 1 })}
                >
                  Next
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
