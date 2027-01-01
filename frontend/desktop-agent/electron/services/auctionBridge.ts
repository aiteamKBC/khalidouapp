// Spec 023: what the Work view may ask the main process to do. The renderer never sees the device
// token, so every call is matched against the routes the contract gives the tracker. No imports:
// shared by the main process, the renderer and node tests.

export type AuctionCall = { method: "GET" | "POST" | "PATCH" | "DELETE"; path: string; body?: Record<string, unknown> };
export type AuctionUpload = { taskId: string; name: string; type: string; bytes: Uint8Array };
/** Where a file belongs: work the person holds, a task open for bids, their own bid, delivered work, or
 *  work they check (the task's own file, or a delivered one when `submissionId` is set), or work they asked for. */
export type AuctionFileSource = "task" | "auction" | "bid" | "delivery" | "review" | "request";
export type AuctionFile = { source: AuctionFileSource; taskId: string; submissionId?: string; attachmentId: string; name: string };
/** The body the server calls `SendBid`: one price for everything, a quantity, or parts. The rest is null. */
export type AuctionBidFields = {
  crew?: { lead_job: string; members: { employee_id: string; job: string; percent: number }[] };
  points: number | null;
  units: number | null;
  unit_points: number | null;
  take_fewer: boolean | null;
  parts: { part_id: string; points: number; proposed_deadline: string | null }[] | null;
  proposed_deadline: string | null;
  deadline_reason: string | null;
  proposal: string | null;
  link: string | null;
};
export type AuctionBidFile = { name: string; type: string; bytes: Uint8Array };
export type AuctionBid = { taskId: string; bid: AuctionBidFields; files: AuctionBidFile[] };
/** Finished work with its files. The body the server calls `HandIn`. */
export type AuctionHandIn = { taskId: string; delivery: { note: string | null; creativity: string | null }; files: AuctionBidFile[] };
/** Work the person asks for. The body the server calls `AskForTask`; what they left out is not sent. */
export type AuctionAskFields = {
  house_id: string;
  title: string;
  points?: number;
  description?: string;
  start_date?: string;
  deadline?: string;
  estimated_minutes?: number;
  labels?: string[];
  priority?: "low" | "medium" | "high" | "urgent";
  metrics?: { metric_id: string; score: number }[];
  checklist?: string[];
};
export type AuctionAsk = { request: AuctionAskFields; files: AuctionBidFile[] };
/** A picture of work the person checks. */
export type AuctionShot = { taskId: string; shotId: string; size: "thumbnail" | "file" };
export type AuctionResult =
  | { success: true; data: unknown }
  | { success: false; code: string; message: string; details: Record<string, unknown> };

/** The server's own limit for one attachment. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** The most files any house can allow in one bid. The house's own, lower limits are the server's to apply. */
export const MAX_BID_FILES = 20;
const MAX_BODY_LENGTH = 32_000;
/** One screenshot. The server stores up to 10 MB, and sends the full picture where no small one was made. */
export const MAX_SHOT_BYTES = 16 * 1024 * 1024;

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp(`^${ID}$`);
const TASK = `/tasks/${ID}`;
const AUCTION = `/auctions/${ID}`;
const REVIEW = `/reviews/${ID}`;
/** Where the last page ended, `2026-12-27T10:00:00Z_<id>`, as the server wrote it. */
const MARK = "[\\w%.:-]{1,200}";
/** A month or all time, then a house. Both may be left out. */
const PERIOD = "period=(\\d{4}-\\d{2}|all)";
const OVER = `(\\?(${PERIOD}(&house_id=${ID})?|house_id=${ID}))?`;
const PERIOD_HOUSE = `(${PERIOD}&)?(house_id=${ID}&)?`;
/** One column of a house: its filters, its order and where the page starts. Each at most once is the server's to say. */
const COLUMN_PART = [
  "q=[\\w%.~!*'()-]{1,1800}",
  `holder=(none|${ID})`,
  "label=[\\w%.~!*'()-]{1,400}",
  "priority=(low|medium|high|urgent)",
  "due=(overdue|week)",
  "blocked=true",
  "kind=(single|bulk|part|routine)",
  "sort=(task|holder|points|deadline|priority|labels|kind|status)",
  "descending=true",
  "start=\\d{1,6}",
].join("|");
const ROUTES: [AuctionCall["method"], RegExp][] = (
  [
    ["GET", "/status"],
    ["GET", `/work(\\?house_id=${ID})?`],
    ["GET", `/houses/${ID}/columns/[\\w-]{1,40}(\\?(${COLUMN_PART})(&(${COLUMN_PART}))*)?`],
    ["GET", TASK],
    ["POST", `${TASK}/(move|checklist|comments|block|unblock|extension)`],
    ["PATCH", `${TASK}/comments/${ID}`],
    ["GET", `${TASK}/comments/${ID}/history`],
    ["PATCH", `${TASK}/checklist/${ID}`],
    ["DELETE", `${TASK}/checklist/${ID}`],
    ["GET", "/auctions"],
    ["GET", AUCTION],
    ["GET", `${AUCTION}/teammates\\?search=[a-zA-Z0-9%_.!~*'()-]{0,960}`],
    ["POST", `${AUCTION}/invitations/${ID}`],
    ["POST", `${AUCTION}/invitations/${ID}/replace`],
    ["POST", `/shares/${ID}/plan`],
    ["POST", `${AUCTION}/withdraw`],
    ["GET", `/place/${ID}`],
    ["GET", `/shares/${ID}`],
    ["POST", `/shares/${ID}/offers`],
    ["DELETE", `/shares/${ID}/offers/${ID}`],
    ["GET", "/offers"],
    ["POST", `/offers/${ID}/(accept|decline)`],
    ["POST", `${TASK}/tickets/${ID}/reply`],
    ["GET", `/requests(\\?before=${MARK})?`],
    ["GET", "/requests/form"],
    ["GET", `/requests/${ID}`],
    ["POST", `/requests/${ID}/(withdraw|accept|refuse)`],
    ["GET", "/task-balance"],
    ["GET", "/task-history\\?offset=[0-9]{1,6}(?:&period=[0-9]{4}-(?:0[1-9]|1[0-2]))?"],
    ["GET", "/points"],
    ["GET", `/points/history(\\?before=${MARK})?`],
    ["GET", `/leaderboard${OVER}`],
    ["GET", `/statistics(/${ID})?${OVER}`],
    ["GET", `/statistics\\?${PERIOD_HOUSE}everyone=true`],
    ["GET", "/reviews"],
    ["GET", REVIEW],
    ["POST", `${REVIEW}/(accept|tickets)`],
    ["POST", `${REVIEW}/tickets/${ID}/reply`],
    ["GET", `${REVIEW}/screenshots(\\?before=${MARK})?`],
    ["GET", `/notices/list(\\?before=${MARK})?`],
    ["POST", "/notices/seen"],
  ] as [AuctionCall["method"], string][]
).map(([method, path]) => [method, new RegExp(`^${path}$`)]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** Text of at most `max` characters, or null when there is none. Undefined means it cannot be sent. */
const words = (value: unknown, max: number) =>
  value === null ? null : typeof value === "string" && value.length <= max ? value : undefined;
const within = (value: unknown, low: number, high: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;

const isVersion = (value: unknown): value is number => within(value, 1, 1_000_000) && Number.isInteger(value);

function cleanCrew(team: unknown): NonNullable<AuctionBidFields["crew"]> | null {
  if (!isRecord(team) || !Array.isArray(team.members) || !team.members.length || team.members.length > 20) return null;
  const lead = words(team.lead_job, 500);
  if (!lead?.trim()) return null;
  const crew: NonNullable<AuctionBidFields["crew"]> = { lead_job: lead, members: [] };
  for (const row of team.members as unknown[]) {
    if (!isRecord(row) || !isId(row.employee_id) || !within(row.percent, 1, 99) || !Number.isInteger(row.percent)) return null;
    const job = words(row.job, 500);
    if (!job?.trim()) return null;
    crew.members.push({ employee_id: row.employee_id, percent: row.percent, job });
  }
  return crew;
}

type Body = Record<string, unknown>;
/** Answers about points and acceptance are rebuilt field by field: nothing else leaves here. */
const BODIES: [RegExp, (body: Body) => Body | null][] = [
  [new RegExp(`^${AUCTION}/invitations/${ID}$`), ({ accept }) =>
    typeof accept === "boolean" ? { accept } : null],
  [new RegExp(`^${AUCTION}/invitations/${ID}/replace$`), ({ replacement }) =>
    replacement === null || isId(replacement) ? { replacement } : null],
  [new RegExp(`^/shares/${ID}/plan$`), ({ version, points, crew }) => {
    if (typeof version !== "string" || !/^[0-9a-f]{64}$/.test(version) ||
      !within(points, 1, 100) || !Number.isInteger(points)) return null;
    const team = crew === null ? null : cleanCrew(crew);
    return crew !== null && !team ? null : { version, points, crew: team };
  }],
  [new RegExp(`^/shares/${ID}/offers$`), ({ offers }) => {
    if (!Array.isArray(offers) || !offers.length || offers.length > 50) return null;
    const made: Body[] = [];
    for (const one of offers as unknown[]) {
      if (!isRecord(one) || !isId(one.employee_id) || !within(one.percent, 0, 99) || !Number.isInteger(one.percent)) return null;
      const job = words(one.job, 500);
      if (job === undefined) return null;
      made.push({ employee_id: one.employee_id, percent: one.percent, job });
    }
    return { offers: made };
  }],
  [new RegExp(`^/offers/${ID}/accept$`), ({ share_id, points }) =>
    isId(share_id) && within(points, 0, 2_000_000) ? { share_id, points } : null],
  [new RegExp(`^/offers/${ID}/decline$`), ({ share_id, reason }) => {
    const why = words(reason, 1000);
    return isId(share_id) && why !== undefined ? { share_id, reason: why } : null;
  }],
  [new RegExp(`^/(tasks|reviews)/${ID}/tickets/${ID}/reply$`), ({ body, action }) => {
    const said = words(body, 4000);
    if (said === undefined || (action !== null && action !== "fixed" && action !== "close" && action !== "reopen")) return null;
    return said === null && action === null ? null : { body: said, action };
  }],
  [new RegExp(`^${REVIEW}/accept$`), ({ submission_id, step_id, bonus_percent, bonus_reason, creative }) => {
    const why = words(bonus_reason, 1000);
    return isId(submission_id) && isId(step_id) && within(bonus_percent, 0, 100) && Number.isInteger(bonus_percent) && why !== undefined && typeof creative === "boolean"
      ? { submission_id, step_id, bonus_percent, bonus_reason: why, creative } : null;
  }],
  [new RegExp(`^${REVIEW}/tickets$`), ({ submission_id, title, body }) => {
    const name = words(title, 200), text = words(body, 4000);
    return isId(submission_id) && name && text ? { submission_id, title: name, body: text } : null;
  }],
  [new RegExp(`^/requests/${ID}/withdraw$`), () => ({})],
  [new RegExp(`^/requests/${ID}/accept$`), ({ version }) => (isVersion(version) ? { version } : null)],
  [new RegExp(`^/requests/${ID}/refuse$`), ({ version, reason }) => {
    const why = words(reason, 2000);
    return isVersion(version) && why !== undefined ? { version, reason: why } : null;
  }],
  // Exactly one of the three.
  [/^\/notices\/seen$/, (body) => {
    const [key, ...more] = Object.keys(body);
    if (!key || more.length) return null;
    if (key === "all") return body.all === true ? { all: true } : null;
    return (key === "notice_id" || key === "task_id") && isId(body[key]) ? { [key]: body[key] } : null;
  }],
];

/** The call when it is one of the allowed routes, else null. Paths are below /agent/auction-houses. */
export function checkAuctionCall(input: unknown): AuctionCall | null {
  if (!isRecord(input) || typeof input.path !== "string") return null;
  const { method, path, body } = input;
  const route = ROUTES.find(([verb, pattern]) => verb === method && pattern.test(path));
  if (!route) return null;
  const writes = route[0] === "POST" || route[0] === "PATCH";
  if (!writes) return body === undefined ? { method: route[0], path } : null;
  if (!isRecord(body)) return null;
  try {
    if (JSON.stringify(body).length > MAX_BODY_LENGTH) return null;
  } catch {
    return null;
  }
  const rule = route[0] === "POST" ? BODIES.find(([pattern]) => pattern.test(path)) : undefined;
  const made = rule ? rule[1](body) : body;
  return made && { method: route[0], path, body: made };
}

function checkFile(input: unknown): AuctionBidFile | null {
  if (!isRecord(input) || typeof input.name !== "string") return null;
  const { bytes } = input;
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_UPLOAD_BYTES) return null;
  const type = typeof input.type === "string" && /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(input.type)
    ? input.type
    : "application/octet-stream";
  return { name: safeFileName(input.name), type, bytes };
}

export function checkAuctionUpload(input: unknown): AuctionUpload | null {
  if (!isRecord(input) || !isId(input.taskId)) return null;
  const file = checkFile(input);
  return file && { taskId: input.taskId, ...file };
}

/** All of them, or null when one cannot be sent. */
function checkFiles(input: unknown): AuctionBidFile[] | null {
  if (!Array.isArray(input) || input.length > MAX_BID_FILES) return null;
  const files: AuctionBidFile[] = [];
  for (const each of input as unknown[]) {
    const file = checkFile(each);
    if (!file) return null;
    files.push(file);
  }
  return files;
}

export function checkAuctionHandIn(input: unknown): AuctionHandIn | null {
  if (!isRecord(input) || !isId(input.taskId) || !isRecord(input.delivery)) return null;
  const note = words(input.delivery.note, 8000);
  const creativity = words(input.delivery.creativity, 4000);
  const files = checkFiles(input.files);
  return note === undefined || creativity === undefined || !files ? null : { taskId: input.taskId, delivery: { note, creativity }, files };
}

export function checkAuctionShot(input: unknown): AuctionShot | null {
  if (!isRecord(input) || !isId(input.taskId) || !isId(input.shotId)) return null;
  const { size } = input;
  return size === "thumbnail" || size === "file" ? { taskId: input.taskId, shotId: input.shotId, size } : null;
}
export const auctionShotPath = (shot: AuctionShot) => `/reviews/${shot.taskId}/screenshots/${shot.shotId}/${shot.size}`;

/** The picture's own type, read from its first bytes, or null when this is not a picture. */
export function pictureType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  const starts = (at: number, ...values: number[]) => values.every((value, i) => bytes[at + i] === value);
  if (starts(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  return starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50) ? "image/webp" : null;
}

const isPrice = (value: unknown): value is number => within(value, 0.01, 1_000_000);
/** yyyy-mm-dd, or null for no other date. */
const isDate = (value: unknown): value is string | null => value === null || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value));

/** Exactly one of the three prices, or null. */
function checkPrice({ points, units, unit_points, take_fewer, parts }: Record<string, unknown>) {
  const none = { points: null, units: null, unit_points: null, take_fewer: null, parts: null };
  if ([points, units, parts].filter((one) => one !== null).length !== 1) return null;
  if (units !== null) {
    if (!within(units, 1, 100_000) || !Number.isInteger(units) || !isPrice(unit_points)) return null;
    return take_fewer === null || typeof take_fewer === "boolean" ? { ...none, units, unit_points, take_fewer } : null;
  }
  if (unit_points !== null || take_fewer !== null) return null;
  if (points !== null) return isPrice(points) ? { ...none, points } : null;
  if (!Array.isArray(parts) || !parts.length || parts.length > 50) return null;
  const made: NonNullable<AuctionBidFields["parts"]> = [];
  for (const one of parts as unknown[]) {
    if (!isRecord(one) || !isId(one.part_id) || !isPrice(one.points) || !isDate(one.proposed_deadline)) return null;
    made.push({ part_id: one.part_id, points: one.points, proposed_deadline: one.proposed_deadline });
  }
  return { ...none, parts: made };
}

/** A bid is final, so it is rebuilt field by field: nothing but the contract's values and the files leaves here. */
export function checkAuctionBid(input: unknown): AuctionBid | null {
  if (!isRecord(input) || !isId(input.taskId) || !isRecord(input.bid)) return null;
  const price = checkPrice(input.bid);
  const crew = input.bid.crew === undefined ? undefined : cleanCrew(input.bid.crew);
  if (crew === null || (crew && (!within(input.bid.points, 1, 100) || !Number.isInteger(input.bid.points)))) return null;
  const day = input.bid.proposed_deadline;
  if (!price || !isDate(day)) return null;
  const reason = words(input.bid.deadline_reason, 1000);
  const proposal = words(input.bid.proposal, 4000);
  const link = words(input.bid.link, 1000);
  if (reason === undefined || proposal === undefined || link === undefined) return null;
  const files = checkFiles(input.files);
  return files && { taskId: input.taskId, bid: { ...price, ...(crew ? { crew } : {}), proposed_deadline: day, deadline_reason: reason, proposal, link }, files };
}

const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
/** At most `count` texts of `max` characters, none of them empty. */
const isList = (value: unknown, count: number, max: number): value is string[] =>
  Array.isArray(value) && value.length <= count && value.every((one) => typeof one === "string" && one.length > 0 && one.length <= max);

/** Work asked for, rebuilt field by field. A field that is absent stays absent; one that is wrong stops the request. */
export function checkAuctionAsk(input: unknown): AuctionAsk | null {
  if (!isRecord(input) || !isRecord(input.request)) return null;
  const asked = input.request;
  if (!isId(asked.house_id) || typeof asked.title !== "string" || !asked.title.trim() || asked.title.length > 255) return null;
  const request: AuctionAskFields = { house_id: asked.house_id, title: asked.title };
  const given = (key: keyof AuctionAskFields) => asked[key] !== undefined && asked[key] !== null;
  if (given("points")) {
    if (!isPrice(asked.points)) return null;
    request.points = asked.points;
  }
  if (given("description")) {
    const text = words(asked.description, 1000);
    if (typeof text !== "string") return null;
    request.description = text;
  }
  for (const key of ["start_date", "deadline"] as const) {
    if (!given(key)) continue;
    const day = asked[key];
    if (!isDate(day) || day === null) return null;
    request[key] = day;
  }
  if (given("estimated_minutes")) {
    if (!within(asked.estimated_minutes, 1, 100_000) || !Number.isInteger(asked.estimated_minutes)) return null;
    request.estimated_minutes = asked.estimated_minutes;
  }
  if (given("priority")) {
    const priority = PRIORITIES.find((one) => one === asked.priority);
    if (!priority) return null;
    request.priority = priority;
  }
  if (given("labels")) {
    if (!isList(asked.labels, 20, 40)) return null;
    request.labels = [...asked.labels];
  }
  if (given("checklist")) {
    if (!isList(asked.checklist, 100, 500)) return null;
    request.checklist = [...asked.checklist];
  }
  if (given("metrics")) {
    if (!Array.isArray(asked.metrics) || asked.metrics.length > 20) return null;
    request.metrics = [];
    for (const one of asked.metrics as unknown[]) {
      if (!isRecord(one) || typeof one.metric_id !== "string" || !one.metric_id || one.metric_id.length > 40 || !within(one.score, 0, 10) || !Number.isInteger(one.score)) return null;
      request.metrics.push({ metric_id: one.metric_id, score: one.score });
    }
  }
  const files = checkFiles(input.files);
  return files && { request, files };
}

const FILE_PATHS: Record<AuctionFileSource, (file: AuctionFile) => string> = {
  task: (file) => `/tasks/${file.taskId}/attachments/${file.attachmentId}/file`,
  auction: (file) => `/auctions/${file.taskId}/attachments/${file.attachmentId}/file`,
  bid: (file) => `/auctions/${file.taskId}/bid/files/${file.attachmentId}`,
  delivery: (file) => `/tasks/${file.taskId}/submissions/${file.submissionId}/files/${file.attachmentId}`,
  request: (file) => `/requests/${file.taskId}/files/${file.attachmentId}`,
  review: (file) => `/reviews/${file.taskId}${file.submissionId ? `/submissions/${file.submissionId}` : ""}/files/${file.attachmentId}`,
};
export const auctionFilePath = (file: AuctionFile) => FILE_PATHS[file.source](file);

export function checkAuctionFile(input: unknown): AuctionFile | null {
  if (!isRecord(input) || !isId(input.taskId) || !isId(input.attachmentId)) return null;
  const { source, submissionId } = input;
  if (typeof source !== "string" || !Object.hasOwn(FILE_PATHS, source)) return null;
  // A delivered file always names its delivery; only work being checked may leave it out.
  const delivered = source === "delivery" || (source === "review" && submissionId !== undefined);
  if (delivered ? !isId(submissionId) : submissionId !== undefined) return null;
  return {
    source: source as AuctionFileSource,
    taskId: input.taskId,
    ...(delivered && { submissionId: submissionId as string }),
    attachmentId: input.attachmentId,
    name: safeFileName(typeof input.name === "string" ? input.name : ""),
  };
}

/** One plain Windows file name: no folders, reserved characters or device names. */
export function safeFileName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? "";
  // Direction marks can make "exe" look like "txt" in the save dialog.
  // eslint-disable-next-line no-control-regex
  const clean = last.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[<>:"|?*]/g, "_").replace(/^[ .]+|[ .]+$/g, "");
  const dot = clean.lastIndexOf(".");
  const extension = dot > 0 ? clean.slice(dot).slice(0, 20) : "";
  const stem = (dot > 0 ? clean.slice(0, dot) : clean).slice(0, 150);
  if (!stem) return "attachment";
  return `${/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem) ? "_" : ""}${stem}${extension}`;
}

/** The server's code, message and details from a failed request; `fallback` when it gave none. */
export function auctionFailure(error: unknown, fallback: string): Extract<AuctionResult, { success: false }> {
  const response = isRecord(error) && isRecord(error.response) ? error.response : null;
  let data: unknown = response?.data;
  if (data instanceof Uint8Array) {
    // A refused file download carries its JSON answer as bytes.
    try {
      data = JSON.parse(new TextDecoder().decode(data));
    } catch {
      data = null;
    }
  }
  const answer = isRecord(data) && isRecord(data.error) ? data.error : {};
  return {
    success: false,
    code: typeof answer.code === "string" ? answer.code : response ? "UNKNOWN" : "NETWORK",
    message: typeof answer.message === "string" ? answer.message : fallback,
    details: isRecord(answer.details) ? answer.details : {},
  };
}
