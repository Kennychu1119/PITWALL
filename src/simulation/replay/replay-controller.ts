import { beginValidatedRaceRestoration, advanceRaceRestoration, matchesRecordedCheckpoint, RaceRestoreCancelled } from "../persistence/race-replay.ts";
import { stepRecordedCursor, type RecordedCursor } from "../persistence/recorded-inputs.ts";
import { raceCheckpoint } from "../persistence/race-save.ts";
import { parseReplayRecord, type ReplayRecord } from "./replay-record.ts";

export type ReplaySpeed = 0.5 | 1 | 2 | 4;
export interface ReplayOptions {
  checkpointInterval?: number;
  maxCheckpoints?: number;
  signal?: AbortSignal;
  onProgress?: (tick: number, end: number) => void;
  yieldControl?: () => Promise<void>;
}
function yieldUI(): Promise<void> {
  const scheduler = (globalThis as typeof globalThis & { scheduler?: { yield(): Promise<void> } }).scheduler;
  return scheduler?.yield ? scheduler.yield() : new Promise<void>(resolve => setTimeout(resolve, 0));
}
const RECONSTRUCTION_BUDGET_MS = 6;

/** Independent historical runtime. Never accepts a live runtime and exposes no
 * command API. Only verified engine checkpoints enter the bounded cache. */
export class ReplayController {
  readonly record: ReplayRecord;
  readonly checkpointStride: number;
  readonly maxCheckpoints: number;
  private checkpoints = new Map<number, RecordedCursor>();
  private cursor: RecordedCursor;
  private generation = 0;
  private accumulatorMs = 0;
  playing = false;
  speed: ReplaySpeed = 1;
  seeking = false;

  private constructor(record: ReplayRecord, initial: RecordedCursor, interval: number, max: number) {
    this.record = record;
    this.maxCheckpoints = max;
    // Reserve half for indexed history; half for recently visited locations.
    const indexedSlots = Math.max(2, Math.floor(max / 2));
    this.checkpointStride = Math.max(interval, Math.ceil(this.endTick / (indexedSlots - 1) / interval) * interval);
    this.cursor = { state: initial.state, nextInput: initial.nextInput };
    this.checkpoints.set(0, this.cursor);
  }
  static async open(json: string, options: ReplayOptions = {}): Promise<ReplayController> {
    const check = () => { if (options.signal?.aborted) throw new RaceRestoreCancelled(); };
    check();
    const interval = options.checkpointInterval ?? 200, max = options.maxCheckpoints ?? 16;
    if (!Number.isSafeInteger(interval) || interval < 1 || !Number.isSafeInteger(max) || max < 4 || max > 64) throw new Error("Invalid checkpoint configuration");
    const record = parseReplayRecord(json);
    let session = beginValidatedRaceRestoration(record.source);
    const controller = new ReplayController(record, session, interval, max);
    while (!session.verified) {
      check();
      const deadline = performance.now() + RECONSTRUCTION_BUDGET_MS;
      for (let n = 0; n < 32 && !session.verified && (n === 0 || performance.now() < deadline); n++) {
        session = advanceRaceRestoration(session, 1);
        if (session.state.tick % controller.checkpointStride === 0 || session.verified) controller.remember(session);
      }
      options.onProgress?.(session.state.tick, controller.endTick);
      if (!session.verified) await (options.yieldControl ?? yieldUI)();
    }
    check();
    return controller;
  }
  get state() { return this.cursor.state; }
  get endTick() { return this.record.source.checkpoint.tick; }
  get checkpointCount() { return this.checkpoints.size; }
  get checkpointTicks() { return [...this.checkpoints.keys()].sort((a, b) => a - b); }
  private remember(cursor: RecordedCursor) {
    this.checkpoints.delete(cursor.state.tick);
    this.checkpoints.set(cursor.state.tick, { state: cursor.state, nextInput: cursor.nextInput });
    while (this.checkpoints.size > this.maxCheckpoints) {
      const victim = [...this.checkpoints.keys()].find((tick) => tick !== 0 && tick !== this.endTick && tick % this.checkpointStride !== 0);
      if (victim === undefined) throw new Error("Checkpoint capacity invariant failed");
      this.checkpoints.delete(victim);
    }
  }
  play() { if (!this.seeking && this.state.tick < this.endTick) this.playing = true; }
  pause() { this.playing = false; }
  setSpeed(speed: ReplaySpeed) {
    if (![0.5, 1, 2, 4].includes(speed)) throw new Error("Unsupported replay speed");
    this.speed = speed;
  }
  cancelSeek() { this.generation++; this.seeking = false; }
  dispose() { this.cancelSeek(); this.pause(); }
  async seek(tick: number, options: Pick<ReplayOptions, "signal" | "yieldControl" | "onProgress"> = {}) {
    if (!Number.isSafeInteger(tick) || tick < 0 || tick > this.endTick) throw new Error("Replay tick is outside the recorded interval");
    this.pause(); this.accumulatorMs = 0;
    const generation = ++this.generation;
    this.seeking = true;
    const check = () => { if (generation !== this.generation || options.signal?.aborted) throw new RaceRestoreCancelled(); };
    try {
      check();
      let cursor = this.checkpoints.get(0)!;
      for (const cached of this.checkpoints.values()) {
        if (cached.state.tick <= tick && cached.state.tick > cursor.state.tick) cursor = cached;
      }
      while (cursor.state.tick < tick) {
        const deadline = performance.now() + RECONSTRUCTION_BUDGET_MS;
        for (let n = 0; n < 32 && cursor.state.tick < tick && (n === 0 || performance.now() < deadline); n++) {
          cursor = stepRecordedCursor(cursor, this.record.source.playerJournal);
        }
        options.onProgress?.(cursor.state.tick, tick);
        if (cursor.state.tick < tick) await (options.yieldControl ?? yieldUI)();
        check();
      }
      check();
      this.cursor = cursor; this.remember(cursor);
      this.verifyEnd();
      return this.state;
    } finally { if (generation === this.generation) this.seeking = false; }
  }
  restart() { return this.seek(0); }
  /** Lap N begins at the first recorded completion of lap N-1 (leader boundary).
   * Optional driverId uses that driver's own lap boundary. */
  tickForLap(lap: number, driverId?: string): number {
    if (!Number.isSafeInteger(lap) || lap < 1 || lap > this.state.scenario.raceLaps) throw new Error("Invalid replay lap");
    if (driverId && !this.state.drivers.some((driver) => driver.driverId === driverId)) throw new Error("Unknown lap reference driver");
    if (lap === 1) return 0;
    const event = this.record.source.checkpoint.strategyEvents.find((item) => item.type === "lap-time" && item.lap === lap - 1 && (!driverId || item.driverId === driverId));
    if (!event) throw new Error("Lap boundary has not been recorded");
    return event.tick;
  }
  advance(deltaMs: number, maxTicks = 100) {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) throw new Error("Invalid playback elapsed time");
    if (!this.playing || this.seeking) return;
    this.accumulatorMs += deltaMs * this.speed;
    let steps = 0;
    while (this.accumulatorMs >= 100 && this.state.tick < this.endTick && steps++ < maxTicks) {
      this.cursor = stepRecordedCursor(this.cursor, this.record.source.playerJournal);
      this.accumulatorMs -= 100;
    }
    if (this.state.tick === this.endTick) { this.pause(); this.accumulatorMs = 0; this.verifyEnd(); }
  }
  private verifyEnd() {
    if (this.state.tick === this.endTick && !matchesRecordedCheckpoint(raceCheckpoint(this.state), this.record.source.checkpoint)) throw new Error("Replay end checkpoint mismatch");
  }
}
