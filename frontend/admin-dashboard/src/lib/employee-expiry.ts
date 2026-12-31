// In-memory subscription only. Do not put a bearer token in a DOM/storage event.
type Watcher = (owner: string) => void;
const watchers = new Set<Watcher>();
export function watchEmployeeExpiry(token: string, expired: () => void) {
  const listener: Watcher = (owner) => {
    if (owner === token) expired();
  };
  watchers.add(listener);
  return () => {
    watchers.delete(listener);
  };
}
export function checkEmployeeExpiry(path: string, status: number, token?: string) {
  if (!token || (status !== 401 && !(status === 403 && path.split("?")[0] === "/employee-auth/me")))
    return;
  for (const listener of watchers) listener(token);
}
