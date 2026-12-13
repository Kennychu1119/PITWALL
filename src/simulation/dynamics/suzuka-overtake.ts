import type { EnergyForecast } from "./hybrid-energy.ts";
import type { PhysicalHeat } from "./physical-heat.ts";

// Provisional landmark mapping on physical-road-1.0.0. T17 exit and the
// T18 curvature apex occur here, measured from PITWALL's estimated control line.
export const SUZUKA_OVERTAKE = {
  geometryHash: "5c545b3dda42df13213c9c0eef9594ca57ff3c1a7964b30113bac39eeff8b46a",
  detectionMm: 5_542_000,
  activationMm: 5_628_000,
  gapUs: 1_000_000,
} as const;

type DriverOvertake = {
  readonly gapUs: number | null;
  readonly pendingAtMm: number | null;
  readonly activeUntilMm: number;
};
export type OvertakeTiming = {
  readonly previousDetectionUs: number | null;
  readonly precedingDetectionUs: number | null;
  readonly drivers: readonly DriverOvertake[];
};

export function startOvertakeTiming(count: number): OvertakeTiming {
  return { previousDetectionUs: null, precedingDetectionUs: null, drivers: Array.from({ length: count }, () => ({
    gapUs: null, pendingAtMm: null, activeUntilMm: 0,
  })) };
}

/** Resolve crossings at the actual interpolated time, including several
 * cars or both lines crossing within one authoritative simulation tick. */
export function advanceOvertakeTiming(state: OvertakeTiming, before: PhysicalHeat, after: PhysicalHeat,
  excluded: ReadonlySet<number>): OvertakeTiming {
  const { lapMm } = before.road;
  const gates = [{ sMm: SUZUKA_OVERTAKE.detectionMm, detection: true }, { sMm: SUZUKA_OVERTAKE.activationMm, detection: false }];
  const crossings: { slot: number; sMm: number; detection: boolean; timeUs: number }[] = [];
  for (const [slot, driver] of before.drivers.entries()) {
    if (excluded.has(slot) || driver.finishUs !== null || driver.plan.withdrawn) continue;
    const start = driver.pose.sMm, end = after.drivers[slot].pose.sMm;
    for (const gate of gates) {
      const sMm = (Math.floor((start - gate.sMm) / lapMm) + 1) * lapMm + gate.sMm;
      if (end < sMm || end <= start) continue;
      crossings.push({ ...gate, sMm, slot, timeUs: before.tick * 100_000 + Math.round((sMm - start) / (end - start) * 100_000) });
    }
  }
  if (!crossings.length && ![...excluded].some(slot => state.drivers[slot].pendingAtMm !== null || state.drivers[slot].activeUntilMm)) return state;
  let previousDetectionUs = state.previousDetectionUs;
  let precedingDetectionUs = state.precedingDetectionUs;
  const drivers = [...state.drivers];
  for (const slot of excluded) drivers[slot] = { ...drivers[slot], pendingAtMm: null, activeUntilMm: 0 };
  crossings.sort((a, b) => a.timeUs - b.timeUs || Number(b.detection) - Number(a.detection) || a.slot - b.slot);
  for (const { slot, sMm, detection, timeUs } of crossings) {
    const driver = drivers[slot];
    if (detection) {
      if (timeUs !== previousDetectionUs) {
        precedingDetectionUs = previousDetectionUs;
        previousDetectionUs = timeUs;
      }
      // Equal timestamps are side by side. Both compare with the same
      // distinct earlier crossing, independent of storage order.
      const gapUs = precedingDetectionUs === null ? null : timeUs - precedingDetectionUs;
      const eligible = gapUs !== null && gapUs < SUZUKA_OVERTAKE.gapUs;
      drivers[slot] = { ...driver, gapUs, pendingAtMm: eligible
        ? sMm + SUZUKA_OVERTAKE.activationMm - SUZUKA_OVERTAKE.detectionMm : null };
    } else {
      drivers[slot] = { ...driver, pendingAtMm: null,
        activeUntilMm: driver.pendingAtMm === sMm ? sMm + lapMm : 0 };
    }
  }
  return { previousDetectionUs, precedingDetectionUs, drivers };
}

export function overtakeEnergy(driver: DriverOvertake, lapMm: number, old: EnergyForecast["overtake"]) {
  return { lapMm, activeUntilMm: driver.activeUntilMm, rechargeLap: old?.rechargeLap ?? null };
}
