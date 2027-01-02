import { useAdminText } from "@/i18n/admin-text";
import { useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  getDeductionPolicies,
  saveDeductionPolicy,
  type DeductionPolicy,
  type LatenessBracket,
} from "@/api/deductions";
import { useAuth } from "@/lib/auth";
import { hasHrAuthority, permissions } from "@/lib/permissions";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/admin/button";
import DeductionReport from "@/components/deductions/DeductionReport";
import { cairoToday } from "@/lib/company-date";

export const Route = createFileRoute("/_app/deductions")({ component: DeductionsPage });

function DeductionsPage() {
  const tx = useAdminText();
  const { user, can } = useAuth();
  const allowed = hasHrAuthority(user) && can(permissions.payrollView);
  const rules = useQuery({
    queryKey: ["deductions", "policies"],
    queryFn: ({ signal }) => getDeductionPolicies(signal),
    enabled: allowed,
  });
  if (!allowed)
    return <p role="alert">{tx("HR payroll access is required to view deductions.")}</p>;
  return (
    <div className="space-y-6">
      <PageHeader
        title={tx("Deductions")}
        description={tx(
          "Set lateness rules and follow the accumulated deductions for every employee.",
        )}
      />
      {rules.isPending ? (
        <p role="status">{tx("Loading deduction rules…")}</p>
      ) : rules.isError ? (
        <p role="alert">
          {tx("Could not load rules.")}{" "}
          <button className="underline" onClick={() => void rules.refetch()}>
            {tx("Retry")}
          </button>
        </p>
      ) : (
        <>
          <PolicyEditor
            key={rules.data[0]?.id ?? "new"}
            policies={rules.data}
            canManage={can(permissions.payrollManage) && user?.dataScope === "company"}
          />
          <DeductionReport />
        </>
      )}
    </div>
  );
}

function PolicyEditor({
  policies,
  canManage,
}: {
  policies: DeductionPolicy[];
  canManage: boolean;
}) {
  const tx = useAdminText();
  const today = cairoToday();
  const current = policies.find((p) => p.starts_on <= today);
  const [startsOn, setStartsOn] = useState(today);
  const [enabled, setEnabled] = useState(current?.enabled ?? true);
  const [brackets, setBrackets] = useState<LatenessBracket[]>(
    current?.brackets.length
      ? current.brackets
      : [{ after_minutes: 30, deduct_days: 0.5, note: "Late arrival" }],
  );
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () => saveDeductionPolicy({ starts_on: startsOn, enabled, brackets }),
    onSuccess: () => {
      toast.success(tx("Deduction rules saved. Matching lateness is applied automatically."));
      void client.invalidateQueries({ queryKey: ["deductions"] });
      void client.invalidateQueries({ queryKey: ["payroll"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const update = (index: number, values: Partial<LatenessBracket>) =>
    setBrackets(brackets.map((b, i) => (i === index ? { ...b, ...values } : b)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  return (
    <section className="admin-card space-y-5 p-5">
      <div>
        <h2 className="text-lg font-semibold">{tx("Lateness rules")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {current
            ? tx(
                "Current policy: {0}, effective {1}.",
                current.enabled ? "automatic deductions enabled" : "disabled",
                current.starts_on,
              )
            : tx("Automatic deductions have not been enabled yet.")}{" "}
          {tx("Example: 30 minutes → 0.5 day; 60 minutes → 1 day.")}
        </p>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={!canManage || save.isPending} className="space-y-4 disabled:opacity-60">
          <div className="flex flex-wrap items-center gap-5">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              {tx("Apply deductions automatically")}
            </label>
            <label className="flex items-center gap-2 text-sm">
              {tx("Effective from")}
              <input
                required
                aria-label={tx("Policy effective date")}
                type="date"
                min={today}
                value={startsOn}
                onChange={(e) => setStartsOn(e.target.value)}
                className="rounded-md border bg-transparent p-2"
              />
            </label>
          </div>
          {brackets.map((b, i) => (
            <div key={i} className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
              <label className="grid gap-1 text-sm">
                {tx("Late at least (minutes)")}
                <input
                  required
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  className="w-40 rounded-md border bg-transparent p-2"
                  value={b.after_minutes || ""}
                  onChange={(e) => update(i, { after_minutes: Number(e.target.value) })}
                />
              </label>
              <label className="grid gap-1 text-sm">
                {tx("Deduct (days)")}
                <input
                  required
                  type="number"
                  min={0.01}
                  max={30}
                  step={0.01}
                  className="w-36 rounded-md border bg-transparent p-2"
                  value={b.deduct_days || ""}
                  onChange={(e) => update(i, { deduct_days: Number(e.target.value) })}
                />
              </label>
              <label className="grid flex-1 gap-1 text-sm">
                {tx("Reason")}
                <input
                  maxLength={255}
                  className="min-w-40 rounded-md border bg-transparent p-2"
                  value={b.note}
                  onChange={(e) => update(i, { note: e.target.value })}
                />
              </label>
              <Button
                type="button"
                variant="outline"
                aria-label={tx("Remove bracket {0}", i + 1)}
                onClick={() => setBrackets(brackets.filter((_, index) => index !== i))}
              >
                <Trash2 size={16} />
              </Button>
            </div>
          ))}
          <div className="flex gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={brackets.length >= 50}
              onClick={() =>
                setBrackets([
                  ...brackets,
                  {
                    after_minutes: (brackets.at(-1)?.after_minutes ?? 0) + 30,
                    deduct_days: Number(brackets.at(-1)?.deduct_days ?? 0) + 0.5,
                    note: "Late arrival",
                  },
                ])
              }
            >
              <Plus size={16} />
              {tx("Add bracket")}
            </Button>
            <Button type="submit" disabled={enabled && !brackets.length}>
              {save.isPending ? tx("Saving…") : tx("Save rules")}
            </Button>
          </div>
        </fieldset>
      </form>
      <p className="text-sm text-muted-foreground">
        {tx(
          "The highest matching bracket applies once each day. Thresholds use total lateness, with the attendance grace allowance respected. New rules start today or later and preserve previous days. Half a day is 0.5; one day is 1. Existing manual payroll deductions are additional.",
        )}
      </p>
      {policies.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {tx("Policy history & scheduled rules (")}
            {policies.length})
          </summary>
          <ul className="mt-3 space-y-2 text-sm">
            {policies.map((p) => (
              <li key={p.id} className="rounded border p-3">
                <strong>
                  {p.starts_on}
                  {p.starts_on > today ? " " + tx("(scheduled)") : ""}
                </strong>{" "}
                ·{" "}
                {p.enabled
                  ? p.brackets
                      .map((b) => tx("≥ {0} min → {1} day", b.after_minutes, b.deduct_days))
                      .join(tx.rtl ? "، " : "; ")
                  : tx("Disabled")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
