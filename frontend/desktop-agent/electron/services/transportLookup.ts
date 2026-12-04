import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";

// Some employee DNS resolvers stall dual-family lookups for 8-11 seconds even
// though the API's A record resolves immediately. Prefer an A lookup without
// changing Windows DNS, pinning an IP or bypassing TLS hostname verification.
// IPv6-only hosts still work, and an explicitly requested IPv6 lookup is kept.
export function createTransportLookup(
  resolve: LookupFunction = lookup as LookupFunction,
): LookupFunction {
  return (hostname, options, callback) => {
    if (options.family === 6) {
      resolve(hostname, options, callback);
      return;
    }
    resolve(hostname, { ...options, family: 4 }, (error, address, family) => {
      if (error?.code === "ENOTFOUND" || error?.code === "ENODATA") {
        resolve(hostname, { ...options, family: 6 }, callback);
        return;
      }
      callback(error, address, family);
    });
  };
}
