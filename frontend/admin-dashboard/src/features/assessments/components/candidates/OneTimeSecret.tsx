import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy, EyeOff } from "lucide-react";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { secretGroups, spokenSecret } from "../../model/candidate-view";
import "./candidates.css";

// Spec 014 one-time panels. The secret lives only in the parent's state while
// this is open; closing calls onClose, the parent drops it, and nothing here
// keeps a copy (no cache, storage, URL or log).

/** The slip itself: grouped characters, read aloud as single characters. */
function Slip({ value, label, forWhom }: { value: string; label: string; forWhom: string }) {
  return (
    <div className="cand-slip">
      <span className="cand-slip-for">{forWhom}</span>
      <div
        className="cand-slip-value"
        aria-label={`${label}: ${spokenSecret(value)}`}
        data-testid="one-time-secret"
        data-long={value.replace(/[-\s]/g, "").length > 8}
      >
        {secretGroups(value).map((group, index) => (
          <span key={index} aria-hidden="true">
            {group}
          </span>
        ))}
      </div>
    </div>
  );
}

function CopyButton({ value, what }: { value: string; what: string }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <>
      <Button variant="outline" onClick={() => void copy()}>
        {copied === "yes" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied === "yes" ? "Copied" : `Copy ${what}`}
      </Button>
      <span className="sr-only" aria-live="polite">
        {copied === "yes"
          ? `${what} copied`
          : copied === "failed"
            ? `Couldn't copy. Select the ${what} and copy it by hand.`
            : ""}
      </span>
    </>
  );
}

function ShownOnce({ children }: { children: ReactNode }) {
  return (
    <div className="cand-once" role="note">
      <EyeOff aria-hidden="true" />
      <p className="m-0">{children}</p>
    </div>
  );
}

/** After "Add candidate" and "Reset password". */
export function PasswordPanel({
  candidateName,
  password,
  fresh,
  onClose,
}: {
  candidateName: string;
  password: string;
  /** True right after creating the candidate. */
  fresh: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            {fresh ? `${candidateName} is added` : `New password for ${candidateName}`}
          </DialogTitle>
          <DialogDescription>
            He opens the exam link in any browser and signs in with his email and this password.
            Give it to him at the interview.
          </DialogDescription>
        </DialogHeader>
        <Slip value={password} label="Temporary password" forWhom="Temporary password" />
        <ShownOnce>
          <b>Shown once.</b> It will not be shown again or emailed. If it's lost, create a new one;
          the old one then stops working.
          {fresh
            ? null
            : " The password he had before no longer works, and any exam session he had open has ended."}
        </ShownOnce>
        <DialogFooter className="gap-2 sm:justify-between">
          <CopyButton value={password} what="password" />
          <Button onClick={onClose}>Done, hide the password</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
