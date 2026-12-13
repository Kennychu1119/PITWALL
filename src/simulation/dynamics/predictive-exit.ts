import { heatOffsetLimit, type HeatPose, type HeatRoad } from "./heat-motion.ts";
import { samplePhysicalTrack } from "./physical-track.ts";
import { reachableSpeedAt, type ReachableModel } from "./reachable-solo.ts";
import { wrapStation } from "./circuit-pack.ts";

// Track-only features. Store relative distance so later laps use the same geometry.
const exits = new WeakMap<HeatRoad, Map<number, number | null>>();
const competitiveExits = new WeakMap<HeatRoad, Map<number, number | null>>();
export function nextCornerExit(road: HeatRoad, station: number) {
  const local = wrapStation(station, road.lapMm);
  const cell = Math.floor(local / 5000);
  let cache = exits.get(road);
  if (!cache) { cache = new Map(); exits.set(road, cache); }
  if (!cache.has(cell)) {
    let peak = 0, exit: number | null = null;
    for (let delta = 15000; delta <= 250000; delta += 5000) {
      const k = Math.abs(samplePhysicalTrack(road.track, cell * 5000 + delta).curvatureE8);
      peak = Math.max(peak, k);
      if (peak > 550000 && k < peak / 2) { exit = delta + 25000; break; }
    }
    cache.set(cell, exit);
  }
  const delta = cache.get(cell);
  return delta == null ? null : station - local + cell * 5000 + delta;
}

export function competitiveNextCornerExit(road: HeatRoad, station: number) {
  const local = wrapStation(station, road.lapMm);
  const cell = Math.floor(local / 5000);
  let cache = competitiveExits.get(road);
  if (!cache) { cache = new Map(); competitiveExits.set(road, cache); }
  if (!cache.has(cell)) {
    let peak = 0, exit: number | null = null;
    for (let delta = 15000; delta <= 320000; delta += 5000) {
      const k = Math.abs(samplePhysicalTrack(road.track, cell * 5000 + delta).curvatureE8);
      peak = Math.max(peak, k);
      if (peak > 360000 && k < peak / 2) { exit = delta + 25000; break; }
    }
    cache.set(cell, exit);
  }
  const delta = cache.get(cell);
  return delta == null ? null : station - local + cell * 5000 + delta;
}

// Compare at a common gate. Inside the physically predicted prefix interpolate
// the actual crossing; beyond it use a short, bounded distance-domain estimate.
export function arrivalEstimate(road: HeatRoad, start: HeatPose, path: readonly { end: HeatPose }[], gate: number,
  solver: ReachableModel = road.solver, rangeM = 135) {
  if (gate <= start.sMm || path.length < 26) return null;
  let previous = start;
  for (let i = 0; i < 26; i++) {
    const p = path[i].end;
    if (p.sMm >= gate) return .1 * (i + (gate - previous.sMm) / (p.sMm - previous.sMm));
    previous = p;
  }
  const accel = Math.max(-7, Math.min(5, (previous.speedMmps - path[20].end.speedMmps) / 500));
  const remaining = extrapolateToGate(road, previous, gate, accel, rangeM, solver);
  return remaining === null ? null : 2.6 + remaining;
}

// Rivals remain free to react. Use their measured current motion; never treat
// their emergency stop reservation as their planned racing line.
export function extrapolateToGate(road: HeatRoad, previous: HeatPose, gate: number, accel: number, rangeM: number,
  solver: ReachableModel = road.solver) {
  const distance = (gate - previous.sMm) / 1000;
  if (distance <= 0 || distance > rangeM || previous.speedMmps < 12000) return null;
  let v = previous.speedMmps / 1000, t = 0;
  for (let i = 1; i <= 6; i++) {
    const s = Math.round(previous.sMm + distance * 1000 * i / 6);
    const k = samplePhysicalTrack(road.track, s).curvatureE8 / 1e8;
    const d = Math.sign(previous.dMm) * Math.min(Math.abs(previous.dMm / 1000), heatOffsetLimit(road,s));
    const length = distance / 6 * (1 - k*d);
    const cap = .90 * reachableSpeedAt(solver, s / 1000);
    const end = Math.min(cap, Math.sqrt(Math.max(0, v*v + 2*accel*length)));
    if (end < 10 || length <= 0) return null;
    t += 2*length/(v+end);
    v = end;
  }
  return t;
}
