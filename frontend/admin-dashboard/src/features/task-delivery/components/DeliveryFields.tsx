import type { DeliveryConfig } from "../model/types";
import { ownerSharePercent } from "../model/allocations";

export type MemberChoice = { id: string; name: string };
const input =
  "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";

export default function DeliveryFields({
  value,
  onChange,
  members,
  ownerId,
  sharesOnly = false,
  directOnly = false,
}: {
  value: DeliveryConfig;
  onChange: (value: DeliveryConfig) => void;
  members: MemberChoice[];
  ownerId?: string;
  sharesOnly?: boolean;
  directOnly?: boolean;
}) {
  const change = (patch: Partial<DeliveryConfig>) => onChange({ ...value, ...patch });
  const helpers = value.allocations.filter((row) => row.employee_id !== ownerId);
  const ownerPercent = ownerSharePercent(helpers);
  const share = (id: string, percent: number | null) => {
    const next = helpers.filter((row) => row.employee_id !== id);
    if (percent !== null) next.push({ employee_id: id, percent });
    const remaining = ownerSharePercent(next);
    change({
      allocations: ownerId ? [{ employee_id: ownerId, percent: remaining }, ...next] : next,
    });
  };
  return (
    <fieldset className="space-y-3 rounded-xl border border-border p-4 text-sm">
      <legend className="px-1 font-semibold">
        {sharesOnly ? "Divide the agreed points" : "Assignment and achievement points"}
      </legend>
      {!sharesOnly && (
        <>
          {!directOnly && (
            <label className="block">
              Assignment
              <select
                className={input}
                value={value.mode}
                aria-label="Assignment"
                onChange={(event) =>
                  change({
                    mode: event.target.value as DeliveryConfig["mode"],
                    allocations: [],
                    eligible_employee_ids: [],
                  })
                }
              >
                <option value="direct">Direct assignment</option>
                <option value="selected_auction">Auction for selected team members</option>
                <option value="team_auction">Auction for the whole team</option>
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label>
              {value.mode === "direct" ? "Task points" : "Point ceiling before bonus"}
              <input
                className={input}
                type="number"
                min={1}
                max={1000000}
                step={1}
                required
                value={value.points}
                onChange={(event) => change({ points: Number(event.target.value) })}
              />
            </label>
            <label>
              Complexity
              <select
                className={input}
                value={value.complexity}
                aria-label="Complexity"
                onChange={(event) =>
                  change({ complexity: event.target.value as DeliveryConfig["complexity"] })
                }
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Maximum including a 20% bonus:{" "}
            {(value.points * 1.2).toLocaleString(undefined, { maximumFractionDigits: 2 })} points.
            Shares divide this total.
          </p>
          <label className="block">
            What must pass before acceptance?
            <textarea
              className={input}
              required
              minLength={3}
              maxLength={4000}
              rows={2}
              value={value.acceptance_criteria}
              onChange={(event) => change({ acceptance_criteria: event.target.value })}
              placeholder="List the outputs and checks that make this task complete."
            />
          </label>
          <label className="block">
            Creativity
            <select
              className={input}
              value={value.creativity_mode}
              aria-label="Creativity"
              onChange={(event) =>
                change({ creativity_mode: event.target.value as DeliveryConfig["creativity_mode"] })
              }
            >
              <option value="none">Not required</option>
              <option value="required">Required for acceptance</option>
              <option value="bonus">Opportunity for a bonus</option>
            </select>
          </label>
          {value.creativity_mode !== "none" && (
            <label className="block">
              Expected useful improvement
              <textarea
                className={input}
                required
                minLength={3}
                maxLength={2000}
                rows={2}
                value={value.creativity_criteria ?? ""}
                onChange={(event) => change({ creativity_criteria: event.target.value })}
                placeholder="Describe the improvement and how it will be demonstrated."
              />
            </label>
          )}
          {value.mode !== "direct" && (
            <label className="block">
              Auction closes (optional; default 24 hours)
              <input
                type="datetime-local"
                className={input}
                onChange={(event) =>
                  change({
                    closes_at: event.target.value
                      ? new Date(event.target.value).toISOString()
                      : undefined,
                  })
                }
              />
            </label>
          )}
          {value.mode === "selected_auction" && (
            <div>
              <p className="mb-2 font-medium">Invite from this team</p>
              <div className="max-h-40 space-y-2 overflow-auto">
                {members.map((member) => (
                  <label className="flex items-center gap-2" key={member.id}>
                    <input
                      type="checkbox"
                      checked={value.eligible_employee_ids.includes(member.id)}
                      onChange={(event) =>
                        change({
                          eligible_employee_ids: event.target.checked
                            ? [...value.eligible_employee_ids, member.id]
                            : value.eligible_employee_ids.filter((id) => id !== member.id),
                        })
                      }
                    />
                    {member.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {(sharesOnly || value.mode === "direct") && ownerId && (
        <div>
          <p className="font-medium">Responsible employee: {ownerPercent}%</p>
          <p className="mb-2 text-xs text-muted-foreground">
            Optional helpers from the same team. The total must stay 100%.
          </p>
          <div className="max-h-40 space-y-2 overflow-auto">
            {members
              .filter((member) => member.id !== ownerId)
              .map((member) => {
                const allocation = helpers.find((row) => row.employee_id === member.id);
                return (
                  <div key={member.id} className="flex items-center gap-2">
                    <label className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(allocation)}
                        onChange={(event) => share(member.id, event.target.checked ? 10 : null)}
                      />
                      {member.name}
                    </label>
                    {allocation && (
                      <label className="flex items-center gap-1">
                        <input
                          aria-label={`${member.name} share percent`}
                          className="w-20 rounded border border-border bg-background p-1"
                          type="number"
                          min={0.01}
                          max={99.99}
                          step={0.01}
                          value={Number(allocation.percent)}
                          onChange={(event) => share(member.id, Number(event.target.value))}
                        />
                        %
                      </label>
                    )}
                  </div>
                );
              })}
          </div>
          {ownerPercent <= 0 && (
            <p role="alert" className="text-destructive">
              Leave a positive share for the responsible employee.
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
