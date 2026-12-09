import { AlertCircle, Camera, Trash2 } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { PHOTO_ACCEPT } from "@/lib/hc/people";
import type { Employee } from "@/lib/hc/types";

import { useHc } from "./store";
import { PersonAvatar } from "./ui";

/**
 * The single photo control for an employee. It writes the shared employee record, so the
 * directory, the profile and the HR Manager workspace all show the same picture.
 */
export function PhotoControl({
  employee,
  size = 80,
  children,
}: {
  employee: Employee;
  size?: number;
  /** Identity text shown beside the avatar, above the photo actions. */
  children?: ReactNode;
}) {
  const { setEmployeePhoto, removeEmployeePhoto } = useHc();
  const input = useRef<HTMLInputElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const uid = useId();

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const result = await setEmployeePhoto(employee.id, file);
    setBusy(false);
    // Overtaken by a reset, removal or newer choice: leave the current messages alone.
    if (result.status !== "stale") {
      setError(result.status === "rejected" ? result.message : null);
      setNote(result.status === "applied" ? `Photo updated for ${employee.name}.` : "");
    }
    // Allow choosing the same file again after a failure.
    if (input.current) input.current.value = "";
  }

  return (
    <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-3" data-testid="photo-control">
      <PersonAvatar employee={employee} size={size} />
      <div className="min-w-0 flex-[1_1_11rem]">
        {children}
        <div className={children ? "mt-3 flex flex-wrap gap-2" : "flex flex-wrap gap-2"}>
          <input
            ref={input}
            id={`${uid}-file`}
            type="file"
            accept={PHOTO_ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-label={`Photo file for ${employee.name}`}
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <Button
            ref={changeButton}
            type="button"
            variant="outline"
            size="sm"
            className="h-auto min-h-11 max-w-full whitespace-normal px-[min(0.75rem,3vw)] py-2"
            disabled={busy}
            aria-describedby={error ? `${uid}-error` : `${uid}-hint`}
            onClick={() => input.current?.click()}
          >
            <Camera aria-hidden="true" />
            Change photo
          </Button>
          {employee.photoUrl ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-auto min-h-11 max-w-full whitespace-normal px-[min(0.75rem,3vw)] py-2"
              onClick={() => {
                removeEmployeePhoto(employee.id);
                setError(null);
                setNote(`Photo removed for ${employee.name}. Initials are shown.`);
                changeButton.current?.focus();
              }}
            >
              <Trash2 aria-hidden="true" />
              Remove photo
            </Button>
          ) : null}
        </div>
        {error ? (
          <p
            id={`${uid}-error`}
            role="alert"
            className="mt-1.5 flex max-w-md gap-1.5 text-sm font-semibold text-destructive"
          >
            <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{error} The previous photo was kept.</span>
          </p>
        ) : (
          <p id={`${uid}-hint`} className="mt-1.5 max-w-md text-sm text-muted-foreground">
            JPEG, PNG or WebP, up to 2 MB. Stays in this browser tab only.
          </p>
        )}
        <p className="sr-only" role="status">
          {note}
        </p>
      </div>
    </div>
  );
}
