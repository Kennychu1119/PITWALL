import type { PaceView } from "../experiments/pace/pace-protocol";
export const metrics = {
  speed: ["Speed", "km/h"],
  lap: ["Completed laps", "s"],
  gap: ["Interval to car ahead", "s"],
  age: ["Tyre age at lap line", "laps"],
  condition: ["Tyre condition", "%"],
  temperature: ["Tyre temperature", "°C"],
  battery: ["Battery charge", "%"],
  deploy: ["Deployment · DC", "kW"],
  regen: ["Regeneration · DC", "kW"],
  position: ["Race position", "pos"],
  throttle: ["Requested throttle", "%"],
  acceleration: ["Acceleration", "m/s²"],
  pit: ["Pit strategy", "phase"],
} as const;
export type Metric = keyof typeof metrics;
export const phases = [
  "track",
  "requested",
  "entry",
  "lane",
  "queue",
  "service",
  "release",
  "exit",
  "merge",
] as const;
type Values = Record<Metric, number | null>;
type CarSample = {
  id: string;
  ahead?: string;
  set: number;
  compound?: string;
  lapNo: number;
  values: Values;
};
type Sample = { tick: number; cars: CarSample[] };
type LineEvent = {
  tick: number;
  lap: number;
  seconds: number | null;
  age: number;
};
const capacity = 4096;

// One instance belongs to one mounted race. The observer never writes to a worker snapshot.
export class TelemetryHistory {
  private ring: Sample[] = [];
  private next = 0;
  private lastTick = -1;
  private origin = -1;
  readonly stops = new Map<
    string,
    NonNullable<PaceView["pit"]>[number]["history"]
  >();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private revision = 0;
  readonly lines = new Map<string, LineEvent[]>();
  getVersion = () => this.revision;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
      if (!this.listeners.size) this.cancel();
    };
  };
  private cancel() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
  private notify() {
    if (this.listeners.size && this.timer === undefined)
      this.timer = setTimeout(() => {
        this.timer = undefined;
        ++this.revision;
        this.listeners.forEach((cb) => cb());
      }, 200);
  }
  clear() {
    this.cancel();
    this.ring = [];
    this.next = 0;
    this.lastTick = -1;
    this.lines.clear();
    this.stops.clear();
    this.origin = -1;
    this.notify();
  }
  observe(view: PaceView, force = false) {
    if (!view.unified) return;
    if (view.tick < this.lastTick) this.clear();
    if (this.origin < 0) this.origin = view.tick;
    for (const e of view.unified.lines) {
      if (e.tick < this.origin) continue;
      const events = this.lines.get(e.id) ?? [];
      if (events.at(-1)?.tick !== e.tick) {
        events.push(e);
        if (events.length > 128) events.shift();
        this.lines.set(e.id, events);
      }
    }
    const previous = this.ring[(this.next - 1 + capacity) % capacity];
    const changed = view.drivers.some((driver, i) => {
      const pit = view.pit?.find(car => car.id === driver.id);
      const prior = previous?.cars[i];
      return prior?.values.pit !== phases.indexOf(pit?.phase ?? "track") ||
        prior?.set !== (pit?.history.at(-1)?.set ?? 1);
    });
    if (!force && !changed && view.tick - this.lastTick < 5) return;
    const cars = view.drivers.map((d) => {
      const index = view.rows.findIndex((row) => row.id === d.id),
        row = view.rows[index],
        pit = view.pit?.find((c) => c.id === d.id);
      if (pit) this.stops.set(d.id, pit.history.slice(-64));
      const gap = view.unified!.gaps[index]?.interval,
        flow = d.energy?.lastFlow;
      return {
        id: d.id,
        ahead: view.rows[index - 1]?.id,
        set: pit?.history.at(-1)?.set ?? 1,
        compound: pit?.compound,
        lapNo: row?.laps ?? 0,
        values: {
          speed: d.speedMmps * 0.0036,
          lap: null,
          age: null,
          gap: gap?.kind === "split" ? gap.amount : null,
          condition: d.tyre ? 100 - d.tyre.wearPpb / 1e7 : null,
          temperature: d.tyre ? d.tyre.temperatureMilliC / 1000 : null,
          battery: d.energy?.percent ?? null,
          deploy: flow ? flow.dcDeployJ / 100 : null,
          regen: flow ? flow.dcRegenJ / 100 : null,
          position: index < 0 ? null : index + 1,
          throttle: d.throttlePpm / 10000,
          acceleration: d.accelerationMmps2 / 1000,
          pit: pit ? phases.indexOf(pit.phase) : null,
        },
      };
    });
    const sample = { tick: view.tick, cars };
    if (previous && view.tick === this.lastTick)
      this.ring[(this.next - 1 + capacity) % capacity] = sample;
    else {
      this.ring[this.next] = sample;
      this.next = (this.next + 1) % capacity;
    }
    this.lastTick = view.tick;
    this.notify();
  }
  samples() {
    return this.ring.length === capacity
      ? [...this.ring.slice(this.next), ...this.ring.slice(0, this.next)]
      : this.ring.slice();
  }
}
