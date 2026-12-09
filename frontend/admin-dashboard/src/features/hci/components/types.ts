import type { ReactNode } from "react";

/** Props the host spreads onto its own link element (for example a TanStack `Link`). */
export interface HciLinkSlotProps {
  className: string;
  /** Plain content only: never contains links or buttons, so it is safe inside a link. */
  children: ReactNode;
}
/** Returns the host's link element. The host owns the destination and any permission check. */
export type HciLinkSlot = (props: HciLinkSlotProps) => ReactNode;

export interface HciNavLinkSlotProps extends HciLinkSlotProps {
  /** True for the section being shown. Set `aria-current="page"` on the link when true. */
  current: boolean;
}
export type HciNavLinkSlot = (props: HciNavLinkSlotProps) => ReactNode;

/** Link slot for one row of a list. */
export type HciRowLinkSlot<Row> = (row: Row, props: HciLinkSlotProps) => ReactNode;

export type HciSectionId =
  | "overview"
  | "employees"
  | "departments"
  | "content"
  | "access"
  | "workflows"
  | "modules"
  | "calendar"
  | "reports"
  | "settings";

/**
 * One request's state. `loading` and `error` carry no data on purpose: a component can never
 * show the previous record while the next one is pending. The host switches to `loading`
 * as soon as the request key (id, page, search, filter) changes.
 */
export type HciAsync<T> =
  | { status: "loading" }
  | { status: "error"; message?: string; onRetry?: () => void }
  | { status: "ready"; data: T };

/** Bounded paging. The host owns page size, totals and request cancellation. */
export interface HciPaging {
  /** 1-based page number. */
  page: number;
  pageCount?: number;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}

/** Controlled search text. The host debounces and cancels requests. */
export interface HciSearchControl {
  value: string;
  onChange: (value: string) => void;
}

export interface HciOption {
  value: string;
  label: string;
}

/** Controlled single choice. An empty string means "all" in filters and "not selected" in forms. */
export interface HciSelectControl {
  value: string;
  options: HciOption[];
  onChange: (value: string) => void;
}

export type HciTone = "positive" | "attention" | "neutral" | "muted";

export interface HciEmployeeRow {
  id: string;
  /** Shown verbatim, whatever its script. */
  name: string;
  employeeCode: string;
  jobTitle: string | null;
  departmentName: string | null;
  /** Status label from the existing employee record, shown verbatim. */
  status: string;
  statusTone?: HciTone;
}

export type HciSaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; message?: string }
  | { status: "error"; message?: string }
  /** The record changed on the server since it was loaded. */
  | { status: "conflict"; message?: string; onReload?: () => void };

export interface HciDepartmentRow {
  id: string;
  name: string;
  state: "active" | "archived";
}

/** `no_versions` is an instrument with no version created yet. Never report it as `draft`. */
export type HciContentState =
  "no_versions" | "draft" | "in_review" | "approved" | "published" | "retired";

/** One instrument version, or an instrument with no version yet. Holds no questions, answer keys or assessor material. */
export interface HciContentRow {
  id: string;
  instrumentTitle: string;
  /** Null when the instrument has no version yet (state `no_versions`). */
  versionLabel: string | null;
  module: string;
  classification: string;
  state: HciContentState;
}

export interface HciProvenanceField {
  label: string;
  value: string;
}

/**
 * Question wording only. Answer keys, rubrics, scoring and examples are never part of this shape.
 * Original choices and source figures are host content rendered through `renderQuestion`.
 */
export interface HciQuestionRow {
  /** Host key for the row. */
  id: string;
  /** The question's ID in the original source, shown verbatim. */
  originalId: string;
  position: number;
  text: string;
  typeLabel?: string;
}

export interface HciGrantRow {
  id: string;
  personName: string;
  personDetail?: string;
  /** Grant names decided and returned by the server, shown verbatim. */
  grants: string[];
}
