/** Retry metadata contains a token fingerprint, never another bearer token. */
export const AUTH_REFRESH_ATTEMPT_KEY = "khaliduo.auth.refresh-attempt";

export type RefreshAttempt = { tokenHash: string; requestId: string };

export function readRefreshAttempt(raw: string | null, tokenHash: string): RefreshAttempt | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<RefreshAttempt>;
    return value.tokenHash === tokenHash && typeof value.requestId === "string"
      && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.requestId)
      ? { tokenHash, requestId: value.requestId } : null;
  } catch {
    return null;
  }
}

export async function refreshTokenHash(token: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
}

export function createRefreshAttempt(tokenHash: string): RefreshAttempt {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return { tokenHash, requestId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` };
}
