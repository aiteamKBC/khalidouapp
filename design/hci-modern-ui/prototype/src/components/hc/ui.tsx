import { Link } from "@tanstack/react-router";
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  CircleDot,
  Search,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { initials } from "@/lib/hc/format";
import type { DisplayStatus, Employee } from "@/lib/hc/types";
import { cn } from "@/lib/utils";

/* ---------- Avatar ---------- */

export function PersonAvatar({
  employee,
  size = 40,
  className,
}: {
  employee: Pick<Employee, "name" | "photoUrl">;
  size?: number;
  className?: string;
}) {
  // Remember which URL failed, so a newly chosen photo is tried again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl !== null && failedUrl === employee.photoUrl;
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailedUrl(employee.photoUrl);
  }, [employee.photoUrl]);
  const rem = `${size / 16}rem`;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary font-semibold text-secondary-foreground ring-1 ring-border",
        className,
      )}
      style={{ width: rem, height: rem, fontSize: `${Math.max(size * 0.36, 12) / 16}rem` }}
    >
      {initials(employee.name)}
      {employee.photoUrl && !failed ? (
        <img
          ref={ref}
          src={employee.photoUrl}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(employee.photoUrl)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
}

export function EmployeeIdentity({
  employee,
  secondary,
  size = 40,
}: {
  employee: Employee;
  secondary?: ReactNode;
  size?: number;
}) {
  return (
    <Link
      to="/employees/$employeeId"
      params={{ employeeId: employee.id }}
      className="group -mx-2 flex min-h-11 min-w-0 items-center gap-3 rounded-xl px-2 py-1 transition-colors duration-150 hover:bg-accent"
    >
      <PersonAvatar employee={employee} size={size} />
      <span className="min-w-0">
        <span className="block truncate font-semibold text-foreground group-hover:underline">
          {employee.name}
        </span>
        <span className="block truncate text-sm text-muted-foreground">
          {secondary ?? employee.jobTitle}
        </span>
      </span>
    </Link>
  );
}

/* ---------- Pills ---------- */

export type Tone = "success" | "warning" | "danger" | "neutral" | "info" | "rose";

const TONES: Record<Tone, string> = {
  success: "bg-success-soft text-success-soft-foreground",
  warning: "bg-warning-soft text-warning-soft-foreground",
  danger: "bg-danger-soft text-danger-soft-foreground",
  neutral: "bg-muted text-muted-foreground",
  info: "bg-secondary text-secondary-foreground",
  rose: "bg-rose-soft text-rose-soft-foreground",
};

export function Pill({
  tone = "neutral",
  icon: Icon,
  children,
  className,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-sm font-semibold",
        TONES[tone],
        className,
      )}
    >
      {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0" /> : null}
      {children}
    </span>
  );
}

const STATUS: Record<DisplayStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  completed: { label: "Completed", tone: "success", icon: CheckCircle2 },
  in_progress: { label: "In progress", tone: "info", icon: CircleDot },
  not_started: { label: "Not started", tone: "neutral", icon: Circle },
  overdue: { label: "Overdue", tone: "danger", icon: AlertCircle },
};

export function StatusPill({ status }: { status: DisplayStatus }) {
  const s = STATUS[status];
  return (
    <Pill tone={s.tone} icon={s.icon}>
      {s.label}
    </Pill>
  );
}

/* ---------- Progress ---------- */

export function ProgressBar({
  value,
  max,
  label,
  className,
  onPanel = false,
}: {
  value: number;
  max: number;
  label: string;
  className?: string;
  onPanel?: boolean;
}) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "block h-2 w-full overflow-hidden rounded-full",
        onPanel ? "bg-panel-track" : "bg-secondary",
        className,
      )}
    >
      <span
        className={cn(
          "block h-full rounded-full transition-[width] duration-200",
          onPanel ? "bg-panel-fill" : "bg-primary",
        )}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}

/* ---------- Form controls ---------- */

export interface Option {
  value: string;
  label: string;
}

/** Custom listbox filter. "all" is the cleared value. */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel = "All",
  className,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  options: Option[];
  allLabel?: string;
  className?: string;
}) {
  const known = value && options.some((o) => o.value === value) ? value : "all";
  return (
    <Select value={known} onValueChange={(v) => onChange(v === "all" ? undefined : v)}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          "h-auto min-h-11 w-auto min-w-0 max-w-full gap-[min(0.5rem,2vw)] whitespace-normal rounded-xl border-input bg-card px-[min(0.75rem,3vw)] py-2 text-[0.9375rem] shadow-none [&>span]:line-clamp-none [&>svg]:shrink-0",
          known !== "all" && "border-primary bg-secondary font-semibold",
          className,
        )}
      >
        <span className="min-w-0 text-left">
          <span className="mr-1.5 font-normal text-muted-foreground">{label}</span>
          {/* lets the value move to its own line instead of splitting a word */}
          <wbr />
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent className="rounded-xl shadow-raised">
        <SelectItem value="all" className="min-h-11 rounded-lg text-[0.9375rem]">
          {allLabel}
        </SelectItem>
        {options.map((o) => (
          <SelectItem
            key={o.value}
            value={o.value}
            className="min-h-11 rounded-lg text-[0.9375rem]"
          >
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const inputClass =
  "h-11 w-full rounded-xl border border-input bg-card px-3 text-base text-foreground placeholder:text-muted-foreground transition-colors duration-150 hover:border-primary/50 aria-[invalid=true]:border-destructive";

export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <label className={cn("relative block min-w-0", className)}>
      <span className="sr-only">{label}</span>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(inputClass, "pl-9")}
      />
    </label>
  );
}

/* ---------- Layout ---------- */

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 max-w-[44rem]">
        {eyebrow ? <div className="mb-2">{eyebrow}</div> : null}
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight sm:text-[2rem]">
          {title}
        </h1>
        {description ? <p className="mt-1.5 text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 [&>a]:h-auto [&>a]:min-h-11 [&>a]:max-w-full [&>a]:whitespace-normal [&>a]:py-2 [&>button]:h-auto [&>button]:min-h-11 [&>button]:max-w-full [&>button]:whitespace-normal [&>button]:py-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-[1.3125rem] font-bold leading-snug tracking-tight">{children}</h2>
      {aside}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-[min(1.5rem,5vw)] py-12 text-center [&>*]:max-w-full [&_:is(button,a)]:h-auto [&_:is(button,a)]:min-h-11 [&_:is(button,a)]:max-w-full [&_:is(button,a)]:whitespace-normal [&_:is(button,a)]:py-2">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <div>
        <p className="text-lg font-bold">{title}</p>
        <p className="mx-auto mt-1 max-w-md text-muted-foreground">{body}</p>
      </div>
      {action}
    </div>
  );
}

/** Scroll container so a wide table never widens the page. */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto rounded-[inherit]"
    >
      {children}
    </div>
  );
}

export const th =
  "px-4 py-3 text-left text-sm font-semibold text-muted-foreground whitespace-nowrap first:pl-5 last:pr-5";
export const td = "px-4 py-3 align-middle first:pl-5 last:pr-5";
export const tr = "border-t border-border/70 transition-colors duration-150 hover:bg-muted/50";

export function Field({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-semibold tnum">{value}</dd>
      {hint ? <dd className="text-sm text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

export interface TabDef {
  value: string;
  label: string;
  count?: number;
}

/** Tab strip; the selected tab lives in the URL, so the parent supplies value and onChange. */
export function TabStrip({
  label,
  tabs,
  value,
  onChange,
  idPrefix,
}: {
  label: string;
  tabs: TabDef[];
  value: string;
  onChange: (value: string) => void;
  idPrefix: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 overflow-x-auto border-b border-border"
      onKeyDown={(e) => {
        const i = tabs.findIndex((t) => t.value === value);
        const next =
          e.key === "ArrowRight"
            ? (i + 1) % tabs.length
            : e.key === "ArrowLeft"
              ? (i - 1 + tabs.length) % tabs.length
              : -1;
        const target = tabs[next];
        if (target) {
          e.preventDefault();
          onChange(target.value);
          refs.current[next]?.focus();
        }
      }}
    >
      {tabs.map((t, i) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${t.value}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${t.value}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.value)}
            className={cn(
              "relative -mb-px inline-flex min-h-11 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-3 font-semibold transition-colors duration-150 -outline-offset-2",
              selected
                ? "border-rose text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.count !== undefined ? (
              <span className="rounded-full bg-secondary px-2 py-0.5 text-sm text-secondary-foreground tnum">
                {t.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  idPrefix,
  value,
  children,
}: {
  idPrefix: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`${idPrefix}-panel-${value}`}
      aria-labelledby={`${idPrefix}-tab-${value}`}
      className="page-enter pt-5"
    >
      {children}
    </div>
  );
}
