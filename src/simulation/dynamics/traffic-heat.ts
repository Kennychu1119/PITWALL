import { compatible, rollout, type HeatAudit, type HeatMetrics, type HeatPlan, type HeatSetup, type Neighbor }
  from "./physical-heat.ts";
import { heatOffsetLimit, type HeatRoad, type HeatPose, type HeatVehicle } from "./heat-motion.ts";
import { advanceRacecraftHeat, createRacecraftHeat, saveRacecraftHeat, type RacecraftCost, type RacecraftHeat, type RacecraftPolicy }
  from "./racecraft-heat.ts";
import type { PhysicalTrack } from "./physical-track.ts";

export const TRAFFIC_HEAT_VERSION = "frenet-physical-heat-3.0.0";
export interface TrafficHeat extends RacecraftHeat {
  readonly model: typeof TRAFFIC_HEAT_VERSION;
}

const DRIVE_TICKS = 14;
const TAPER_SPEED_MPS = 12;

/** Try a short forward reservation before the discretionary taper turns an
 * off-line yield into a parked state. A legal braking tail remains mandatory. */
export function taperContinuation(road: HeatRoad, car: HeatVehicle, start: HeatPose, previous: HeatPlan,
  neighbors: readonly Neighbor[], tick: number, metrics?: HeatMetrics, centerOnly = false, requireRoadExit = false): HeatPlan | null {
  const stop = previous.still.end;
  if (start.speedMmps > 18_000 || Math.abs(start.dMm) < 1800 ||
    previous.intent !== "yield" || Math.abs(stop.dMm) < 1700 ||
    Math.abs(stop.dMm) + 300 < heatOffsetLimit(road, stop.sMm + 4500) * 1000) return null;
  const targets = centerOnly ? [0] : [0, start.dMm, start.dMm + Math.sign(start.dMm) * 350];
  for (const targetMm of targets) {
    const candidate = rollout(road, car, start, neighbors, tick, "follow", targetMm, metrics,
      DRIVE_TICKS, true, undefined, false, TAPER_SPEED_MPS);
    if (!candidate || candidate.still.end.sMm < stop.sMm + 2000 ||
      !neighbors.every(n => compatible(road, candidate, n.plan, tick, metrics))) continue;
    if (requireRoadExit) {
      const endpoint = candidate.still.end;
      const exit = rollout(road, car, endpoint, [], tick + candidate.spans.length, "follow", 0, metrics,
        26, true, undefined, false, TAPER_SPEED_MPS);
      if (!exit || Math.abs(exit.still.end.dMm) > 1200) continue;
    }
    return candidate;
  }
  return null;
}

type RecordContinuation = (entry: { tick: number; driver: string; driveTicks: number; targetMm: number }) => void;

export function taperPolicy(centerOnly = false, report?: RecordContinuation, requireRoadExit = false): RacecraftPolicy {
  return {
    afterReservations(run, bank, revisions, due, metrics) {
      const { drivers, road, tick, setup: { vehicles } } = run;
      for (const slot of due) {
        const current = drivers[slot];
        if (current.finishUs !== null || bank[slot].intent !== "yield") continue;
        const neighbors = bank.flatMap((plan, i) => i === slot ? [] : [{ slot: i, plan }]);
        const candidate = taperContinuation(road, vehicles[slot], current.pose, bank[slot], neighbors, tick, metrics,
          centerOnly, requireRoadExit);
        if (!candidate) continue;
        bank[slot] = candidate;
        revisions[slot] = { plan: candidate, target: revisions[slot]?.target ?? current.target,
          reason: "returned-to-follow", defended: null };
        report?.({ tick, driver: vehicles[slot].id, driveTicks: DRIVE_TICKS, targetMm: candidate.targetMm });
      }
    },
  };
}

const policy = taperPolicy();

export function advanceTrafficHeat(run: TrafficHeat, metrics?: HeatMetrics, audit?: HeatAudit, cost?: RacecraftCost): TrafficHeat {
  const next = advanceRacecraftHeat(run, metrics, audit, cost, policy);
  return next === run ? run : { ...next, model: run.model };
}

export function createTrafficHeat(track: PhysicalTrack, setup: HeatSetup): TrafficHeat {
  return { ...createRacecraftHeat(track, setup), model: TRAFFIC_HEAT_VERSION };
}

export function saveTrafficHeat(run: TrafficHeat) {
  return JSON.stringify({ version: TRAFFIC_HEAT_VERSION, state: JSON.parse(saveRacecraftHeat(run)) });
}

export function restoreTrafficHeat(track: PhysicalTrack, json: string): TrafficHeat {
  if (json.length > 2_000_000) throw new Error("Traffic checkpoint size exceeded");
  const data = JSON.parse(json);
  const heat = data?.state?.heat;
  if (data?.version !== TRAFFIC_HEAT_VERSION || heat?.geometryHash !== track.sha256 ||
    !Number.isSafeInteger(heat?.tick) || heat.tick < 0 || heat.tick > 60_000) throw new Error("Incompatible traffic checkpoint");
  let run = createTrafficHeat(track, heat.setup);
  while (run.heat.tick < heat.tick) {
    const next = advanceTrafficHeat(run);
    if (next === run) throw new Error("Traffic checkpoint extends past completion");
    run = next;
  }
  if (saveTrafficHeat(run) !== JSON.stringify(data)) throw new Error("Traffic checkpoint mismatch");
  return run;
}
