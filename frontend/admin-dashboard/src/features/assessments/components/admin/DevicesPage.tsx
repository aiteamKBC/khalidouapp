import { useState } from "react";
import { Link2, Pencil, Plus, Power } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import type { ExamDevice, PairingCode } from "../../model/contracts";
import { PAIRING_CODE_TTL_MS } from "../../model/admin-codes";
import { errorMessage } from "../../queries/admin-common";
import { useDeviceActions, useExamDevices } from "../../queries/admin-exams";
import { AssessmentsPage, Badge, CodePlate, Empty, Field, QueryState } from "./AdminParts";
import { formatWhen } from "./admin-ui";

const nextName = (devices: readonly ExamDevice[]) => {
  const taken = new Set(devices.map((device) => device.name));
  let index = devices.length + 1;
  while (taken.has(`Device ${index}`)) index += 1;
  return `Device ${index}`;
};

export function DevicesPage() {
  const devices = useExamDevices();
  const actions = useDeviceActions();
  const [naming, setNaming] = useState<{ device: ExamDevice | null; name: string } | null>(null);
  const [pairing, setPairing] = useState<{ device: ExamDevice; code: PairingCode } | null>(null);
  const [disabling, setDisabling] = useState<ExamDevice | null>(null);

  const saveName = () => {
    if (!naming) return;
    const name = naming.name.trim();
    const done = (message: string) => () => {
      toast.success(message);
      setNaming(null);
    };
    if (naming.device)
      actions.update.mutate(
        { id: naming.device.id, body: { name, expected_revision: naming.device.revision } },
        { onSuccess: done("Device renamed.") },
      );
    else actions.create.mutate(name, { onSuccess: done(`${name} added. Pair it next.`) });
  };
  const setStatus = (device: ExamDevice, status: "active" | "disabled") =>
    actions.update.mutate(
      { id: device.id, body: { status, expected_revision: device.revision } },
      {
        onSuccess: () => {
          toast.success(
            status === "disabled" ? `${device.name} disabled.` : `${device.name} enabled.`,
          );
          setDisabling(null);
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't change the device.")),
      },
    );
  const pair = (device: ExamDevice) =>
    actions.pair.mutate(
      { id: device.id, revision: device.revision },
      {
        onSuccess: (code) => setPairing({ device, code }),
        onError: (error) => toast.error(errorMessage(error, "Couldn't create a pairing code.")),
      },
    );
  const nameError = naming && !naming.name.trim() ? "Give the device a name." : null;
  const saving = actions.create.isPending || actions.update.isPending;
  const saveError = actions.create.error ?? actions.update.error;

  return (
    <AssessmentsPage
      title="Exam devices"
      description="Only paired devices can run controlled exams. Each one signs employees in with their own account."
      actions={
        <Button
          onClick={() => setNaming({ device: null, name: nextName(devices.data ?? []) })}
          disabled={!devices.isSuccess}
        >
          <Plus className="h-4 w-4" /> Add device
        </Button>
      }
    >
      <Card className="p-0">
        <QueryState query={devices} subject="exam devices">
          {(rows) =>
            rows.length === 0 ? (
              <div className="p-4">
                <Empty title="No exam devices yet">
                  Add a device, then pair it from the computer employees will sit at.
                </Empty>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Device</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Paired</TableHead>
                    <TableHead>Last seen</TableHead>
                    <TableHead>In use by</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((device) => (
                    <TableRow key={device.id}>
                      <TableCell className="font-medium">{device.name}</TableCell>
                      <TableCell>
                        <Badge
                          status={device.status === "active" ? "active" : "inactive"}
                          label={device.status === "active" ? "Active" : "Disabled"}
                        />
                      </TableCell>
                      <TableCell className="text-sm">
                        {device.paired ? (
                          `Since ${formatWhen(device.credential_issued_at)}`
                        ) : (
                          <span className="text-muted-foreground">Not paired</span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">{formatWhen(device.last_seen_at)}</TableCell>
                      <TableCell className="text-sm">{device.in_use_by ?? "—"}</TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          {device.status === "active" ? (
                            <Button
                              size="sm"
                              loading={
                                actions.pair.isPending && actions.pair.variables?.id === device.id
                              }
                              onClick={() => pair(device)}
                            >
                              <Link2 className="h-4 w-4" /> {device.paired ? "Pair again" : "Pair"}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setNaming({ device, name: device.name })}
                          >
                            <Pencil className="h-4 w-4" /> Rename
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              device.status === "active"
                                ? setDisabling(device)
                                : setStatus(device, "active")
                            }
                          >
                            <Power className="h-4 w-4" />{" "}
                            {device.status === "active" ? "Disable" : "Enable"}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          }
        </QueryState>
      </Card>

      {naming ? (
        <Dialog open onOpenChange={(open) => (!open ? setNaming(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{naming.device ? "Rename device" : "Add an exam device"}</DialogTitle>
              <DialogDescription>
                Use a name HR can find in the room, such as "Device 3".
              </DialogDescription>
            </DialogHeader>
            <Field label="Name" htmlFor="device-name" error={nameError}>
              <Input
                id="device-name"
                maxLength={80}
                value={naming.name}
                onChange={(event) => setNaming({ ...naming, name: event.target.value })}
              />
            </Field>
            {saveError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(saveError, "Couldn't save the device.")}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setNaming(null)}>
                Cancel
              </Button>
              <Button disabled={Boolean(nameError)} loading={saving} onClick={saveName}>
                {naming.device ? "Save name" : "Add device"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {disabling ? (
        <Dialog open onOpenChange={(open) => (!open ? setDisabling(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Disable {disabling.name}?</DialogTitle>
              <DialogDescription>
                Anyone signed in on it is signed out now
                {disabling.in_use_by ? ` (${disabling.in_use_by} is using it)` : ""}. A running exam
                keeps its server timer and is submitted at its deadline.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDisabling(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                loading={actions.update.isPending}
                onClick={() => setStatus(disabling, "disabled")}
              >
                Disable device
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {pairing ? (
        <Dialog open onOpenChange={(open) => (!open ? setPairing(null) : undefined)}>
          <DialogContent className="max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
            <DialogHeader>
              <DialogTitle>Pair {pairing.device.name}</DialogTitle>
              <DialogDescription>
                On the exam device open <b>/exam-station</b> and enter this code.
              </DialogDescription>
            </DialogHeader>
            <CodePlate
              code={pairing.code.pairing_code}
              expiresAt={pairing.code.expires_at}
              ttlMs={PAIRING_CODE_TTL_MS}
            />
            <p className="text-sm text-muted-foreground">
              The code works once, for 10 minutes.
              {pairing.device.paired
                ? " Pairing again signs the old pairing out of this device name."
                : ""}
            </p>
            <DialogFooter>
              <Button onClick={() => setPairing(null)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </AssessmentsPage>
  );
}
