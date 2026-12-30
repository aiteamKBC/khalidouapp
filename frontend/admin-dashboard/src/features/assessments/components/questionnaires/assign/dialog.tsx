// The dialog frame of the spec 024 screens: laid out in the admin's chosen
// language, wide enough for a form, scrolling inside the screen.
import { useState, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { adminAreaProps, useAdminLanguage } from "../../../i18n/admin";
import "../../admin/assessments-admin.css";
import "./assign.css";

export function QuestionnaireDialog({
  title,
  description,
  wide = false,
  busy = false,
  close,
  footer,
  children,
}: {
  title: string;
  description?: string;
  wide?: boolean;
  /** While saving, Escape and the outside click don't close it. */
  busy?: boolean;
  close: () => void;
  footer: ReactNode;
  children?: ReactNode;
}) {
  const { language } = useAdminLanguage();
  // Opened from state, so the dialog has no trigger of its own to go back to.
  const [opener] = useState(() => document.activeElement);
  return (
    <Dialog open onOpenChange={(open) => (!open && !busy ? close() : undefined)}>
      <DialogContent
        {...adminAreaProps(language)}
        className={`qs-dialog ${wide ? "max-w-3xl" : "max-w-lg"}`}
        onCloseAutoFocus={(event) => {
          if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
          event.preventDefault();
          opener.focus();
        }}
        {...(description ? {} : { "aria-describedby": undefined })}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
