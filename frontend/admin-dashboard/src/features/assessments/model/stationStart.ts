// Pressing Start on the exam page must always end: either the exam starts or
// a message says why not. Nothing the browser does may hold it up for ever.

/**
 * How long Start waits for full screen. A browser answers in well under this;
 * a window that refuses full screen may never answer at all (Electron leaves
 * the requestFullscreen() promise pending when its permission handler says no,
 * which is what the tracker's exam window did up to 2.0.24).
 */
export const FULLSCREEN_WAIT_MS = 1_000;

/** Longest wait for the whole answer to a Start request (headers and body). */
export const START_ANSWER_MS = 25_000;

/**
 * Asks for full screen; true when it was granted in time. A refusal, a missing
 * API and silence all mean false, never an error: the exam starts without it.
 * `request` is called at once, so it still counts as part of the click.
 */
export async function askFullscreen(
  request: () => Promise<unknown> | undefined,
  waitMs: number = FULLSCREEN_WAIT_MS,
): Promise<boolean> {
  try {
    const asked = request();
    if (!asked) return false;
    await answeredWithin(asked, waitMs, () => new Error("no answer"));
    return true;
  } catch {
    return false;
  }
}

/** `work`, or a rejection with `late()` when it has not settled after `waitMs`. */
export function answeredWithin<T>(work: Promise<T>, waitMs: number, late: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(late()), waitMs);
    }),
  ]).finally(() => clearTimeout(timer));
}
