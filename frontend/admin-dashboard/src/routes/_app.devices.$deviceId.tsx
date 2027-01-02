import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { GraduationCap } from "lucide-react";
import { Button } from "@/components/admin/button";
import { ExamDeviceNote } from "@/components/admin/ExamDeviceNote";
import { MarkExamDeviceDialog } from "@/components/admin/MarkExamDeviceDialog";
import {
  canMarkExamDevice,
  EXAM_DEVICE_TEXT,
  examDeviceNote,
  notExamDeviceText,
} from "@/lib/exam-device";
import { useQuery } from "@tanstack/react-query";
import { BackButton } from "@/components/ui/back-button";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { StatusBadge } from "@/components/admin/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getDevice, listDevices } from "@/api/devices";
import { listEmployees } from "@/api/employees";
import { formatDate, formatRelative } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { retryTransientRequest } from "@/api/client";
import { findOtherOnlineDeviceForEmployee } from "@/lib/device-presence";

export const Route = createFileRoute("/_app/devices/$deviceId")({
  component: DeviceDetailPage,
});

function DeviceDetailPage() {
  const tx = useAdminText();
  const { deviceId } = Route.useParams();
  const auth = useAuth();
  const scope = auth.scopedTeamIds();
  const [marking, setMarking] = useState(false);
  const device = useQuery({
    queryKey: ["device", scope, deviceId],
    queryFn: ({ signal }) => getDevice(deviceId, signal),
    retry: retryTransientRequest,
  });
  const employees = useQuery({
    queryKey: ["employees", scope],
    queryFn: ({ signal }) => listEmployees(scope, signal),
    staleTime: 30_000,
    retry: retryTransientRequest,
  });
  const devices = useQuery({
    queryKey: ["devices", scope],
    queryFn: ({ signal }) => listDevices(scope, signal),
    retry: retryTransientRequest,
  });

  if (!device.data)
    return <div className="text-sm text-muted-foreground">{tx("Loading device...")}</div>;
  const employee = (employees.data ?? []).find((item) => item.id === device.data!.employeeId);
  const otherOnlineDevice = findOtherOnlineDeviceForEmployee(devices.data ?? [], device.data);

  return (
    <div>
      <BackButton fallbackHref="/devices" variant="ghost" size="sm" className="mb-2 -ml-2" />
      <PageHeader
        title={device.data.name}
        description={employee ? tx("Assigned to {0}", employee.name) : undefined}
        actions={
          <div className="flex items-center gap-2">
            {canMarkExamDevice(auth.user, device.data) && (
              <Button variant="outline" size="sm" onClick={() => setMarking(true)}>
                <GraduationCap className="h-4 w-4" aria-hidden="true" />
                {tx.label(EXAM_DEVICE_TEXT.mark)}
              </Button>
            )}
            <StatusBadge status={device.data.status} />
          </div>
        }
      />
      <MarkExamDeviceDialog
        device={marking ? device.data : null}
        employeeName={employee?.name}
        close={() => setMarking(false)}
      />

      {device.data.status === "offline" && otherOnlineDevice && (
        <Alert className="mb-4 border-success/40 bg-success/5">
          <AlertTitle>
            {employee?.name ?? tx("This employee")} {tx("is online on another device")}
          </AlertTitle>
          <AlertDescription>
            {device.data.name} {tx("is offline, but")} {otherOnlineDevice.name}{" "}
            {tx(
              "is reporting now. Employee timesheets combine activity from all of their registered devices.",
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{tx("Device information")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 text-sm">
          <Row k="Operating system" v={device.data.os} />
          <Row k="Agent version" v={`v${device.data.agentVersion}`} />
          <Row k="Registered" v={formatDate(device.data.registeredAt)} />
          <Row k="Last seen" v={formatRelative(device.data.lastSeen)} />
          <Row k="Windows user" v={device.data.windowsUsername ?? "-"} />
          <Row k="Last IP address" v={device.data.lastIpAddress ?? "-"} />
          <Row k="MAC address" v={device.data.macAddress ?? "-"} />
          <Row
            k="Token"
            v={<StatusBadge status={device.data.tokenStatus === "valid" ? "active" : "revoked"} />}
          />
          <Row k="Status" v={<StatusBadge status={device.data.status} />} />
          <Row
            k="Exam device"
            v={
              examDeviceNote(device.data) ? (
                <ExamDeviceNote device={device.data} />
              ) : (
                notExamDeviceText(device.data)
              )
            }
          />
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-border py-2 last:border-0">
      <span className="text-muted-foreground">{k}</span>
      <span>{v}</span>
    </div>
  );
}
