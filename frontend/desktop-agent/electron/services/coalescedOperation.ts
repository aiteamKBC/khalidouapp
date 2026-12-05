type Operation = () => Promise<void>;
type Batch = {
  operation: Operation;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
  next: Batch | null;
};

/** One active operation and one latest waiting operation for each identity scope. */
export function createCoalescedOperation() {
  const active = new Map<string, Batch>();

  function batch(operation: Operation): Batch {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((done, failed) => { resolve = done; reject = failed; });
    return { operation, promise, resolve, reject, next: null };
  }

  async function execute(key: string, current: Batch) {
    try {
      await current.operation();
      current.resolve();
    } catch (error) {
      current.reject(error);
    } finally {
      if (current.next) {
        active.set(key, current.next);
        void execute(key, current.next);
      } else {
        active.delete(key);
      }
    }
  }

  return {
    run(key: string, operation: Operation): Promise<void> {
      const current = active.get(key);
      if (current) {
        if (!current.next) current.next = batch(operation);
        else current.next.operation = operation;
        return current.next.promise;
      }
      const first = batch(operation);
      active.set(key, first);
      void execute(key, first);
      return first.promise;
    },
  };
}
