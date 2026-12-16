// Spec 022: turns server payloads into the shapes the screens use. The
// backend is built in parallel against contracts.md section 5, so these
// readers accept the few spellings the contract leaves open (rows in `data`
// or `data.rows`, counts in data or meta, actor as an object or a name) and
// never invent values. Pure; tested in job-descriptions.test.ts.

import type {
  EmployeeJd,
  FilterState,
  ImportPreview,
  ImportResult,
  JdContent,
  JdDetail,
  JdEvent,
  JdList,
  JdListRow,
  JdRequest,
  JdSection,
  JdVersion,
  PageMeta,
} from "./types";
import { FILTER_STATES } from "./states.ts";

type Raw = Record<string, unknown>;

const obj = (value: unknown): Raw =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {};
const str = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;
const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const named = (value: unknown): { id: string; name: string } | null => {
  const o = obj(value);
  const id = str(o.id);
  const name = str(o.name);
  return id && name ? { id, name } : null;
};

export function normaliseContent(value: unknown): JdContent {
  const o = obj(value);
  const details = obj(o.details);
  const sections: JdSection[] = arr(o.sections).map((raw) => {
    const s = obj(raw);
    const heading = typeof s.heading === "string" ? s.heading : "";
    if (Array.isArray(s.items))
      return {
        heading,
        list_label: str(s.list_label),
        items: s.items.filter((item): item is string => typeof item === "string"),
      };
    return { heading, text: typeof s.text === "string" ? s.text : "" };
  });
  return {
    details: {
      programme: str(details.programme),
      line_manager: str(details.line_manager),
      job_level: str(details.job_level),
      job_title_translated: str(details.job_title_translated),
      department_stated: str(details.department_stated),
    },
    note: str(o.note),
    role_purpose: str(o.role_purpose),
    sections,
    outputs_and_performance_indicators: str(o.outputs_and_performance_indicators),
    skills: str(o.skills),
    effective_date_text: str(o.effective_date_text),
    acknowledgement_text: typeof o.acknowledgement_text === "string" ? o.acknowledgement_text : "",
  };
}

export function normaliseVersion(value: unknown): JdVersion {
  const o = obj(value);
  return {
    id: String(o.id ?? ""),
    number: num(o.number) ?? 1,
    state: (str(o.state) ?? "draft") as JdVersion["state"],
    content_hash: str(o.content_hash),
    job_title: typeof o.job_title === "string" ? o.job_title : "",
    department: str(o.department),
    language: o.language === "ar" ? "ar" : "en",
    effective_date: str(o.effective_date),
    content: normaliseContent(o.content),
    update_job_title: o.update_job_title !== false,
    what_changed: str(o.what_changed),
    based_on_version_id: str(o.based_on_version_id),
    created_at: String(o.created_at ?? ""),
    updated_at: str(o.updated_at),
    sent_at: str(o.sent_at),
    viewed_at: str(o.viewed_at),
    reminder_sent_at: str(o.reminder_sent_at),
    responded_at: str(o.responded_at),
    approved_at: str(o.approved_at),
    approved_via:
      o.approved_via === "tracker" ? "tracker" : o.approved_via === "portal" ? "portal" : null,
  };
}

export function normaliseRequest(value: unknown): JdRequest {
  const o = obj(value);
  return {
    id: String(o.id ?? ""),
    kind: o.kind === "edit" ? "edit" : "changes",
    version_id: str(o.version_id),
    comment: typeof o.comment === "string" ? o.comment : "",
    section: str(o.section),
    status: o.status === "done" ? "done" : "open",
    created_at: String(o.created_at ?? ""),
  };
}

/** Server event names that the timeline words spell differently. */
function eventName(o: Raw): string {
  const event = str(o.event) ?? "edited";
  if (event === "reminder_sent") return "reminded";
  if (event === "created" && obj(o.detail).source === "import") return "imported";
  return event;
}

export function normaliseEvent(value: unknown): JdEvent {
  const o = obj(value);
  // The server sends `actor` as the person's name and `actor_kind` beside it.
  const actor = obj(o.actor);
  const actorName =
    str(o.actor) ??
    str(o.actor_name) ??
    str(actor.name) ??
    str(obj(o.actor_admin).name) ??
    str(obj(o.actor_employee).name);
  const said = o.actor_kind ?? actor.kind;
  const kind =
    said === "employee" || said === "admin" || said === "system"
      ? said
      : o.actor_employee_id
        ? "employee"
        : o.actor_admin_user_id || actorName
          ? "admin"
          : "system";
  return {
    id: String(o.id ?? ""),
    event: eventName(o),
    version_id: str(o.version_id),
    version_number: num(o.version_number),
    actor_name: actorName,
    actor_kind: kind,
    detail: obj(o.detail),
    comment: str(o.comment),
    created_at: String(o.created_at ?? ""),
  };
}

/** The first team of `employee.teams` (the server's order), or a `team` field. */
function firstTeam(employee: Raw): { id: string; name: string } | null {
  const teams = arr(employee.teams)
    .map(named)
    .filter((team): team is { id: string; name: string } => team !== null);
  return teams[0] ?? named(employee.team);
}

export function normaliseDetail(value: unknown): JdDetail {
  const o = obj(value);
  const employee = obj(o.employee);
  const team =
    typeof employee.team === "string"
      ? employee.team
      : (firstTeam(employee)?.name ?? str(obj(employee.team).name));
  return {
    id: String(o.id ?? ""),
    employee: str(employee.id)
      ? {
          id: String(employee.id),
          name: str(employee.name) ?? "",
          job_title: str(employee.job_title),
          team,
        }
      : null,
    source_name: str(o.source_name),
    handbook_ref: str(o.handbook_ref),
    state: isFilterState(o.state) ? o.state : "draft",
    signed_on_paper_on: str(o.signed_on_paper_on),
    signed_marked_at: str(o.signed_marked_at),
    signed_marked_by: str(o.signed_marked_by) ?? str(obj(o.signed_marked_by).name),
    versions: arr(o.versions)
      .map(normaliseVersion)
      .sort((a, b) => b.number - a.number),
    events: arr(o.events)
      .map(normaliseEvent)
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    open_requests: arr(o.open_requests ?? o.requests)
      .map(normaliseRequest)
      .filter((request) => request.status === "open"),
  };
}

export const isFilterState = (value: unknown): value is FilterState =>
  FILTER_STATES.includes(value as FilterState);

/** The newest version: an object, or the server's flat `latest_version_id`, `version`, `version_state`. */
function latestVersion(o: Raw): JdListRow["latest_version"] {
  const nested = obj(o.latest_version);
  if (str(nested.id))
    return {
      id: String(nested.id),
      number: num(nested.number) ?? 1,
      state: (str(nested.state) ?? "draft") as JdVersion["state"],
    };
  const id = str(o.latest_version_id);
  const number = num(o.version);
  return id && number !== null
    ? { id, number, state: (str(o.version_state) ?? "draft") as JdVersion["state"] }
    : null;
}

function normaliseRow(value: unknown): JdListRow {
  const o = obj(value);
  return {
    id: str(o.id),
    employee: named(o.employee),
    source_name: str(o.source_name),
    team: named(o.team) ?? firstTeam(obj(o.employee)),
    job_title: str(o.job_title),
    department: str(o.department),
    state: isFilterState(o.state) ? o.state : "none",
    latest_version: latestVersion(o),
    draft_version_id: str(o.draft_version_id),
    sent_version_id: str(o.sent_version_id),
    in_force_version_id: str(o.in_force_version_id),
    sent_at: str(o.sent_at),
    responded_at: str(o.responded_at),
    reminder_sent_at: str(o.reminder_sent_at),
    days_waiting: num(o.days_waiting),
    signed_on_paper_on: str(o.signed_on_paper_on),
  };
}

export const emptyCounts = (): Record<FilterState, number> =>
  Object.fromEntries(FILTER_STATES.map((state) => [state, 0])) as Record<FilterState, number>;

/** GET /job-descriptions: `data` is the rows or `{rows, counts, open_requests}`. */
export function normaliseList(data: unknown, meta: Raw, pageSize: number): JdList {
  const body = obj(data);
  const rawRows = Array.isArray(data) ? data : arr(body.rows ?? body.items);
  const rows = rawRows.map(normaliseRow);
  const countsRaw = obj(body.counts ?? meta.counts);
  const counts = emptyCounts();
  for (const state of Object.keys(counts) as FilterState[])
    counts[state] = num(countsRaw[state]) ?? 0;
  const metaSource: Raw = {
    page: body.page,
    page_size: body.page_size,
    ...obj(body.meta),
    ...meta,
  };
  const page_size = Math.max(1, num(metaSource.page_size) ?? pageSize);
  const total = num(metaSource.total) ?? num(body.total) ?? rows.length;
  const page: PageMeta = {
    page: num(metaSource.page) ?? 1,
    page_size,
    total,
    total_pages: num(metaSource.total_pages) ?? Math.max(1, Math.ceil(total / page_size)),
  };
  const departments = arr(body.departments ?? meta.departments).filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
  return {
    rows,
    counts,
    open_requests: num(body.open_requests ?? meta.open_requests) ?? 0,
    departments,
    meta: page,
  };
}

export function normaliseEmployeeJd(value: unknown): EmployeeJd {
  const o = obj(value);
  const version = (raw: unknown) => {
    if (!raw || typeof raw !== "object") return null;
    const v = normaliseVersion(raw);
    return {
      id: v.id,
      number: v.number,
      state: v.state,
      job_title: v.job_title,
      department: v.department,
      language: v.language,
      effective_date: v.effective_date,
      content: v.content,
      content_hash: v.content_hash,
      what_changed: v.what_changed,
      sent_at: v.sent_at,
      approved_at: v.approved_at,
    };
  };
  return {
    in_force: version(o.in_force),
    pending: version(o.pending),
    previous_seen: version(o.previous_seen),
    what_changed: str(o.what_changed),
    open_request: o.open_request ? normaliseRequest(o.open_request) : null,
    waiting_for_hr: o.waiting_for_hr === true,
  };
}

export function normaliseImportPreview(value: unknown): ImportPreview {
  const o = obj(value);
  const counts = obj(o.counts);
  return {
    file_token: String(o.file_token ?? ""),
    records: arr(o.records).map((raw, position) => {
      const r = obj(raw);
      return {
        index: num(r.index) ?? position,
        handbook_ref: str(r.handbook_ref),
        name_in_handbook: str(r.name_in_handbook),
        job_title: str(r.job_title),
        department: str(r.department),
        confidence: str(r.confidence),
        suggested_employee_id: str(r.suggested_employee_id),
        candidates: arr(r.candidates).map((c) => {
          const candidate = obj(c);
          const team = candidate.team;
          return {
            id: String(candidate.id ?? ""),
            name: str(candidate.name) ?? "",
            team: typeof team === "string" ? team : str(obj(team).name),
            job_title: str(candidate.job_title),
            status: str(candidate.status),
            has_job_description: candidate.has_job_description === true,
          };
        }),
      };
    }),
    counts: {
      records: num(counts.records) ?? 0,
      matched: num(counts.matched) ?? 0,
      ambiguous: num(counts.ambiguous) ?? 0,
      unmatched: num(counts.unmatched) ?? 0,
    },
  };
}

export function normaliseImportResult(value: unknown): ImportResult {
  const o = obj(value);
  return {
    created_drafts: num(o.drafts_created ?? o.created_drafts) ?? 0,
    created_versions: num(o.versions_added ?? o.created_versions) ?? 0,
    unassigned: num(o.unassigned_created ?? o.unassigned) ?? 0,
    skipped: num(o.skipped) ?? 0,
  };
}
