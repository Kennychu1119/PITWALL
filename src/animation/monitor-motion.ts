import type {
  RaceSnapshot,
  SnapshotDriver,
} from "../simulation/runtime/race-snapshot.ts";
import { DISTANCE_SCALE } from "../simulation/engine/fixed-progress.ts";
import { realCircuit } from "../data/circuits/real-circuits.ts";
import { circuitGeometry, circuitSection } from "../data/circuits/registry.ts";
import {
  type MonitorPitLayout,
} from "./bellara-monitor-geometry.ts";
import {
  nextSnapshotBlend,
  snapshotBlendAlpha,
  type SnapshotBlend,
} from "./snapshot-blend.ts";

/** Reconcile the old known interval BEFORE replacing it. A busy browser may
 * publish another snapshot before its queued RAF runs; using only the last
 * painted coordinate would otherwise accumulate unbounded visual lag. */
export function advanceMonitorBlend(
  previous: SnapshotBlend | undefined,
  target: number,
  rendered: number | undefined,
  now: number,
  animate: boolean,
): SnapshotBlend {
  const settled =
    previous && animate
      ? sampleMonitorBlend(previous, now, rendered, true).progress
      : rendered;
  return nextSnapshotBlend(previous, target, settled, now, animate);
}

/** Late RAF callbacks must never undo a more recent layout-effect sample.
 * This clamps presentation to recorded endpoints, never advances the engine. */
export function sampleMonitorBlend(
  blend: SnapshotBlend,
  time: number,
  rendered: number | undefined,
  animate: boolean,
) {
  const rawAlpha = animate ? snapshotBlendAlpha(blend, time, 200) : 1;
  const progress = animate
    ? Math.min(
        blend.target,
        Math.max(
          rendered ?? blend.from,
          blend.from + (blend.target - blend.from) * rawAlpha,
        ),
      )
    : blend.target;
  return {
    progress,
    alpha:
      blend.target === blend.from
        ? 1
        : (progress - blend.from) / (blend.target - blend.from),
  };
}

export const MAX_VISUAL_OFFSET = 4.5;

/** Lateral samples can move in either direction while longitudinal speed is zero. */
export function sampleLateralBlend(blend: SnapshotBlend, now: number) {
  if (blend.from === blend.target) return { offset: blend.target, moving: false };
  const alpha = snapshotBlendAlpha(blend, now, 200);
  return { offset: blend.from + (blend.target - blend.from) * alpha, moving: alpha < 1 };
}

export function advanceLateralBlend(previous: SnapshotBlend | undefined, target: number, now: number, animate: boolean): SnapshotBlend {
  if (!animate || !previous) return { from: target, target, startedAt: now };
  if (previous.target === target) return previous;
  return { from: sampleLateralBlend(previous, now).offset, target, startedAt: now };
}
export interface CameraBattleLock {
  id: string;
  since: number;
}
/** UI-only dwell: losing a short-lived battle must not immediately switch the
 * camera to an unrelated pair. Manual pinning always wins. */
export function pickMonitorBattle<B extends { id: string }>(
  battles: readonly B[],
  requested: string | null,
  lock: CameraBattleLock | null,
  tick: number,
  follow: boolean,
) {
  const pinned = battles.find((b) => b.id === requested);
  if (!follow) return { active: pinned ?? battles[0], lock };
  if (pinned)
    return {
      active: pinned,
      lock: lock?.id === pinned.id ? lock : { id: pinned.id, since: tick },
    };
  const held = battles.find((b) => b.id === lock?.id);
  if (held) return { active: held, lock };
  if (lock && tick - lock.since < 80) return { active: undefined, lock };
  return {
    active: battles[0],
    lock: battles[0] ? { id: battles[0].id, since: tick } : null,
  };
}
export type LaneMode =
  | "NORMAL_LINE"
  | "FOLLOWING_LINE"
  | "ATTACK_PRESENTATION"
  | "DEFENCE_PRESENTATION"
  | "PASS_PRESENTATION";
interface LaneKey {
  tick: number;
  from: number;
  to: number;
  mode: LaneMode;
}
export type LaneHistory = ReadonlyMap<string, readonly LaneKey[]>;
const smooth = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};
const side = (id: string) =>
  [...id].reduce((n, c) => n + c.charCodeAt(0), 0) % 2 ? 1 : -1;
export function laneAt(keys: readonly LaneKey[], tick: number) {
  let lo = 0,
    hi = keys.length;
  while (lo + 1 < hi) {
    const m = (lo + hi) >> 1;
    if (keys[m].tick <= tick) lo = m;
    else hi = m;
  }
  const k = keys[lo],
    alpha = smooth((tick - k.tick) / 12);
  return {
    offset: alpha === 1 ? k.to : k.from + (k.to - k.from) * alpha,
    mode: k.mode,
  };
}
/** Reconstructible event-time envelope. No UI timers, RNG, or gameplay writes.
 * Build once per snapshot, not once per car per animation frame. */
export function laneHistories(snapshot: RaceSnapshot): LaneHistory {
  const tracks = new Map(
    snapshot.runningOrder.map((d) => [
      d.driverId,
      [
        {
          tick: 0,
          from: side(d.driverId) * 1.2,
          to: side(d.driverId) * 1.2,
          mode: "NORMAL_LINE" as LaneMode,
        },
      ],
    ]),
  );
  const retired = new Map(
    snapshot.runningOrder.map((d) => [
      d.driverId,
      d.condition?.retiredTick ?? Infinity,
    ]),
  );
  const set = (id: string, tick: number, to: number, mode: LaneMode) => {
    const keys = tracks.get(id);
    if (!keys || tick > retired.get(id)!) return;
    const current = laneAt(keys, tick);
    if (keys.at(-1)!.to === to) return;
    keys.push({ tick, from: current.offset, to, mode });
  };
  const events = [
    ...snapshot.trafficEvents.map((e) => ({ tick: e.tick, event: e })),
    ...(snapshot.raceControl?.history ?? [])
      .filter((e) => e.phase !== "GREEN")
      .map((e) => ({ tick: e.tick, event: null })),
  ].sort((a, b) => a.tick - b.tick);
  for (const { tick, event: e } of events) {
    if (!e) {
      for (const id of tracks.keys())
        set(id, tick, side(id) * 1.2, "NORMAL_LINE");
      continue;
    }
    if (e.type === "traffic-entered")
      set(e.driverId, tick, side(e.driverId) * 2.6, "FOLLOWING_LINE");
    if (e.type === "overtake-opportunity") {
      set(
        e.driverId,
        tick,
        side(e.driverId) * MAX_VISUAL_OFFSET,
        "ATTACK_PRESENTATION",
      );
      set(
        e.aheadDriverId,
        tick,
        -side(e.driverId) * 2.8,
        "DEFENCE_PRESENTATION",
      );
    }
    if (e.type === "traffic-cleared" || e.type === "overtake-completed") {
      set(
        e.driverId,
        tick,
        side(e.driverId) * 1.2,
        e.type === "overtake-completed" ? "PASS_PRESENTATION" : "NORMAL_LINE",
      );
      set(e.aheadDriverId, tick, side(e.aheadDriverId) * 1.2, "NORMAL_LINE");
    }
  }
  return tracks;
}

/** Pure visual pose. Longitudinal subunits are interpolated ONLY within known
 * authoritative endpoints. Track/pit SVG arc length never feeds the engine. */
export function monitorPose(
  snapshot: RaceSnapshot,
  driver: SnapshotDriver,
  pit: MonitorPitLayout,
  progressSubunits = driver.progressSubunits,
  previous: SnapshotDriver | null = null,
  offset = (driver.corridor?.offset ?? 0) / 1000,
) {
  if (
    !Number.isFinite(progressSubunits) ||
    progressSubunits < 0 ||
    progressSubunits > driver.progressSubunits ||
    !Number.isFinite(offset)
  )
    throw Error("Invalid rendered sample");
  const lapSize = snapshot.lapUnits * DISTANCE_SCALE,
    lap = Math.floor(progressSubunits / lapSize),
    fraction = (progressSubunits % lapSize) / lapSize;
  const entry = snapshot.pitModel.entryUnits / snapshot.lapUnits,
    service = snapshot.pitModel.serviceUnits / snapshot.lapUnits,
    exit = snapshot.pitModel.exitUnits / snapshot.lapUnits;
  // A slow frame can straddle more than one published snapshot after rejoin.
  // The recorded tyre-fit lap retains the route identity even after targetLap clears.
  const historicalStop = snapshot.pitHistory.some(
    (e) => e.driverId === driver.driverId && e.lap === lap + 1,
  );
  const target =
    driver.pitTargetLap === lap ||
    previous?.pitTargetLap === lap ||
    historicalStop
      ? lap
      : driver.pitTargetLap;
  const track = snapshot.circuit && snapshot.circuit.geometryVersion !== "monza-1.0.0"
    ? realCircuit(snapshot.circuit.id, snapshot.circuit.geometryVersion) : undefined;
  const base = {
    progressSubunits,
    fraction,
    sector: track ? 1 + track.sectors.filter(gate => fraction >= gate).length : Math.min(3, Math.floor(fraction * 3) + 1),
  };
  const mapped = !!track;
  const routeCandidates = [driver.pitTargetLap, previous?.pitTargetLap];
  const fitLap = mapped ? snapshot.pitHistory.findLast(event =>
    event.driverId === driver.driverId && event.lap <= lap + 1
  )?.lap : undefined;
  const withinPitRoute = (candidate: number | null | undefined): candidate is number =>
    candidate != null && progressSubunits >= (candidate + entry) * lapSize
    && progressSubunits < (candidate + exit) * lapSize;
  const activeRoute = mapped ? routeCandidates.find(withinPitRoute) : undefined;
  // A tyre fit pins the completed route after targetLap clears.
  const routeLap = activeRoute ?? (mapped && fitLap !== undefined
    && withinPitRoute(fitLap - 1 - Math.floor(service))
    ? fitLap - 1 - Math.floor(service) : undefined)
    ?? driver.pitTargetLap ?? previous?.pitTargetLap ?? (historicalStop ? lap - Math.floor(service) : null);
  const routeFraction = snapshot.circuit && routeLap !== null ? progressSubunits / lapSize - routeLap : fraction;
  if ((snapshot.circuit ? routeLap !== null : target === lap) && routeFraction >= entry && routeFraction < exit) {
    const fraction = routeFraction;
    const box = pit.boxes.find((b) => b.teamId === driver.teamId);
    if (!box) throw Error("Missing assigned garage");
    const incoming = fraction < service;
    const approach = service - (snapshot.sharedPitApproachUnits ?? 0) / snapshot.lapUnits;
    const boxIndex = pit.boxes.indexOf(box);
    const neighbor = pit.boxes[boxIndex + 1] ?? pit.boxes[boxIndex - 1];
    const boxApproachLength = mapped && neighbor
      ? Math.min(6, Math.abs(box.distance - neighbor.distance) * .65)
      : snapshot.circuit ? 6 : 22;
    const waitDistance = Math.max(0, box.distance - boxApproachLength);
    const clear = service + (snapshot.sharedPitClearanceUnits ?? 0) / snapshot.lapUnits;
    const routeDistance = incoming && snapshot.sharedPitApproachUnits
      ? fraction <= approach
        ? waitDistance * (fraction - entry) / (approach - entry)
        : waitDistance + (box.distance - waitDistance) * (fraction - approach) / (service - approach)
      : !incoming && snapshot.sharedPitClearanceUnits
        ? fraction <= clear
          ? box.distance + boxApproachLength * (fraction - service) / (clear - service)
          : box.distance + boxApproachLength + (pit.length - box.distance - boxApproachLength) * (fraction - clear) / (exit - clear)
      : incoming
      ? (box.distance * (fraction - entry)) / (service - entry)
      : box.distance +
        ((pit.length - box.distance) * (fraction - service)) / (exit - service);
    const segment = driver.pitPhase === "PIT_SERVICE" && progressSubunits === driver.progressSubunits
      ? "service" : incoming ? "entry-to-box" : "box-to-exit";
    const point = pit.sample(routeDistance);
    // Shared-box cars use a compact illustrated approach pocket. Its endpoints
    // are fixed by the authoritative approach/service distances; no timer or
    // extra waiting is introduced. Unrelated teams retain independent lanes.
    const pocket = snapshot.sharedPitApproachUnits && incoming
      ? fraction <= approach
        ? smooth((fraction - entry) / (approach - entry))
        : 1 - smooth((fraction - approach) / (service - approach))
      : 0;
    const pocketWidth = mapped ? 1.25 : 3;
    return {
      ...base,
      ...point,
      x: point.x + (snapshot.circuit ? point.nx * pocketWidth * pocket : 0),
      y: point.y + (snapshot.circuit ? point.ny * pocketWidth * pocket : -18 * pocket),
      route: "pit" as const,
      segment,
      routeDistance,
      lateralOffset: 0,
    };
  }
  const limit = driver.corridor && !mapped
    ? circuitSection(fraction * snapshot.lapUnits, snapshot.lapUnits, snapshot.circuit).limit / 1000
    : MAX_VISUAL_OFFSET;
  const extent = track?.lateral ?? limit;
  let lateral = Math.max(-extent, Math.min(extent, offset));
  // Match the exact centerline branch/merge; applies only to the stopping car.
  if (mapped && routeLap !== null) {
    lateral *= smooth(Math.abs(routeFraction - entry) / 0.02) * smooth(Math.abs(routeFraction - exit) / 0.02);
  } else if (target === lap)
    lateral *=
      smooth(Math.abs(fraction - entry) / 0.02) *
      smooth(Math.abs(fraction - exit) / 0.02);

  const p = circuitGeometry(snapshot.circuit).point(fraction);
  return {
    ...base,
    ...p,
    x: p.x + p.nx * lateral,
    y: p.y + p.ny * lateral,
    route: "main" as const,
    segment: "main",
    routeDistance: fraction,
    lateralOffset: lateral,
  };
}

export function shortestAngle(from: number, to: number) {
  return from + ((((to - from + 540) % 360) + 360) % 360) - 180;
}
export interface MonitorLabel {
  id: string;
  x: number;
  y: number;
  priority: number;
}
/** Small nearby labels only. Reject collisions instead of building leader lines. */
export function monitorLabels(
  items: readonly { id: string; x: number; y: number; priority: number }[],
  zoom: number,
  mobile = false,
  pixelScale = 1,
  carScale = 1,
): MonitorLabel[] {
  const limit = mobile ? 2 : zoom >= 1.7 ? 6 : 4,
    placed: MonitorLabel[] = [];
  const width = ((mobile ? 56 : 42) * pixelScale) / zoom,
    height = ((mobile ? 25 : 20) * pixelScale) / zoom;
  for (const item of [...items].sort(
    (a, b) => b.priority - a.priority || a.id.localeCompare(b.id),
  )) {
    if (placed.length >= limit) break;
    if (item.priority === 0 && zoom < 1.7) continue;
    const dy = Math.max(
      (22 * pixelScale) / zoom,
      carScale * 4.2 + (13 * pixelScale) / zoom,
    );
    const choices = [
      { x: item.x, y: item.y - dy },
      { x: item.x, y: item.y + dy },
      { x: item.x + (36 * pixelScale) / zoom, y: item.y },
    ];
    const p = choices.find(
      (p) =>
        p.x > 35 &&
        p.x < 1005 &&
        p.y > 30 &&
        p.y < 620 &&
        !placed.some(
          (q) => Math.abs(p.x - q.x) < width && Math.abs(p.y - q.y) < height,
        ),
    );
    if (p) placed.push({ id: item.id, ...p, priority: item.priority });
  }
  return placed;
}
