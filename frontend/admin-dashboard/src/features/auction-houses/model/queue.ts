/** Runs at most `limit` jobs at a time, in order, so a page of pictures never asks for all of them at once.
 *  A job whose `wanted` has turned false before its turn is dropped. */
export function queue(limit: number) {
  const waiting: (() => void)[] = [];
  let running = 0;
  const next = () => {
    while (running < limit && waiting.length) waiting.shift()!();
  };
  return <T>(job: () => Promise<T>, wanted: () => boolean = () => true) =>
    new Promise<T | null>((resolve, reject) => {
      waiting.push(() => {
        if (!wanted()) return resolve(null);
        running++;
        job()
          .then(resolve, reject)
          .finally(() => {
            running--;
            next();
          });
      });
      next();
    });
}
