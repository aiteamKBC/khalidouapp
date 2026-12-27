// Spec 023: what the Work view may ask the main process to do. The renderer never sees the device
// token, so every call is matched against the routes the contract gives the tracker. No imports:
// shared by the main process, the renderer and node tests.

export type AuctionCall = { method: "GET" | "POST" | "PATCH" | "DELETE"; path: string; body?: Record<string, unknown> };
export type AuctionUpload = { taskId: string; name: string; type: string; bytes: Uint8Array };
/** Where a file belongs: work the person holds, a task open for bids, or their own bid. */
export type AuctionFileSource = "task" | "auction" | "bid";
export type AuctionFile = { source: AuctionFileSource; taskId: string; attachmentId: string; name: string };
/** The body the server calls `SendBid`. */
export type AuctionBidFields = {
  points: number;
  proposed_deadline: string | null;
  deadline_reason: string | null;
  proposal: string | null;
  link: string | null;
};
export type AuctionBidFile = { name: string; type: string; bytes: Uint8Array };
export type AuctionBid = { taskId: string; bid: AuctionBidFields; files: AuctionBidFile[] };
export type AuctionResult =
  | { success: true; data: unknown }
  | { success: false; code: string; message: string; details: Record<string, unknown> };

/** The server's own limit for one attachment. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** The most files any house can allow in one bid. The house's own, lower limits are the server's to apply. */
export const MAX_BID_FILES = 20;
const MAX_BODY_LENGTH = 32_000;

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp(`^${ID}$`);
const TASK = `/tasks/${ID}`;
const AUCTION = `/auctions/${ID}`;
const ROUTES: [AuctionCall["method"], RegExp][] = (
  [
    ["GET", "/status"],
    ["GET", `/work(\\?house_id=${ID})?`],
    ["GET", TASK],
    ["POST", `${TASK}/(move|checklist|comments|block|unblock)`],
    ["PATCH", `${TASK}/checklist/${ID}`],
    ["DELETE", `${TASK}/checklist/${ID}`],
    ["GET", "/auctions"],
    ["GET", AUCTION],
    ["POST", `${AUCTION}/withdraw`],
    ["GET", `/place/${ID}`],
  ] as [AuctionCall["method"], string][]
).map(([method, path]) => [method, new RegExp(`^${path}$`)]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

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
  return { method: route[0], path, body };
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

/** Text of at most `max` characters, or null when there is none. Undefined means it cannot be sent. */
const words = (value: unknown, max: number) =>
  value === null ? null : typeof value === "string" && value.length <= max ? value : undefined;

/** A bid is final, so it is rebuilt field by field: nothing but these five values and the files leaves here. */
export function checkAuctionBid(input: unknown): AuctionBid | null {
  if (!isRecord(input) || !isId(input.taskId) || !isRecord(input.bid) || !Array.isArray(input.files)) return null;
  const { points } = input.bid;
  if (typeof points !== "number" || !Number.isFinite(points) || points <= 0 || points > 1_000_000) return null;
  const day = input.bid.proposed_deadline;
  if (day !== null && (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day))) return null;
  const reason = words(input.bid.deadline_reason, 1000);
  const proposal = words(input.bid.proposal, 4000);
  const link = words(input.bid.link, 1000);
  if (reason === undefined || proposal === undefined || link === undefined) return null;
  if (input.files.length > MAX_BID_FILES) return null;
  const files: AuctionBidFile[] = [];
  for (const each of input.files) {
    const file = checkFile(each);
    if (!file) return null;
    files.push(file);
  }
  return { taskId: input.taskId, bid: { points, proposed_deadline: day, deadline_reason: reason, proposal, link }, files };
}

const FILE_PATHS: Record<AuctionFileSource, (file: AuctionFile) => string> = {
  task: (file) => `/tasks/${file.taskId}/attachments/${file.attachmentId}/file`,
  auction: (file) => `/auctions/${file.taskId}/attachments/${file.attachmentId}/file`,
  bid: (file) => `/auctions/${file.taskId}/bid/files/${file.attachmentId}`,
};
export const auctionFilePath = (file: AuctionFile) => FILE_PATHS[file.source](file);

export function checkAuctionFile(input: unknown): AuctionFile | null {
  if (!isRecord(input) || !isId(input.taskId) || !isId(input.attachmentId)) return null;
  const { source } = input;
  if (source !== "task" && source !== "auction" && source !== "bid") return null;
  return {
    source,
    taskId: input.taskId,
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
