import assert from "node:assert/strict";
import test from "node:test";
import {
  ABOUT_ME_MAX,
  CORRECTION_FIELDS,
  checkAboutMe,
  checkCancelRequest,
  checkCorrection,
  checkExamRequest,
  checkJdComment,
  checkLanguage,
  checkUuid,
  isUuid,
  jdPdfFileName,
  looksLikePdf,
} from "../electron/services/agentInputValidation.ts";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

test("ids must be UUIDs", () => {
  assert.equal(isUuid(ID), true);
  assert.equal(checkUuid(ID.toUpperCase()).ok, true);
  for (const value of ["", "123", `${ID}x`, "../etc/passwd", null, 5, {}]) {
    assert.equal(checkUuid(value).ok, false, String(value));
  }
});

test("job description comments need 10 to 2000 characters; the section is optional", () => {
  assert.deepEqual(checkJdComment({ comment: "too short" }), { ok: false, error: "COMMENT_TOO_SHORT" });
  assert.deepEqual(checkJdComment({ comment: "   abcdefghi   " }), { ok: false, error: "COMMENT_TOO_SHORT" });
  assert.deepEqual(checkJdComment({ comment: "Ten chars!" }), {
    ok: true,
    value: { comment: "Ten chars!", section: null },
  });
  assert.equal(checkJdComment({ comment: "x".repeat(2000) }).ok, true);
  assert.deepEqual(checkJdComment({ comment: "x".repeat(2001) }), { ok: false, error: "COMMENT_TOO_LONG" });
  // Arabic counts characters, not bytes.
  assert.equal(checkJdComment({ comment: "أرجو تعديل هذا القسم" }).ok, true);
  assert.deepEqual(checkJdComment({ comment: "Please change the skills list", section: " Skills " }), {
    ok: true,
    value: { comment: "Please change the skills list", section: "Skills" },
  });
  assert.equal(checkJdComment({ comment: "Please change it", section: "x".repeat(201) }).ok, false);
  assert.equal(checkJdComment({ comment: "Please change it", section: 7 }).ok, false);
  assert.equal(checkJdComment({ comment: 12345678901 }).ok, false);
  assert.equal(checkJdComment(null).ok, false);
});

test("about me is at most 1000 characters", () => {
  assert.deepEqual(checkAboutMe("  hello \r\n world "), { ok: true, value: "hello \n world" });
  assert.equal(checkAboutMe("x".repeat(ABOUT_ME_MAX)).ok, true);
  assert.equal(checkAboutMe("x".repeat(ABOUT_ME_MAX + 1)).ok, false);
  assert.equal(checkAboutMe(5).ok, false);
});

test("corrections use the contract's fields and limits", () => {
  assert.equal(CORRECTION_FIELDS.length, 16);
  assert.deepEqual(checkCorrection({ field: "job_title", requestedValue: " Developer ", comment: "" }), {
    ok: true,
    value: { field: "job_title", requested_value: "Developer", comment: null },
  });
  assert.equal(checkCorrection({ field: "salary", requestedValue: "1" }).ok, false);
  assert.equal(checkCorrection({ field: "name", requestedValue: "  " }).ok, false);
  assert.equal(checkCorrection({ field: "name", requestedValue: "x".repeat(501) }).ok, false);
  assert.equal(checkCorrection({ field: "name", requestedValue: "x", comment: "y".repeat(1001) }).ok, false);
});

test("exam requests and cancellations are checked", () => {
  assert.deepEqual(checkExamRequest({ instrumentId: ID, note: " please ", requestKey: "abcdef12" }), {
    ok: true,
    value: { instrument_id: ID, note: "please", request_key: "abcdef12" },
  });
  assert.equal(checkExamRequest({ instrumentId: "x", requestKey: "abcdef12" }).ok, false);
  assert.equal(checkExamRequest({ instrumentId: ID, requestKey: "short" }).ok, false);
  assert.equal(checkExamRequest({ instrumentId: ID, requestKey: "abcdef12", note: "n".repeat(1001) }).ok, false);
  assert.equal(checkCancelRequest({ requestId: ID, expectedRevision: 3 }).ok, true);
  assert.equal(checkCancelRequest({ requestId: ID, expectedRevision: 0 }).ok, false);
  assert.equal(checkCancelRequest({ requestId: ID, expectedRevision: 1.5 }).ok, false);
});

test("language, PDF names and PDF bytes", () => {
  assert.equal(checkLanguage("ar"), "ar");
  assert.equal(checkLanguage("fr"), "en");
  assert.equal(jdPdfFileName({ number: 3, title: 'Dev: "lead"/ops\u0001' }), "Job description - Dev lead ops v3.pdf");
  assert.equal(jdPdfFileName({}), "Job description.pdf");
  assert.equal(looksLikePdf(new TextEncoder().encode("%PDF-1.7")), true);
  assert.equal(looksLikePdf(new TextEncoder().encode("<html>")), false);
});
