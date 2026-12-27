import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildExamLinkUrl,
  buildExamUrl,
  classifyTicketError,
  closeConfirmationText,
  coverPageUrl,
  coverText,
  displaysToCover,
  examLoadErrorForLog,
  examOriginFrom,
  examPartitionName,
  isAllowedExamNavigation,
  isAllowedExamPermission,
  isBlockedExamInput,
  isValidWindowKey,
  originOf,
  redactExamTicket,
  shouldAttachWindowKey,
  TICKET_REFUSAL_CODES,
} from "../electron/services/examWindowPolicy.ts";

test("the exam origin is the portal origin, with the same default as openEmployeePortal", () => {
  assert.equal(examOriginFrom("https://app.example.com/employee?x=1"), "https://app.example.com");
  assert.equal(examOriginFrom(undefined), "http://localhost:5174");
  assert.equal(examOriginFrom("file:///C:/x"), null);
  assert.equal(originOf("javascript:alert(1)"), null);
  assert.equal(originOf("not a url"), null);
});

test("the exam URL carries the ticket in the fragment only", () => {
  const url = new URL(buildExamUrl("https://app.example.com", "kxt_abc-DEF_123"));
  assert.equal(url.origin, "https://app.example.com");
  assert.equal(url.pathname, "/exam");
  assert.equal(url.searchParams.get("source"), "tracker");
  assert.equal(url.searchParams.get("ticket"), null);
  assert.equal(url.hash, "#ticket=kxt_abc-DEF_123");
  assert.equal(buildExamLinkUrl("https://app.example.com"), "https://app.example.com/exam");
});

test("navigation and redirects stay on the exam origin", () => {
  const origin = "https://app.example.com";
  assert.equal(isAllowedExamNavigation("https://app.example.com/exam?x#y", origin), true);
  assert.equal(isAllowedExamNavigation("https://app.example.com/employee", origin), true);
  for (const target of [
    "https://evil.example.com/exam",
    "http://app.example.com/exam",
    "https://app.example.com.evil.com/exam",
    "https://app.example.com:8443/exam",
    "file:///C:/Windows",
    "javascript:alert(1)",
    "about:blank",
    "",
  ]) {
    assert.equal(isAllowedExamNavigation(target, origin), false, target);
  }
  assert.equal(isAllowedExamNavigation("https://app.example.com/exam", null), false);
});

test("the window key header goes only to the API origin", () => {
  const api = "https://api.example.com";
  assert.equal(shouldAttachWindowKey("https://api.example.com/api/v1/exam-station/session", api), true);
  for (const target of [
    "https://app.example.com/api/v1/x",
    "https://api.example.com.evil.com/x",
    "http://api.example.com/x",
    "https://cdn.example.com/font.woff2",
    "wss://api.example.com/socket",
  ]) {
    assert.equal(shouldAttachWindowKey(target, api), false, target);
  }
  assert.equal(shouldAttachWindowKey("https://api.example.com/x", null), false);
});

test("print, save, view source and devtools keys are blocked; typing and reload are not", () => {
  const down = (key: string, mods: Record<string, boolean> = {}) => ({ type: "keyDown", key, ...mods });
  for (const input of [
    down("p", { control: true }),
    down("P", { control: true, shift: true }),
    down("s", { control: true }),
    down("u", { control: true }),
    down("I", { control: true, shift: true }),
    down("J", { control: true, shift: true }),
    down("C", { control: true, shift: true }),
    down("F12"),
    down("p", { meta: true }),
  ]) {
    assert.equal(isBlockedExamInput(input), true, JSON.stringify(input));
  }
  for (const input of [
    down("a"),
    down("p"),
    down("c", { control: true }),
    down("v", { control: true }),
    down("r", { control: true }),
    down("F5"),
    { type: "keyUp", key: "p", control: true },
  ]) {
    assert.equal(isBlockedExamInput(input), false, JSON.stringify(input));
  }
});

test("partition names are random and never persistent", () => {
  assert.equal(examPartitionName("a1b2c3"), "exam-a1b2c3");
  assert.ok(!examPartitionName("deadbeef").startsWith("persist:"));
  assert.equal(examPartitionName("../x"), "exam-window");
});

test("window keys are 32 random bytes base64url (43 chars) up to 128", () => {
  assert.equal(isValidWindowKey("A".repeat(43)), true);
  assert.equal(isValidWindowKey("A".repeat(42)), false);
  assert.equal(isValidWindowKey("A".repeat(129)), false);
  assert.equal(isValidWindowKey("A".repeat(42) + "="), false);
});

test("ticket refusals map to their codes; no response is a network error", () => {
  const refused = (code: string) => ({ response: { status: 403, data: { success: false, error: { code } } } });
  for (const code of [
    "OWN_DEVICE_EXAMS_OFF",
    "EMPLOYEE_NOT_ACTIVE",
    "DEVICE_NOT_ASSIGNED",
    "DEVICE_CHANGE_PENDING",
    "TRACKER_TOO_OLD",
    "EXAM_DEVICE_NOT_CONFIRMED",
  ]) {
    assert.equal(classifyTicketError(refused(code)), code);
  }
  assert.equal(classifyTicketError(refused("SOMETHING_ELSE")), "UNKNOWN");
  assert.equal(classifyTicketError({ message: "timeout of 6000ms exceeded" }), "NETWORK");
  assert.equal(classifyTicketError(new Error("Device is not enrolled.")), "NOT_SIGNED_IN");
  assert.equal(classifyTicketError({ response: { status: 401, data: {} } }), "NOT_SIGNED_IN");
  assert.equal(classifyTicketError(null), "UNKNOWN");
});

test("an unconfirmed exam device is its own refusal, also in the FastAPI detail shape", () => {
  assert.ok((TICKET_REFUSAL_CODES as readonly string[]).includes("EXAM_DEVICE_NOT_CONFIRMED"));
  const detail = { response: { status: 403, data: { detail: { code: "EXAM_DEVICE_NOT_CONFIRMED" } } } };
  assert.equal(classifyTicketError(detail), "EXAM_DEVICE_NOT_CONFIRMED");
  // A 403 without a code the tracker knows stays UNKNOWN, not a device refusal.
  assert.equal(classifyTicketError({ response: { status: 403, data: {} } }), "UNKNOWN");
});

test("the close confirmation has English and Arabic text and keeps Stay as the first button", () => {
  assert.equal(closeConfirmationText("en").stay, "Stay in the exam");
  assert.ok(closeConfirmationText("ar").message.length > 0);
});

test("the exam window is isolated: sandbox, context isolation, no preload, no devtools", () => {
  const source = readFileSync(new URL("../electron/examWindow.ts", import.meta.url), "utf8");
  assert.match(source, /contextIsolation: true/);
  assert.match(source, /sandbox: true/);
  assert.match(source, /devTools: false/);
  assert.match(source, /nodeIntegration: false/);
  assert.doesNotMatch(source, /preload:/);
  assert.doesNotMatch(source, /["'`]persist:/);
  assert.match(source, /setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\)/);
  assert.match(source, /"will-navigate"/);
  assert.match(source, /"will-redirect"/);
  assert.match(source, /onBeforeSendHeaders/);
  assert.match(source, /clearStorageData/);
  assert.match(source, /randomBytes\(32\)\.toString\("base64url"\)/);
});

test("only full screen is allowed, and only for the exam page's own main frame", () => {
  const origin = "https://app.example.com";
  const page = { requestingUrl: `${origin}/exam?source=tracker`, isMainFrame: true };
  assert.equal(isAllowedExamPermission("fullscreen", page, origin), true);
  assert.equal(isAllowedExamPermission("fullscreen", { ...page, isMainFrame: false }, origin), false);
  assert.equal(
    isAllowedExamPermission("fullscreen", { ...page, requestingUrl: "https://app.example.com.evil.test/exam" }, origin),
    false,
  );
  assert.equal(isAllowedExamPermission("fullscreen", { isMainFrame: true }, origin), false);
  assert.equal(isAllowedExamPermission("fullscreen", undefined, origin), false);
  assert.equal(isAllowedExamPermission("fullscreen", page, null), false);
  for (const permission of [
    "media", "display-capture", "geolocation", "notifications", "clipboard-read", "clipboard-sanitized-write",
    "pointerLock", "keyboardLock", "openExternal", "fileSystem", "hid", "serial", "usb", "unknown",
  ]) {
    assert.equal(isAllowedExamPermission(permission, page, origin), false, permission);
  }
  const source = readFileSync(new URL("../electron/examWindow.ts", import.meta.url), "utf8");
  assert.match(source, /isAllowedExamPermission\(permission, details, options\.examOrigin\)/);
  assert.match(source, /setPermissionCheckHandler\(\(\) => false\)/);
});

test("every screen but the exam's own is covered; never the exam itself", () => {
  const [one, two, three] = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(displaysToCover([one], 1), []);
  assert.deepEqual(displaysToCover([one, two, three], 2), [one, three]);
  // The exam's screen was just unplugged or is not known: cover nothing.
  assert.deepEqual(displaysToCover([one, two], 9), []);
  assert.deepEqual(displaysToCover([one, two], null), []);
});

test("a covered screen explains itself in both languages and carries nothing else", () => {
  for (const language of ["en", "ar"] as const) {
    const url = coverPageUrl(language);
    assert.match(url, /^data:text\/html/);
    const html = decodeURIComponent(url);
    assert.ok(html.includes(coverText(language).title));
    assert.ok(html.includes(coverText(language).body));
    assert.doesNotMatch(html, /<script|https?:|ticket/i);
  }
  const source = readFileSync(new URL("../electron/examCovers.ts", import.meta.url), "utf8");
  // A click on a cover must not take focus: that would count as an exit.
  assert.match(source, /focusable: false/);
  assert.match(source, /showInactive\(\)/);
  assert.doesNotMatch(source, /\.(show|focus)\(\)/);
});

test("a failed exam page load is logged by code only, never with the ticket URL", () => {
  const url = buildExamUrl("https://app.example.com", "kxt_SECRET123");
  const error = Object.assign(new Error(`ERR_CONNECTION_REFUSED (-102) loading '${url}'`), {
    code: "ERR_CONNECTION_REFUSED",
    errno: -102,
    url,
  });
  const logged = examLoadErrorForLog(error);
  assert.deepEqual(logged, { code: "ERR_CONNECTION_REFUSED", errno: -102 });
  assert.doesNotMatch(JSON.stringify(logged), /kxt_|ticket|SECRET/);
  // Anything odd is dropped rather than logged.
  assert.deepEqual(examLoadErrorForLog({ code: `x ${url}`, errno: "1" }), { code: null, errno: null });
  assert.deepEqual(examLoadErrorForLog("boom"), { code: null, errno: null });
  assert.deepEqual(examLoadErrorForLog(null), { code: null, errno: null });
});

test("redactExamTicket strips the fragment and any ticket= value", () => {
  const url = buildExamUrl("https://app.example.com", "kxt_SECRET123");
  const text = redactExamTicket(`failed loading '${url}'`);
  assert.doesNotMatch(text, /SECRET/);
  assert.match(text, /https:\/\/app\.example\.com\/exam\?source=tracker#\[removed\]/);
  assert.equal(redactExamTicket("ticket=abc&x=1"), "ticket=[removed]&x=1");
});

test("the exam window logs a failed load through the sanitiser and refuses a second Start as OPENING", () => {
  const source = readFileSync(new URL("../electron/examWindow.ts", import.meta.url), "utf8");
  assert.match(source, /examLoadErrorForLog\(error\)/);
  assert.doesNotMatch(source, /error\.message/);
  assert.match(source, /if \(opening\) return \{ alreadyOpen: false, opening: true \}/);
  assert.match(source, /finally \{\s*opening = false;/);
});
