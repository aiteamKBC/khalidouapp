import { useEffect, useRef, type ReactNode } from "react";
import {
  Archive,
  CircleSlash,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  Clock,
  Inbox,
  Info,
  Search,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type {
  HciAsync,
  HciContentState,
  HciPaging,
  HciSearchControl,
  HciSelectControl,
  HciTone,
} from "./types";

const toneIcon: Record<HciTone, LucideIcon> = {
  positive: CircleCheck,
  attention: Clock,
  neutral: CircleDashed,
  muted: CircleMinus,
};

/** State as text plus icon; colour and border style only reinforce it. */
export function HciStatus({
  tone = "neutral",
  icon,
  children,
}: {
  tone?: HciTone;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  const Icon = icon ?? toneIcon[tone];
  return (
    <span className={`hci-status hci-status-${tone}`}>
      <Icon size={18} aria-hidden="true" />
      {children}
    </span>
  );
}

const contentStates: Record<HciContentState, { label: string; tone: HciTone; icon?: LucideIcon }> =
  {
    no_versions: { label: "No versions yet", tone: "neutral", icon: CircleSlash },
    draft: { label: "Draft", tone: "neutral" },
    in_review: { label: "In review", tone: "attention" },
    approved: { label: "Approved", tone: "positive" },
    published: { label: "Published", tone: "positive" },
    retired: { label: "Retired", tone: "muted", icon: Archive },
  };

export function HciContentStatus({ state }: { state: HciContentState }) {
  const { label, tone, icon } = contentStates[state];
  return icon ? (
    <HciStatus tone={tone} icon={icon}>
      {label}
    </HciStatus>
  ) : (
    <HciStatus tone={tone}>{label}</HciStatus>
  );
}

export function HciNote({ children }: { children: ReactNode }) {
  return (
    <div className="hci-note">
      <Info size={22} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

export function HciPageHeader({
  title,
  lead,
  action,
}: {
  title: ReactNode;
  lead?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="hci-page-header">
      <div className="hci-page-heading">
        <HciHeading>{title}</HciHeading>
        {lead ? <p className="hci-lead">{lead}</p> : null}
      </div>
      {action ? <div className="hci-page-action">{action}</div> : null}
    </div>
  );
}

/** Focus the rendered destination, after lazy routing/data has actually mounted it. */
export function HciHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <h1 className="hci-title" tabIndex={-1} ref={heading}>
      {children}
    </h1>
  );
}

export function HciSearchField({
  id,
  label,
  control,
}: {
  id: string;
  label: string;
  control: HciSearchControl;
}) {
  return (
    <div className="hci-field">
      <label htmlFor={id}>{label}</label>
      <div className="hci-search">
        <Search size={20} aria-hidden="true" />
        <input
          id={id}
          type="search"
          className="hci-input"
          value={control.value}
          onChange={(event) => control.onChange(event.target.value)}
          autoComplete="off"
        />
      </div>
    </div>
  );
}

export function HciSelectField({
  id,
  label,
  control,
  emptyLabel,
  disabled = false,
}: {
  id: string;
  label: string;
  control: HciSelectControl;
  emptyLabel: string;
  disabled?: boolean;
}) {
  return (
    <div className="hci-field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="hci-input hci-select"
        value={control.value}
        disabled={disabled}
        onChange={(event) => control.onChange(event.target.value)}
      >
        <option value="">{emptyLabel}</option>
        {control.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function HciPager({
  paging,
  label,
  disabled = false,
}: {
  paging: HciPaging;
  label: string;
  disabled?: boolean;
}) {
  return (
    <nav className="hci-pager" aria-label={label}>
      <button
        type="button"
        className="hci-button"
        onClick={paging.onPrevious}
        disabled={disabled || !paging.hasPrevious}
      >
        <ChevronLeft size={20} aria-hidden="true" />
        Previous
      </button>
      <span className="hci-pager-position">
        Page {paging.page}
        {paging.pageCount ? ` of ${paging.pageCount}` : ""}
      </span>
      <button
        type="button"
        className="hci-button"
        onClick={paging.onNext}
        disabled={disabled || !paging.hasNext}
      >
        Next
        <ChevronRight size={20} aria-hidden="true" />
      </button>
    </nav>
  );
}

export function HciEmpty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="hci-state hci-state-empty">
      <Inbox size={28} aria-hidden="true" />
      <p className="hci-state-title">{title}</p>
      {children ? <div className="hci-state-body">{children}</div> : null}
    </div>
  );
}

export interface HciAsyncViewProps<T> {
  result: HciAsync<T>;
  /** Plural or singular noun for messages, such as "employees". */
  subject: string;
  /** Placeholder rows shown while loading, so the page keeps its shape. */
  placeholderRows?: number;
  children: (data: T) => ReactNode;
}

/** Loading, error and ready are separate branches; data is reachable only when ready. */
export function HciAsyncView<T>({
  result,
  subject,
  placeholderRows = 3,
  children,
}: HciAsyncViewProps<T>) {
  if (result.status === "loading") {
    return (
      <div className="hci-state hci-state-loading" role="status" aria-busy="true">
        <p className="hci-state-title">Loading {subject}…</p>
        <div className="hci-placeholders" aria-hidden="true">
          {Array.from({ length: placeholderRows }, (_, index) => (
            <span key={index} className="hci-placeholder" />
          ))}
        </div>
      </div>
    );
  }
  if (result.status === "error") {
    const { onRetry } = result;
    return (
      <div className="hci-state hci-state-error" role="alert">
        <TriangleAlert size={28} aria-hidden="true" />
        <p className="hci-state-title">Could not load {subject}</p>
        <p className="hci-state-body">
          {result.message ?? "Something went wrong. Nothing was changed."}
        </p>
        {onRetry ? (
          <button type="button" className="hci-button hci-button-primary" onClick={onRetry}>
            Try again
          </button>
        ) : null}
      </div>
    );
  }
  return <>{children(result.data)}</>;
}
