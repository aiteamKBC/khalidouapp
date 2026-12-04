import assert from "node:assert/strict";
import test from "node:test";
import type { LookupFunction } from "node:net";
import { createTransportLookup } from "../electron/services/transportLookup.ts";

test("an IPv4 API resolves without waiting for a stalled dual-family DNS query", async () => {
  const resolver: LookupFunction = (_hostname, options, callback) => {
    assert.equal(options.family, 4, "the slow unspecified-family resolver must not be used");
    callback(null, "192.0.2.10", 4);
  };
  await new Promise<void>((resolve, reject) => {
    createTransportLookup(resolver)("api.example.test", {}, (error, address, family) => {
      if (error) return reject(error);
      assert.equal(address, "192.0.2.10");
      assert.equal(family, 4);
      resolve();
    });
  });
});

test("IPv6-only hosts retain connectivity through an IPv6 fallback", () => {
  const attempts: Array<number | undefined> = [];
  const resolver: LookupFunction = (_hostname, options, callback) => {
    attempts.push(options.family as number | undefined);
    if (options.family === 4) callback(Object.assign(new Error("no A record"), { code: "ENODATA" }), "");
    else callback(null, "2001:db8::10", 6);
  };
  createTransportLookup(resolver)("ipv6.example.test", {}, (error, address, family) => {
    assert.equal(error, null);
    assert.equal(address, "2001:db8::10");
    assert.equal(family, 6);
  });
  assert.deepEqual(attempts, [4, 6]);
});

test("all-address requests preserve their result shape and resolver hints", () => {
  createTransportLookup((_hostname, options, callback) => {
    assert.equal(options.all, true);
    assert.equal(options.hints, 32);
    callback(null, [{ address: "192.0.2.10", family: 4 }]);
  })("api.example.test", { all: true, hints: 32 }, (error, addresses) => {
    assert.equal(error, null);
    assert.deepEqual(addresses, [{ address: "192.0.2.10", family: 4 }]);
  });
});

test("transient DNS errors are surfaced without masking them as another address family", () => {
  let attempts = 0;
  const failure = Object.assign(new Error("resolver unavailable"), { code: "EAI_AGAIN" });
  createTransportLookup((_hostname, _options, callback) => {
    attempts++;
    callback(failure, "");
  })("api.example.test", {}, (error) => assert.equal(error, failure));
  assert.equal(attempts, 1);
});

test("an explicitly requested IPv6 lookup is honored", () => {
  createTransportLookup((_hostname, options, callback) => {
    assert.equal(options.family, 6);
    callback(null, "2001:db8::10", 6);
  })("ipv6.example.test", { family: 6 }, (error, address) => {
    assert.equal(error, null);
    assert.equal(address, "2001:db8::10");
  });
});
