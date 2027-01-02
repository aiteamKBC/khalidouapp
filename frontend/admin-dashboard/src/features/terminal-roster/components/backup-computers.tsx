import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PairCommand, Review } from "../api";

type Props = {
  station: NonNullable<Review["connection"]>;
  busy: boolean;
  submit: (command: PairCommand) => Promise<unknown>;
};

export function BackupComputers({ station, busy, submit }: Props) {
  const tx = useAdminText();
  const [digits, setDigits] = useState("");
  const [removing, setRemoving] = useState<string>();
  if (!station.failover_ready)
    return (
      <p className="text-sm text-muted-foreground">
        {tx("To add a backup, run Khaliduo HR Build 13 or later on the primary PC first.")}
      </p>
    );
  const backups = station.backups ?? [];
  const active =
    station.reader === station.id ? "Primary PC" : backups.find((b) => b.id === station.reader);
  return (
    <section className="space-y-3 border-t pt-3 text-sm" aria-label={tx("Backup computers")}>
      <p className="font-medium" role="status">
        {typeof active === "string"
          ? tx("Primary PC has control")
          : active
            ? "Backup " + active.id.slice(0, 8) + " has control"
            : tx("Waiting for an approved PC")}
      </p>
      {backups.map(({ id }) => (
        <div className="flex flex-wrap items-center gap-3" key={id}>
          <span className="font-mono">
            {tx("Backup")} {id.slice(0, 8)}
          </span>
          {removing === id ? (
            <>
              <span>{tx("Revoke access for this backup only?")}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setRemoving(undefined)}
              >
                {tx("Cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  if (await submit({ connection_id: id })) setRemoving(undefined);
                }}
              >
                {tx("Revoke backup")}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setRemoving(id)}
            >
              {tx("Remove backup")}
            </Button>
          )}
        </div>
      ))}
      {backups.length < 3 && (
        <details>
          <summary className="cursor-pointer font-medium text-primary">
            {tx("Add a backup PC")}
          </summary>
          <p className="my-2 max-w-2xl text-muted-foreground">
            {tx(
              "On a trusted office PC, open Khaliduo HR Build 13 or later, connect the same MB20 and select Get device number. Only one approved PC at a time can sync the directory and recover missed punches. The number expires in 10 minutes.",
            )}
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || digits.length !== 10) return;
              setDigits("");
              await submit({ device_number: digits, backup_for: station.id });
            }}
          >
            <label className="space-y-1">
              {tx("Backup device number")}
              <Input
                autoComplete="off"
                inputMode="numeric"
                className="font-mono"
                disabled={busy}
                placeholder="00000 00000"
                value={digits}
                onChange={(e) => setDigits(e.target.value.replace(/[^0-9]/g, "").slice(0, 10))}
              />
            </label>
            <Button disabled={busy || digits.length !== 10} type="submit">
              {tx("Approve backup")}
            </Button>
          </form>
        </details>
      )}
    </section>
  );
}
