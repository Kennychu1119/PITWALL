import type { GateCrossing, RaceScenario, SimDriverState } from "../../domain/simulation.ts";

export const MICROSECONDS_PER_MILLISECOND = 1000;

/** Integer distance integration with fractional track units carried, never discarded. */
export function integrateProgress(driver: SimDriverState, scenario: RaceScenario) {
  const numerator = scenario.lapUnits * scenario.timestepMs + driver.progressRemainder;
  return {
    totalProgressUnits: driver.totalProgressUnits + Math.floor(numerator / driver.baselineLapTimeMs),
    progressRemainder: numerator % driver.baselineLapTimeMs,
  };
}

export function crossedGates(
  driver: SimDriverState,
  nextProgressUnits: number,
  scenario: RaceScenario,
  elapsedMs: number,
): GateCrossing[] {
  const crossings: GateCrossing[] = [];
  const gateCount = scenario.timingGates.length;
  let sequence = (driver.timing.at(-1)?.sequence ?? 0) + 1;
  let previousAtUs = driver.timing.at(-1)?.atUs ?? 0;
  for (;;) {
    const gateIndex = (sequence - 1) % gateCount;
    const lapIndex = Math.floor((sequence - 1) / gateCount);
    const gateDistance = lapIndex * scenario.lapUnits + scenario.timingGates[gateIndex];
    if (gateDistance > nextProgressUnits) break;
    // The remainder locates the car within its current integer unit at tick start.
    // Round the event timestamp, never the integrated progress, to a microsecond.
    const offsetUs = Math.round(
      ((gateDistance - driver.totalProgressUnits) * driver.baselineLapTimeMs - driver.progressRemainder)
      * MICROSECONDS_PER_MILLISECOND / scenario.lapUnits,
    );
    const atUs = elapsedMs * MICROSECONDS_PER_MILLISECOND + offsetUs;
    crossings.push({ sequence, gateIndex, lap: lapIndex + 1, atUs, sectorTimeUs: atUs - previousAtUs });
    previousAtUs = atUs;
    sequence++;
  }
  return crossings;
}
