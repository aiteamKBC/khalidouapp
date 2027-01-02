import { useAdminText } from "@/i18n/admin-text";
import { EmployeeScreenshots } from "@/features/settings/EmployeeScreenshots";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AlertTriangle, Database, Loader2, Save } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { getTrackingSettings, updateTrackingSettings } from "@/api/settings";
import { getScreenshotStorageStatus } from "@/api/screenshots";
import { resolveInitialLoadState } from "@/lib/async-load-state";
import { Progress } from "@/components/ui/progress";
import type { TrackingSettings } from "@/types";
import { useAuth } from "@/lib/auth";
import { permissions } from "@/lib/permissions";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/settings/tracking")({
  component: TrackingSettingsPage,
});

function TrackingSettingsPage() {
  const tx = useAdminText();
  const { can, user } = useAuth();
  const canEdit = can(permissions.settingsManage);
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["tracking-settings", user?.id],
    queryFn: ({ signal }) => getTrackingSettings(signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  });
  const storage = useQuery({
    queryKey: ["screenshot-storage-status"],
    queryFn: ({ signal }) => getScreenshotStorageStatus(signal),
    enabled: canEdit,
    refetchInterval: 60_000,
  });
  const [form, setForm] = useState<TrackingSettings | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (query.data && !form) setForm(query.data);
  }, [query.data, form]);

  const mut = useMutation({
    mutationFn: (next: TrackingSettings) => updateTrackingSettings(next),
    onSuccess: (saved) => {
      setForm(saved);
      toast.success(tx("Settings saved"));
      setDirty(false);
      qc.invalidateQueries({ queryKey: ["tracking-settings"] });
      qc.invalidateQueries({ queryKey: ["employee-capture", user?.id] });
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : tx("Failed to save settings")),
  });

  if (!form) {
    const loadState = resolveInitialLoadState({
      hasData: Boolean(query.data),
      isError: query.isError,
      errorStatus: (query.error as { status?: number } | null)?.status,
    });
    if (loadState === "denied") {
      return (
        <div className="text-sm text-destructive">
          {tx("You do not have permission to view tracking settings.")}
        </div>
      );
    }
    if (loadState === "error") {
      return (
        <div className="flex items-center gap-3 text-sm">
          <span className="text-destructive">{tx("Couldn't load tracking settings.")}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {tx("Retry")}
          </Button>
        </div>
      );
    }
    return <div className="text-sm text-muted-foreground">{tx("Loading settings…")}</div>;
  }

  const update = <K extends keyof TrackingSettings>(k: K, v: TrackingSettings[K]) => {
    setForm({ ...form, [k]: v });
    setDirty(true);
  };

  const invalid =
    Boolean(
      form.pendingRule &&
      (!form.pendingRule.effective_from ||
        !form.pendingRule.cutoff ||
        form.pendingRule.cutoff > "12:59" ||
        !Number.isInteger(form.pendingRule.gap_minutes) ||
        form.pendingRule.gap_minutes < 0 ||
        form.pendingRule.gap_minutes > 120),
    ) ||
    form.idleThresholdMinutes < 1 ||
    form.idleThresholdMinutes > 120 ||
    form.offlineThresholdMinutes < 1 ||
    form.screenshotsPerInterval < 1 ||
    form.screenshotsPerInterval > 2 ||
    form.screenshotRetentionDays !== 30;

  return (
    <div className="studio-page-narrow">
      <PageHeader
        title={tx("Tracking Settings")}
        description={
          canEdit
            ? tx("Configure how Khaliduo tracks activity.")
            : tx("Read-only view. Only General Admins can edit.")
        }
      />

      {user?.isSuperAdmin && <EmployeeScreenshots key={user.id} actor={user.id} />}

      {dirty && (
        <div className="mb-4 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">
          {tx("You have unsaved changes.")}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{tx("Work after midnight")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {form.workdayRule
              ? "Latest rule from " +
                form.workdayRule.effective_from +
                " · " +
                form.workdayRule.cutoff +
                " · maximum gap " +
                form.workdayRule.gap_minutes +
                " min"
              : tx("Calendar days until a rule is scheduled.")}
          </p>
          {canEdit && !form.pendingRule && (
            <Button
              variant="outline"
              type="button"
              onClick={() =>
                update("pendingRule", {
                  cutoff: form.workdayRule?.cutoff ?? "05:00",
                  gap_minutes: form.workdayRule?.gap_minutes ?? 30,
                  effective_from: "",
                })
              }
            >
              {tx("Schedule a change")}
            </Button>
          )}
          {canEdit && form.pendingRule && (
            <fieldset className="grid gap-3 sm:grid-cols-3" disabled={mut.isPending}>
              <Label>
                {tx("First work date")}
                <Input
                  type="date"
                  value={form.pendingRule.effective_from}
                  onChange={(event) =>
                    update("pendingRule", {
                      ...form.pendingRule!,
                      effective_from: event.target.value,
                    })
                  }
                />
              </Label>
              <Label>
                {tx("Work day changes at")}
                <Input
                  type="time"
                  max="12:59"
                  value={form.pendingRule.cutoff}
                  onChange={(event) =>
                    update("pendingRule", { ...form.pendingRule!, cutoff: event.target.value })
                  }
                />
              </Label>
              <Label>
                {tx("Maximum gap (minutes)")}
                <Input
                  type="number"
                  min={0}
                  max={120}
                  value={form.pendingRule.gap_minutes}
                  onChange={(event) =>
                    update("pendingRule", {
                      ...form.pendingRule!,
                      gap_minutes: Number(event.target.value),
                    })
                  }
                />
              </Label>
              <p className="text-xs text-muted-foreground sm:col-span-3">
                {tx(
                  "Choose a future date. Only continued work moves to the previous day. Use 00:00 to stop carrying time. Fixed shifts exclude idle before arrival.",
                )}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => update("pendingRule", undefined)}
              >
                {tx("Cancel rule")}
              </Button>
            </fieldset>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tx("Screenshots")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <ToggleRow
            label={tx("Enable screenshots")}
            hint={tx(
              "Capture at unpredictable times inside each interval. Employees never see the next capture time.",
            )}
          >
            <Switch
              disabled={!canEdit}
              checked={form.screenshotsEnabled}
              onCheckedChange={(v) => update("screenshotsEnabled", v)}
            />
          </ToggleRow>
          <FieldRow label={tx("Screenshot interval")}>
            <Select
              disabled={!canEdit}
              value={String(form.screenshotIntervalMinutes)}
              onValueChange={(v) =>
                update(
                  "screenshotIntervalMinutes",
                  Number(v) as TrackingSettings["screenshotIntervalMinutes"],
                )
              }
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[5, 10, 15, 20, 30].map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n} {tx("minutes")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
          <FieldRow label={tx("Screenshots per interval")}>
            <Select
              disabled={!canEdit}
              value={String(form.screenshotsPerInterval)}
              onValueChange={(value) => update("screenshotsPerInterval", Number(value))}
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">{tx("1 random screenshot")}</SelectItem>
                <SelectItem value="2">{tx("2 random screenshots")}</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
          <ToggleRow
            label={tx("Capture during idle")}
            hint={tx("Still take screenshots when the user is idle.")}
          >
            <Switch
              disabled={!canEdit}
              checked={form.captureDuringIdle}
              onCheckedChange={(v) => update("captureDuringIdle", v)}
            />
          </ToggleRow>
          <FieldRow label={tx("Retention (days)")}>
            <Input
              disabled
              type="number"
              min={30}
              max={30}
              className="w-32"
              value={form.screenshotRetentionDays}
              readOnly
            />
          </FieldRow>
        </CardContent>
      </Card>

      {canEdit && storage.data && (
        <Card className={`mt-6 ${storage.data.healthy ? "" : "border-destructive/40"}`}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {storage.data.healthy ? (
                <Database className="h-5 w-5 text-primary" />
              ) : (
                <AlertTriangle className="h-5 w-5 text-destructive" />
              )}
              {tx("Screenshot storage")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-2xl font-semibold">
                  {storage.data.usedPercent}
                  {tx("% used")}
                </p>
                <p className="text-sm text-muted-foreground">
                  {formatBytes(storage.data.freeBytes)} {tx("free of")}{" "}
                  {formatBytes(storage.data.totalBytes)}
                </p>
              </div>
              <span
                className={`text-sm font-medium ${storage.data.healthy ? "text-success" : "text-destructive"}`}
              >
                {storage.data.healthy ? tx("Healthy") : tx("Action required")}
              </span>
            </div>
            <Progress value={storage.data.usedPercent} />
            <p className="text-xs text-muted-foreground">
              {tx("Warning starts at")} {storage.data.warningPercent}
              {tx("%. Expired screenshots are cleaned automatically every few hours.")}
            </p>
          </CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>{tx("Activity thresholds")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <ToggleRow
            label={tx("Idle threshold")}
            hint={tx(
              "Idle starts after this many complete minutes without keyboard or mouse input. The separate daily paid automatic-idle grace remains 15 minutes.",
            )}
          >
            <Input
              disabled={!canEdit}
              type="number"
              min={1}
              max={120}
              className="w-32"
              value={form.idleThresholdMinutes}
              onChange={(e) => update("idleThresholdMinutes", Number(e.target.value))}
            />
          </ToggleRow>
          <FieldRow label={tx("Offline threshold (minutes)")}>
            <Input
              disabled={!canEdit}
              type="number"
              min={1}
              className="w-32"
              value={form.offlineThresholdMinutes}
              onChange={(e) => update("offlineThresholdMinutes", Number(e.target.value))}
            />
          </FieldRow>
        </CardContent>
      </Card>

      {canEdit && (
        <div className="mt-6 flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={!dirty}
            onClick={() => {
              setForm(query.data!);
              setDirty(false);
            }}
          >
            {tx("Discard")}
          </Button>
          <Button disabled={!dirty || invalid || mut.isPending} onClick={() => mut.mutate(form)}>
            {mut.isPending ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                {tx("Saving…")}
              </>
            ) : (
              <>
                <Save className="h-4 w-4 mr-2" />
                {tx("Save changes")}
              </>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${unit}`;
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
      <Label className="text-sm">{label}</Label>
      {children}
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
      <div>
        <Label className="text-sm">{label}</Label>
        {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
