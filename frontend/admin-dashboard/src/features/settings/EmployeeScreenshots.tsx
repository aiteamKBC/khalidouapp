import { useAdminText } from "@/i18n/admin-text";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { capturePeople, getCapturePreference, setCapturePreference } from "@/api/settings";

export function EmployeeScreenshots({ actor }: { actor: string }) {
  const tx = useAdminText();
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [id, select] = useState("");
  const [open, setOpen] = useState(false);
  const cache = useQueryClient();
  useEffect(() => {
    const timeout = setTimeout(() => setSearch(text.trim()), 250);
    return () => clearTimeout(timeout);
  }, [text]);
  const people = useQuery({
    queryKey: ["capture-people", actor, search],
    enabled: open && !id,
    queryFn: ({ signal }) => capturePeople(search, signal),
    gcTime: 0,
    retry: false,
  });
  const key = ["employee-capture", actor, id];
  const policy = useQuery({
    queryKey: key,
    enabled: !!id,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => getCapturePreference(id, signal),
    refetchInterval: ({ state: { data } }) =>
      data?.revision && data.devices > data.confirmed ? 30_000 : false,
  });
  const change = useMutation({
    mutationFn: ({ enabled, revision }: { enabled: boolean; revision: string | null }) =>
      setCapturePreference(id, enabled, revision),
    onMutate: async () => {
      await cache.cancelQueries({ queryKey: key });
    },
    onSuccess: (result) => cache.setQueryData(key, result),
    onError: () => void policy.refetch(),
  });
  const row = policy.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{tx("Employee screenshots")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {tx(
            "Applies to all devices for one employee. Time tracking stays on. Saved screenshots stay in history.",
          )}
        </p>
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-52 flex-1">
            <Input
              aria-label={tx("Find employee")}
              placeholder={tx("Search by name or employee code")}
              disabled={change.isPending}
              value={text}
              maxLength={100}
              onFocus={() => setOpen(true)}
              onChange={(event) => {
                select("");
                change.reset();
                setOpen(true);
                setText(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") setOpen(false);
              }}
            />
            {open && !id && (
              <div className="max-h-48 overflow-y-auto rounded-md border bg-background text-sm">
                {people.isError ? (
                  <p className="p-2">{tx("Employee search unavailable.")}</p>
                ) : people.isPending || search !== text.trim() ? (
                  <p className="p-2">{tx("Searching…")}</p>
                ) : people.data.length === 0 ? (
                  <p className="p-2">{tx("No matching employees.")}</p>
                ) : (
                  people.data.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className="block w-full px-3 py-2 text-start hover:bg-muted focus:bg-muted"
                      onClick={() => {
                        select(p.id);
                        setText(p.name + " · " + p.code);
                        setOpen(false);
                      }}
                    >
                      {p.name} · {p.code}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          {id && row && (
            <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
              <Switch
                checked={row.enabled}
                disabled={change.isPending || policy.isError}
                aria-label={tx("Employee screenshots")}
                onCheckedChange={(enabled) => change.mutate({ enabled, revision: row.revision })}
              />
              {change.isPending ? tx("Saving…") : row.enabled ? tx("On") : tx("Off")}
            </label>
          )}
        </div>
        <div role="status" className="text-sm text-muted-foreground">
          {id &&
            (policy.isError ? (
              tx("Cannot verify this setting. Select the employee again.")
            ) : change.isError ? (
              tx("Could not save. Check the latest setting before retrying.")
            ) : !row ? (
              tx("Checking devices…")
            ) : (
              <>
                {!row.company_enabled && tx("Company capture is off.") + " "}
                {!row.devices
                  ? tx("No active device.")
                  : row.revision &&
                    (row.devices === row.confirmed
                      ? tx("Confirmed on all active devices.")
                      : "Saved on the server. Waiting for " +
                        (row.devices - row.confirmed) +
                        " of " +
                        row.devices +
                        " devices. Offline devices may still capture.")}
              </>
            ))}
        </div>
      </CardContent>
    </Card>
  );
}
