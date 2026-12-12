import { Link } from "@tanstack/react-router";
import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/admin/button";
import { StatusBadge, type AnyStatus } from "@/components/admin/status-badge";
import type { PageMeta } from "../../model/contracts";
import { visibleSections, type AdminSectionKey } from "../../model/admin-access";
import { codeGroups, countdown, spokenCode } from "../../model/admin-codes";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage } from "../../queries/admin-common";
import "./assessments-admin.css";

export function SectionNav() {
  const access = useAssessmentAccess();
  const sections = visibleSections(access.data);
  if (sections.length <= 1) return null;
  return (
    <nav className="asm-nav" aria-label="Assessments">
      {sections.map((section) => (
        <Link
          key={section.key}
          to={section.path}
          activeOptions={{ exact: section.key === "overview", includeSearch: false }}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  );
}

export function AssessmentsPage({
  title,
  description,
  actions,
  children,
}: {
  section?: AdminSectionKey;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="studio-page">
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
  const pages = meta.pages ?? Math.max(1, Math.ceil(meta.total / Math.max(1, meta.page_size)));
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
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/** Ticks once a second while mounted. */
export function useNow(active = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/** Large one-time code with a draining countdown (exam codes and pairing codes). */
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
      <div className="asm-code-digits" aria-label={`Code ${spokenCode(code)}`}>
        {codeGroups(code).map((group, index) => (
          <span key={index} aria-hidden="true">
            {group}
          </span>
        ))}
      </div>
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

export const formatWhen = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

export const formatDay = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

export function RtlText({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div dir="rtl" lang="ar" className={`asm-rtl ${className}`}>
      {children}
    </div>
  );
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
