import { useAdminText } from "@/i18n/admin-text";
import { Camera, Star, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { formatDurationSeconds } from "@/lib/format";

export function EmployeeMetricCard({
  title,
  icon: Icon,
  totalSeconds,
  activeSeconds,
  idleSeconds,
  points,
  screenshots,
  loading,
}: {
  title: string;
  icon: LucideIcon;
  totalSeconds?: number;
  activeSeconds?: number;
  idleSeconds?: number;
  points?: number;
  screenshots?: number;
  loading: boolean;
}) {
  const tx = useAdminText();
  const available =
    totalSeconds !== undefined && activeSeconds !== undefined && idleSeconds !== undefined;
  const totalForBar = (activeSeconds ?? 0) + (idleSeconds ?? 0);
  const activePercent =
    totalForBar > 0 ? Math.round(((activeSeconds ?? 0) / totalForBar) * 100) : 0;
  const idlePercent = totalForBar > 0 ? Math.max(0, 100 - activePercent) : 0;

  return (
    <Card className="overflow-hidden" role="group" aria-label={tx("{0} time summary", title)}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">{title}</p>
            <CardTitle className="text-3xl">
              {available ? tx.time(formatDurationSeconds(totalSeconds)) : "—"}
            </CardTitle>
          </div>
          <Icon className="h-7 w-7 text-primary" />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {!available ? (
          <p role="status" className="text-sm text-muted-foreground">
            {loading ? tx("Loading recorded time...") : tx("Recorded time unavailable")}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <span className="inline-flex items-center gap-1.5">
                <Star className="h-4 w-4" />
                {(points ?? 0).toFixed(2)} {tx("points")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Camera className="h-4 w-4" />
                {screenshots}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-success" style={{ width: `${activePercent}%` }} />
            </div>
            <div className="space-y-1 text-sm text-muted-foreground">
              <MetricLegend
                label={tx("Worked (counted)")}
                value={tx.time(formatDurationSeconds(activeSeconds ?? 0))}
                color="bg-success"
              />
              <MetricLegend
                label={tx("Idle (not counted)")}
                value={tx.time(formatDurationSeconds(idleSeconds ?? 0))}
                color="bg-slate-400"
              />
              <MetricLegend
                label={tx("Remaining idle share")}
                value={`${idlePercent}%`}
                color="bg-warning"
              />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function MetricLegend({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="inline-flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${color}`} />
        {label}
      </span>
      <span className="font-medium text-foreground">{value}</span>
    </div>
  );
}
