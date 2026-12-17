// Spec 022: the frame of every HR job description page: header, the English
// / Arabic switch (the admin's Assessments choice), the HR-only gate and a few
// small shared pieces (state chip, confirmation dialog).
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/admin/alert-dialog";
import { Button } from "@/components/admin/button";
import { useAuth } from "@/lib/auth";
import { hasHrAuthority } from "@/lib/permissions";
import { LanguageSwitch } from "../../../assessments/components/admin/AssessmentsNav";
import "../../../assessments/components/admin/assessments-admin.css";
import {
  adminAreaProps,
  pickAdminStrings,
  useAdminLanguage,
} from "../../../assessments/i18n/admin";
import { stateTone } from "../../model/states";
import type { FilterState, VersionState } from "../../model/types";
import { useJdStrings } from "./strings";
import "./jd-admin.css";

export function JdPage({
  title,
  description,
  actions,
  back,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  /** "Back to job descriptions" above the header. */
  back?: string;
  children: ReactNode;
}) {
  const { language } = useAdminLanguage();
  const { user } = useAuth();
  const t = useJdStrings();
  const Back = language === "ar" ? ArrowRight : ArrowLeft;
  return (
    <div className="studio-page jd-admin" {...adminAreaProps(language)}>
      <div className="jd-topline">
        {back ? (
          <Link to="/people/job-descriptions" className="jd-back">
            <Back className="h-4 w-4" aria-hidden="true" /> {back}
          </Link>
        ) : (
          <span />
        )}
        <LanguageSwitch />
      </div>
      <PageHeader title={title} description={description} actions={actions} />
      {hasHrAuthority(user) ? (
        children
      ) : (
        <p role="alert" className="jd-note" data-tone="bad">
          {t.noAccess}
        </p>
      )}
    </div>
  );
}

/** State as a word with a colour family (the word always carries the meaning). */
export function StateChip({ state, label }: { state: FilterState | VersionState; label: string }) {
  return (
    <span className="jd-chip" data-tone={stateTone(state)}>
      <span className="jd-chip-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

/** A yes/cancel question with a named action ("Withdraw", "Send to 3 people"). */
export function ConfirmDialog({
  open,
  title,
  body,
  confirm,
  cancel,
  busy,
  confirmDisabled,
  destructive,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  body?: ReactNode;
  confirm: string;
  cancel: string;
  busy?: boolean;
  /** The action cannot run yet (still counting, nothing to do); Cancel stays. */
  confirmDisabled?: boolean;
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { language } = useAdminLanguage();
  return (
    <AlertDialog open={open} onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <AlertDialogContent {...adminAreaProps(language)}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {body ? <AlertDialogDescription aria-live="polite">{body}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{cancel}</AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={busy || confirmDisabled}
            aria-busy={busy || undefined}
            onClick={onConfirm}
          >
            {confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
