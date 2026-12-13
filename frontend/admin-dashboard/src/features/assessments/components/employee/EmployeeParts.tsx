// Small shared pieces for the employee "My assessments" screens, styled with
// the portal's ew-* tokens so they sit naturally beside the other tabs.
import type { ReactNode } from "react";
import type { Tone } from "../../model/employeeAssessments";

const TONES: Record<Tone, string> = {
  neutral: "bg-ew-bg-2 text-ew-ink-2",
  plum: "bg-ew-plum text-white",
  ok: "bg-ew-ok-2 text-ew-ok",
  warn: "bg-ew-warn-2 text-ew-warn",
  bad: "bg-ew-bad-2 text-ew-bad",
};

export function Chip({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-[3px] text-[10.5px] font-semibold whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function Card({
  title,
  description,
  action,
  children,
  className = "",
  labelledBy,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  labelledBy?: string;
}) {
  return (
    <section className={`k-card overflow-hidden ${className}`} aria-labelledby={labelledBy}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ew-line px-3.5 py-2.5">
          <div className="min-w-0">
            {title && (
              <h2
                id={labelledBy}
                className="font-ew-heading text-[13.5px] font-semibold text-ew-plum"
              >
                {title}
              </h2>
            )}
            {description && <p className="mt-0.5 text-[11.5px] text-ew-muted">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Pending({ label }: { label: string }) {
  return (
    <p role="status" className="px-3.5 py-5 text-[12.5px] text-ew-muted">
      {label}
    </p>
  );
}

export function Failed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 px-3.5 py-4 text-[12.5px]">
      <span className="text-ew-bad">{message}</span>
      <button type="button" onClick={onRetry} className="ea-button-ghost">
        Try again
      </button>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-6 text-center">
      <p className="text-[12.5px] font-semibold text-ew-ink">{title}</p>
      {children && (
        <p className="mx-auto mt-1 max-w-[52ch] text-[11.5px] text-ew-muted">{children}</p>
      )}
    </div>
  );
}

/** 0–10 score as a figure plus a ten-step bar with the pass mark marked. */
export function ScoreBar({
  score,
  passMark,
  label,
}: {
  score: number | null;
  passMark?: number | null;
  label: string;
}) {
  const filled = typeof score === "number" ? Math.round(Math.max(0, Math.min(10, score))) : 0;
  return (
    <div className="ea-scorebar" role="img" aria-label={label}>
      {Array.from({ length: 10 }, (_, index) => (
        <span
          key={index}
          data-on={index < filled || undefined}
          data-pass={passMark && index + 1 === Math.ceil(passMark) ? true : undefined}
        />
      ))}
    </div>
  );
}
