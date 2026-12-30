import assert from "node:assert/strict";
import test from "node:test";
import { checkManagerViewAsk, isManagerGuest, isManagerPage, managerPlace, managerViewUrl } from "../electron/services/managerViewPolicy.ts";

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
  assert.deepEqual(Object.fromEntries(url.searchParams), { handoff: "a+b&c", view: "manage-houses", lang: "ar", look: "list" });
});

test("only a language and a view may be asked for", () => {
  assert.deepEqual(checkManagerViewAsk({ language: "en", look: "cards", url: "https://evil.example" }), { language: "en", look: "cards" });
  for (const asked of [null, "en", {}, { language: "fr", look: "cards" }, { language: "en" }, { language: "en", look: "x" }]) {
    assert.equal(checkManagerViewAsk(asked), null);
  }
});
