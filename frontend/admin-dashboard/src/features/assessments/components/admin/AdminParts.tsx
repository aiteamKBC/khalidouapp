import type { UseQueryResult } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Copy, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/admin/button";
import { StatusBadge, type AnyStatus } from "@/components/admin/status-badge";
import type { PageMeta } from "../../model/contracts";
import type { AdminSectionKey } from "../../model/admin-access";
import { codeGroups, countdown, spokenCode } from "../../model/admin-codes";
import { adminAreaProps, useAdminLanguage } from "../../i18n/admin";
import { errorMessage } from "../../queries/admin-common";
import { useNow } from "./admin-ui";
import { AssessmentsNav } from "./AssessmentsNav";
import "./assessments-admin.css";

/** Spec 019: the two-level navigation (kept under its old name for callers). */
export const SectionNav = AssessmentsNav;

export function AssessmentsPage({
  title,
  description,
  actions,
  translated = false,
  children,
}: {
  section?: AdminSectionKey;
  title: string;
  description?: string;
  actions?: ReactNode;
  /**
   * Spec 019: the page shows its text in the admin's chosen language, so with
   * Arabic it is laid out right to left. Untranslated pages stay English LTR.
   * See i18n/admin.ts for how a page opts in.
   */
  translated?: boolean;
  children: ReactNode;
}) {
  const { language } = useAdminLanguage();
  const area = translated ? adminAreaProps(language) : adminAreaProps("en");
  return (
    <div className="studio-page" {...area}>
      <PageHeader title={title} description={description} actions={actions} />
      <SectionNav />
      {children}
    </div>
  );
}

/** Pending / error-with-retry / data. Never renders zeroes for a failed read. */
export function QueryState<T>({
  query,
  subject,
  children,
}: {
  query: UseQueryResult<T>;
  subject: string;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending)
    return (
      <p role="status" className="py-6 text-sm text-muted-foreground">
        Loading {subject}…
      </p>
    );
  if (query.isError && query.data === undefined)
    return <ErrorNote error={query.error} subject={subject} retry={() => void query.refetch()} />;
  return (
    <>
      {query.isError ? (
        <ErrorNote error={query.error} subject={subject} retry={() => void query.refetch()} stale />
      ) : null}
      {children(query.data as T)}
    </>
  );
}

export function ErrorNote({
  error,
  subject,
  retry,
  stale = false,
}: {
  error: unknown;
  subject: string;
  retry?: () => void;
  stale?: boolean;
}) {
  return (
    <div
      role="alert"
      className="my-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
    >
      <p className="font-medium">
        {stale
          ? `Couldn't refresh ${subject}. Showing the last loaded copy.`
          : `Couldn't load ${subject}.`}
      </p>
      <p className="mt-1 text-muted-foreground">
        {errorMessage(error, "The server didn't answer.")}
      </p>
      {retry ? (
        <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
          <RefreshCw className="h-4 w-4" /> Try again
        </Button>
      ) : null}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-5 py-8 text-center">
      <p className="text-sm font-medium">{title}</p>
      {children ? (
        <div className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{children}</div>
      ) : null}
    </div>
  );
}

export function Pager({ meta, onPage }: { meta: PageMeta; onPage: (page: number) => void }) {
  const pages = Math.max(
    1,
    meta.total_pages || Math.ceil(meta.total / Math.max(1, meta.page_size)),
  );
  if (pages <= 1) return null;
  return (
    <div className="admin-pagination mt-3 flex items-center justify-between text-xs text-muted-foreground">
      <span>
        Page {meta.page} of {pages} ({meta.total} in all)
      </span>
      <div className="admin-pagination-controls flex gap-1">
        <button
          type="button"
          disabled={meta.page <= 1}
          onClick={() => onPage(meta.page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft />
        </button>
        <button
          type="button"
          disabled={meta.page >= pages}
          onClick={() => onPage(meta.page + 1)}
          aria-label="Next page"
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  );
}

export function Badge({ status, label }: { status: string; label: string }) {
  return <StatusBadge status={status as AnyStatus} label={label} />;
}

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  errorId,
  announce = true,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor?: string;
  /** id of the error text, for the input's aria-describedby. */
  errorId?: string;
  /** false when one summary region announces the form's errors instead. */
  announce?: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
      {error ? (
        <p id={errorId} className="text-xs text-destructive" role={announce ? "alert" : undefined}>
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/** Large one-time code with a draining countdown (employee exam codes). */
export function CodePlate({
  code,
  expiresAt,
  ttlMs,
}: {
  code: string;
  expiresAt: string;
  ttlMs: number;
}) {
  const now = useNow();
  const state = countdown(expiresAt, now, ttlMs);
  return (
    <div className="asm-code" data-expired={state.expired}>
      <div
        className="asm-code-digits"
        aria-label={`Code ${spokenCode(code)}`}
        data-testid="one-time-code"
      >
        {codeGroups(code).map((group, index) => (
          <span key={index} aria-hidden="true">
            {group}
          </span>
        ))}
      </div>
      <CopyCode code={code} disabled={state.expired} />
      <div className="asm-timer" data-urgent={state.urgent}>
        <div className="asm-timer-track" aria-hidden="true">
          <div className="asm-timer-fill" style={{ width: `${state.fraction * 100}%` }} />
        </div>
        <div className="asm-timer-label">
          <span>{state.expired ? "Expired" : "Time left"}</span>
          <span role="timer" aria-live={state.urgent ? "polite" : "off"}>
            {state.label}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Copies the code exactly as the server issued it (the exam page accepts it as is). */
function CopyCode({ code, disabled }: { code: string; disabled: boolean }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="asm-code-copy">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => void copy()}
      >
        {copied === "yes" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied === "yes" ? "Copied" : "Copy code"}
      </Button>
      <span className="asm-code-copy-note" aria-live="polite">
        {copied === "failed" ? "Couldn't copy. Select the code and copy it by hand." : ""}
      </span>
    </div>
  );
}

export function RtlText({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div dir="rtl" lang="ar" className={`asm-rtl ${className}`}>
      {children}
    </div>
  );
}
