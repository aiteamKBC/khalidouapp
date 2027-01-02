import { useAdminText } from "@/i18n/admin-text";
import type { Sheet } from "../model/punches";

type Health = Pick<Sheet, "mode" | "last_seen" | "last_delivery_at" | "last_device_at">;

const stamp = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString("en-GB", {
        timeZone: "Africa/Cairo",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";

function state(status: Health | null | undefined, failed: boolean) {
  if (failed) return ["Could not refresh sync status", "bg-destructive"];
  if (!status) return ["Checking sync status", "bg-muted-foreground"];
  const { mode, last_seen } = status;
  if (!last_seen) return ["Waiting for the HR computer", "bg-muted-foreground"];
  const age = Date.now() - Date.parse(last_seen);
  const verified = mode === "range" || mode === "checked";
  if (!Number.isFinite(age) || age > (verified || mode === "reconciling" ? 5 : 15) * 60000)
    return ["HR computer overdue · sync not confirmed", "bg-destructive"];
  if (mode === "offline") return ["Terminal disconnected", "bg-destructive"];
  if (mode === "clock") return ["Check terminal clock", "bg-destructive"];
  if (verified)
    return [
      mode === "checked" ? "Connected · log count verified" : "Connected · time range checked",
      "bg-emerald-500",
    ];
  if (mode === "reconciling") return ["Catching up · punches may be delayed", "bg-amber-500"];
  if (mode === "gap" || mode === "live")
    return ["Live only · history may be incomplete", "bg-amber-500"];
  return ["Awaiting terminal check", "bg-amber-500"];
}

export function SyncHealth({ status, failed }: { status?: Health | null; failed: boolean }) {
  const tx = useAdminText();
  const [message, color] = state(status, failed);
  return (
    <div role="status" className="space-y-1">
      <p className="flex items-center gap-2 text-sm font-medium">
        <span aria-hidden="true" className={"size-2 shrink-0 rounded-full " + color} />
        {tx.label(message)}
      </p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {tx("HR contact ·")} {stamp(status?.last_seen)} {tx("· Cairo")}
      </p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {tx("Last new upload ·")} {stamp(status?.last_delivery_at)}
      </p>
      {status?.last_device_at && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {tx("Latest terminal time received ·")} {status.last_device_at.replace("T", " ")}
        </p>
      )}
    </div>
  );
}
