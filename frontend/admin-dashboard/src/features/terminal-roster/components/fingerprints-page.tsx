import { useState } from "react";
import { Copy, Fingerprint, RefreshCw, Search, UsersRound } from "lucide-react";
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

const reasons = { name: "Same name", code: "Same code", similar: "Similar name" };

function Grant({ code, hide }: { code: string; hide: () => void }) {
  const [copy, setCopy] = useState("Copy code");
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted p-3">
      <code className="select-all break-all font-semibold tracking-wide">{code}</code>
      <Button
        size="sm"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setCopy("Copied");
          } catch {
            setCopy("Select code to copy");
          }
        }}
      >
        <Copy />
        {copy}
      </Button>
      <Button variant="ghost" size="sm" onClick={hide}>
        Hide
      </Button>
    </div>
  );
}

function ReviewPage() {
  const { busy, code, error, filter, data, run, hide } = useReview();
  const [search, setSearch] = useState("");
  const terminal = filter.tab === "terminal";
  const ready = Boolean(data?.imported_at);
  return (
    <div className="space-y-5" aria-busy={busy}>
      <PageHeader
        title="Fingerprints"
        description="Compare MB20 registrations with employee profiles. All matches need your approval."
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
          {terminal && !ready ? (
            <section className="rounded-xl border bg-card p-6 space-y-5">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-primary/10 p-3 text-primary">
                  <Fingerprint size={30} />
                </div>
                <div>
                  <h2 className="text-lg font-semibold">Import terminal names</h2>
                  <p className="text-sm text-muted-foreground">
                    Only registration numbers and names are collected.
                  </p>
                </div>
              </div>
              <ol className="list-decimal pl-5 space-y-2 text-sm">
                <li>
                  On the HR computer, get a private pairing code here. It expires in 10 minutes.
                </li>
                <li>
                  Paste it into Khaliduo HR (Build 6 or newer). Select <strong>Import names</strong>{" "}
                  and confirm your company.
                </li>
                <li>
                  Return here and select <strong>Refresh</strong> to review the list.
                </li>
              </ol>
              {code ? (
                <Grant key={code} code={code} hide={hide} />
              ) : (
                <Button disabled={busy} onClick={() => void run("issue")}>
                  Get pairing code
                </Button>
              )}
              <p className="text-xs text-muted-foreground">
                A new code replaces the previous one. Use it only on your HR computer.
              </p>
            </section>
          ) : (
            <section className="overflow-hidden rounded-xl border bg-card">
              <div className="flex flex-wrap items-center gap-3 justify-between p-4">
                <div>
                  <h2 className="font-semibold">
                    {terminal ? "Awaiting review" : "Active employees"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {terminal
                      ? "Received " +
                        new Date(data.imported_at!).toLocaleString() +
                        " · No profiles linked"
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
                      {terminal && <th className="px-4 py-3">Suggested profiles</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.id ?? row.number} className="border-b">
                        <td className="p-4 font-mono">{row.number}</td>
                        <td className="p-4 font-medium">
                          <bdi>{row.name || "Unnamed"}</bdi>
                        </td>
                        {terminal && (
                          <td className="space-y-1 p-4">
                            {row.ambiguous && (
                              <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                                Multiple possibilities
                              </span>
                            )}
                            {row.suggestions?.length ? (
                              row.suggestions.map((p) => (
                                <div className="flex flex-wrap items-center gap-2" key={p.id}>
                                  <bdi>{p.name}</bdi>
                                  <span className="text-muted-foreground">{p.code}</span>
                                  <span className="rounded bg-muted px-2 py-1 text-xs">
                                    {reasons[p.reason]}
                                  </span>
                                </div>
                              ))
                            ) : (
                              <span className="text-muted-foreground">No suggestion</span>
                            )}
                          </td>
                        )}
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
