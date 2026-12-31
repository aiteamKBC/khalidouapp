import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkManagerViewAsk, isManagerGuest, isManagerPage, managerLoadError, managerPlace, managerViewUrl } from "../electron/services/managerViewPolicy.ts";

const portal = "https://portal.example.com/employee";
const partition = "houses-11111111-1111-4111-8111-111111111111";

test("the main window holds only an empty guest in a partition of its own", () => {
  assert.equal(isManagerGuest({ src: "about:blank", partition }), true);
  assert.equal(isManagerGuest({ src: portal, partition }), false);
  // One that is kept on disk, the tracker's own, and none.
  for (const other of [`persist:${partition}`, "", undefined, "houses-", `${partition}/../x`]) {
    assert.equal(isManagerGuest({ src: "about:blank", partition: other }), false, String(other));
  }
});

test("the guest loads the portal's sign-in and the houses, and nothing else", () => {
  for (const path of ["/employee", "/employee?handoff=x", "/auction-houses", "/auction-houses/1/column/c2?show=list"]) {
    assert.equal(isManagerPage(`https://portal.example.com${path}`, portal), true, path);
  }
  for (const target of [
    "https://portal.example.com/payroll", "https://portal.example.com/auction-houses-old", "https://portal.example.com.evil.example/employee",
    "http://portal.example.com/employee", "https://portal.example.com:444/employee", "javascript:alert(1)", "file:///C:/x", "about:blank", "",
  ]) assert.equal(isManagerPage(target, portal), false, target);
  assert.equal(isManagerPage(portal, "not an address"), false);
});

test("leaving the houses means back to my work", () => {
  assert.equal(managerPlace("https://portal.example.com/auction-houses/1"), "houses");
  assert.equal(managerPlace("https://portal.example.com/employee"), "elsewhere");
  assert.equal(managerPlace("about:blank"), "elsewhere");
});

test("the sign-in link carries the language and the view", () => {
  const url = new URL(managerViewUrl(portal, "a+b&c", { language: "ar", look: "list" }));
  assert.equal(url.origin + url.pathname, portal);
  assert.deepEqual(Object.fromEntries(url.searchParams), { view: "manage-houses", lang: "ar", look: "list" });
  // The sign-in follows the `#`: no server and no referrer gets it.
  assert.equal(new URLSearchParams(url.hash.slice(1)).get("handoff"), "a+b&c");
  assert.equal(url.href.split("#")[0]!.includes("handoff"), false);
});

test("only a language and a view may be asked for", () => {
  assert.deepEqual(checkManagerViewAsk({ language: "en", look: "cards", url: "https://evil.example" }), { language: "en", look: "cards" });
  for (const asked of [null, "en", {}, { language: "fr", look: "cards" }, { language: "en" }, { language: "en", look: "x" }]) {
    assert.equal(checkManagerViewAsk(asked), null);
  }
});

test("a failed load is told by its number, never by its address", () => {
  const address = managerViewUrl(portal, "SECRET-SIGN-IN", { language: "en", look: "cards" });
  const error = Object.assign(new Error(`ERR_INTERNET_DISCONNECTED (-106) loading '${address}'`), { errno: -106, code: "ERR_INTERNET_DISCONNECTED", url: address });
  assert.equal(managerLoadError(error), -106);
  for (const other of [new Error(address), address, null, undefined, { errno: address }]) assert.equal(managerLoadError(other), null);
});

test("the view keeps nothing, opens nothing, and closes before the last sync of a sign-out", () => {
  const view = readFileSync(new URL("../electron/managerView.ts", import.meta.url), "utf8");
  for (const rule of [/clearStorageData/, /clearCache/, /"will-download"/, /action: "deny"/, /"will-frame-navigate"/, /navigationHistory\.clear/]) assert.match(view, rule);
  assert.doesNotMatch(view, /log\.|console\./);
  const main = readFileSync(new URL("../electron/main.ts", import.meta.url), "utf8");
  const signOut = main.slice(main.indexOf("async function logoutDevice"));
  assert.ok(signOut.indexOf("closeManagerView()") > 0 && signOut.indexOf("closeManagerView()") < signOut.indexOf("await "));
  assert.doesNotMatch(main, /crashReporter/);
});
