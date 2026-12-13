export interface FrameScheduler {
  request(callback: (timestamp: number) => void): number;
  cancel(id: number): void;
}

/** Large elapsed intervals retain their debt, but only this many complete
 * engine ticks run in one browser frame. Headless advancement is unchanged. */
export const MAX_BROWSER_TICKS_PER_FRAME = 4;

export function createPlaybackRateMeter(initialTick: number) {
  let tickAtStart = initialTick;
  let elapsedMs = 0;
  let rate: number | null = null;
  return (tick: number, deltaMs: number) => {
    elapsedMs += deltaMs;
    if (elapsedMs >= 1000) {
      rate = Math.round((tick - tickAtStart) * 1000 / elapsedMs) / 10;
      tickAtStart = tick;
      elapsedMs = 0;
    }
    return rate;
  };
}

/** Browser animation methods need their window receiver when invoked. */
export function browserFrameScheduler(browser: Pick<Window, "requestAnimationFrame" | "cancelAnimationFrame">): FrameScheduler {
  return {
    request: (callback) => browser.requestAnimationFrame(callback),
    cancel: (id) => browser.cancelAnimationFrame(id),
  };
}

/** One owned scheduling chain. Timestamp differences are playback input only.
 * The generation check also protects callbacks already dequeued during load. */
export function startRaceFrameLoop(scheduler: FrameScheduler, isCurrent: () => boolean,
  onElapsed: (deltaMs: number, now: number) => boolean): () => void {
  let stopped = false;
  let previous: number | null = null;
  let handle = 0;
  const frame = (now: number) => {
    if (stopped || !isCurrent()) return;
    if (previous !== null && !onElapsed(Math.max(0, now - previous), now)) { stopped = true; return; }
    previous = now;
    if (!stopped && isCurrent()) handle = scheduler.request(frame);
  };
  handle = scheduler.request(frame);
  return () => { stopped = true; scheduler.cancel(handle); };
}
