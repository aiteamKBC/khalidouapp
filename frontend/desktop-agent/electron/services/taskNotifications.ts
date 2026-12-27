import type { SyncContext } from "./syncIdentity.js";
import type { TaskNotice, TaskNoticeFeed } from "./taskDeliveryTypes.js";

type Dependencies = {
  capture: () => SyncContext | null;
  current: (context: SyncContext) => boolean;
  ownerKey: (context: SyncContext) => string;
  load: (context: SyncContext) => Promise<TaskNoticeFeed>;
  update: (feed: TaskNoticeFeed) => void;
  notify: (notice: TaskNotice, context: SyncContext) => void;
  /** Which of the new notices to show; only the newest when left out. */
  pick?: (fresh: TaskNotice[]) => TaskNotice[];
  now: () => number;
};
const empty = (): TaskNoticeFeed => ({
  enabled: false,
  unread_count: 0,
  items: [],
});

/** One bounded request at a time; credentials remain inside the captured context. */
export class TaskNotificationMonitor {
  private value = empty();
  private owner = "";
  private seen = new Set<string>();
  private active: Promise<TaskNoticeFeed> | null = null;
  private retryAt = 0;
  private dependencies: Dependencies;
  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }
  snapshot() {
    return this.value;
  }
  poll(): Promise<TaskNoticeFeed> {
    const context = this.dependencies.capture();
    const owner = context ? this.dependencies.ownerKey(context) : "";
    if (owner !== this.owner || !context) {
      this.owner = owner;
      this.seen.clear();
      this.retryAt = 0;
      this.value = { ...empty(), ownerKey: owner };
      this.dependencies.update(this.value);
    }
    if (!context) return Promise.resolve(this.value);
    if (this.active) return this.active;
    if (this.dependencies.now() < this.retryAt)
      return Promise.resolve(this.value);
    this.active = this.load(context, owner).finally(() => {
      this.active = null;
    });
    return this.active;
  }
  private async load(context: SyncContext, owner: string) {
    try {
      const next = await this.dependencies.load(context);
      if (!this.dependencies.current(context) || this.owner !== owner)
        return this.value;
      const fresh = next.items.filter(
        (notice) =>
          !this.seen.has(notice.id) &&
          Date.parse(notice.created_at) >=
            this.dependencies.now() - 10 * 60_000,
      );
      for (const notice of next.items) this.seen.add(notice.id);
      if (this.seen.size > 1000)
        this.seen = new Set([...this.seen].slice(-500));
      this.value = { ...next, ownerKey: owner };
      this.dependencies.update(this.value);
      const shown = this.dependencies.pick?.(fresh) ?? fresh.slice(0, 1);
      for (const notice of shown) this.dependencies.notify(notice, context);
    } catch (error) {
      if (!this.dependencies.current(context) || this.owner !== owner)
        return this.value;
      const failure = error as {
        response?: { headers?: Record<string, unknown> };
      };
      const seconds = Number(failure.response?.headers?.["retry-after"]);
      this.retryAt =
        this.dependencies.now() +
        (Number.isFinite(seconds) && seconds > 0
          ? Math.min(seconds, 3600) * 1000
          : 30_000);
      this.value = { ...this.value, unavailable: true };
      this.dependencies.update(this.value);
    }
    return this.value;
  }
}
