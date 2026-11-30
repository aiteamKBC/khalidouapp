import { getDeviceToken, loadIdentity } from "./identityStore.js";

export type SyncOwner = {
  companyId: string;
  employeeId: string;
  deviceId: string;
};
export type SyncContext = { owner: SyncOwner; token: string };

export function syncOwnerKey(owner: SyncOwner | null): string | null {
  return owner &&
    [owner.companyId, owner.employeeId, owner.deviceId].every(
      (value) => typeof value === "string" && value.length > 0,
    )
    ? JSON.stringify([owner.companyId, owner.employeeId, owner.deviceId])
    : null;
}

export function activeSyncOwner(): SyncOwner | null {
  const identity = loadIdentity();
  return identity.companyId && identity.employeeId && identity.deviceId
    ? {
        companyId: identity.companyId,
        employeeId: identity.employeeId,
        deviceId: identity.deviceId,
      }
    : null;
}

/** Credentials stay in memory; only the non-secret owner is persisted. */
export function captureSyncContext(): SyncContext | null {
  const owner = activeSyncOwner();
  const token = getDeviceToken();
  return owner && token ? { owner: Object.freeze(owner), token } : null;
}

export function syncContextIsCurrent(context: SyncContext): boolean {
  try {
    return (
      syncOwnerKey(activeSyncOwner()) === syncOwnerKey(context.owner) &&
      getDeviceToken() === context.token
    );
  } catch {
    return false;
  }
}
