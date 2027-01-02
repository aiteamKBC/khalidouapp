import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Copy, Download, Fingerprint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { hrInstallerUrl, useTerminalCheck } from "../use-check";

function ReportControls() {
  const tx = useAdminText();
  const { busy, code, report, error, run, hide } = useTerminalCheck();
  const [copied, setCopied] = useState(false);
  return (
    <section className="space-y-3 border-t pt-4">
      <p className="text-sm">{tx("Optional company confirmation")}</p>
      <p className="text-sm text-muted-foreground">
        {tx(
          "After a successful connection, paste a one-time code into Khaliduo HR to send a test reference and app version. Check the matching reference here.",
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={busy}
          onClick={() => {
            setCopied(false);
            void run("issue");
          }}
        >
          {tx("Get 10-minute code")}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void run("latest")}>
          {tx("Check latest report")}
        </Button>
      </div>
      {code && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3">
          <code className="select-all break-all text-sm">{code}</code>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            <Copy /> {copied ? tx("Copied") : tx("Copy")}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={hide}>
            {tx("Hide")}
          </Button>
        </div>
      )}
      <div role="status" className="text-sm">
        {busy
          ? tx("Checking…")
          : error
            ? tx("Request failed. Check your connection and access.")
            : report === null
              ? tx("No connection reports yet.")
              : report
                ? "Last report " +
                  report.check_id.slice(0, 8).toUpperCase() +
                  " · " +
                  new Date(report.at).toLocaleString() +
                  " · HR " +
                  report.hr_version
                : null}
      </div>
    </section>
  );
}

export function HrDownload() {
  const tx = useAdminText();
  const { user, can } = useAuth();
  return (
    <section className="space-y-4 rounded-xl border bg-background p-6">
      <div className="flex items-center gap-3">
        <Fingerprint aria-hidden className="size-8 text-primary" />
        <h2 className="text-xl font-semibold">{tx("Khaliduo HR for Windows")}</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        {tx(
          "Install alongside Khaliduo on the office PC. Select Connect to check the MB20 using your saved settings or the default address. If the address has changed, open Connection settings to edit it or choose a QR photo. This check imports no attendance records.",
        )}
      </p>
      <Button asChild variant="outline" size="lg">
        <a href={hrInstallerUrl} download="KhaliduoHRSetup.exe">
          <Download /> {tx("Download Khaliduo HR")}
        </a>
      </Button>
      {user?.dataScope === "company" &&
        (user.isSuperAdmin || user.role === "hr" || user.role === "general_admin") &&
        can("devices.manage") && <ReportControls key={user.id} />}
    </section>
  );
}
