import type { ClassifiedDriver, RaceGap, SimDriverState, SimulationState } from "../../domain/simulation.ts";
import type { StrategyState } from "../../domain/strategy.ts";

type AnyRaceState = SimulationState | StrategyState;

/** Race distance dominates; grid order is only the deterministic exact-tie fallback. */
export function getRaceOrder(state: AnyRaceState): readonly SimDriverState[] {
  return [...state.drivers].sort((a, b) => {
    if (a.status === "retired" && b.status !== "retired") return 1;
    if (b.status === "retired" && a.status !== "retired") return -1;
    const distance = b.totalProgressUnits - a.totalProgressUnits;
    if (distance !== 0) return distance;
    // Cross multiplication compares fractional units without rounding them away.
    const remainder = state.scenario.modelVersion !== "constant-pace-v1"
      ? b.progressRemainder - a.progressRemainder
      : b.progressRemainder * a.baselineLapTimeMs - a.progressRemainder * b.baselineLapTimeMs;
    if (remainder !== 0) return remainder;
    // In an active v13 maneuver, exact overlap is still a tie. Keep the
    // established order until one car is strictly ahead in race progress.
    const reservation = "corridorBattles" in state && state.corridorBattles?.find(pair =>
      (pair.attackerId === a.driverId && pair.defenderId === b.driverId) ||
      (pair.attackerId === b.driverId && pair.defenderId === a.driverId));
    if (reservation) return (reservation.outcome === "PASS" ? reservation.attackerId : reservation.defenderId) === a.driverId ? -1 : 1;
    if (a.finishAtUs !== null && b.finishAtUs !== null && a.finishAtUs !== b.finishAtUs) return a.finishAtUs - b.finishAtUs;
    return a.gridPosition - b.gridPosition;
  });
}

export function getGapToLeader(state: AnyRaceState, driverId: string, order = getRaceOrder(state)): RaceGap {
  const leader = order[0];
  const driver = order.find((candidate) => candidate.driverId === driverId);
  if (!driver) throw new Error(`Unknown driver ID: ${driverId}`);
  if (driver.status === "retired") return { kind: "unavailable", reason: "retired" };
  if (driver === leader) return { kind: "leader" };
  return gapBehind(state, leader, driver);
}

/** Current ahead car is determined by authoritative race order at this tick. */
export function getGapToAhead(state: AnyRaceState, driverId: string, order = getRaceOrder(state)): { readonly aheadDriverId: string | null; readonly gap: RaceGap } {
  const index = order.findIndex((candidate) => candidate.driverId === driverId);
  if (index < 0) throw new Error(`Unknown driver ID: ${driverId}`);
  if (order[index].status === "retired") return { aheadDriverId: null, gap: { kind: "unavailable", reason: "retired" } };
  if (index === 0) return { aheadDriverId: null, gap: { kind: "leader" } };
  return { aheadDriverId: order[index - 1].driverId, gap: gapBehind(state, order[index - 1], order[index]) };
}

function gapBehind(state: AnyRaceState, leader: SimDriverState, driver: SimDriverState): RaceGap {
  let laps = Math.floor((leader.totalProgressUnits - driver.totalProgressUnits) / state.scenario.lapUnits);
  // At an exact integer-lap difference, the fractional remainder may make it < 1 lap.
  if ((leader.totalProgressUnits - driver.totalProgressUnits) % state.scenario.lapUnits === 0
    && (state.scenario.modelVersion !== "constant-pace-v1"
      ? leader.progressRemainder < driver.progressRemainder
      : leader.progressRemainder * driver.baselineLapTimeMs < driver.progressRemainder * leader.baselineLapTimeMs)) laps--;
  if (laps > 0) return { kind: "laps", laps };
  const sequence = Math.min(leader.timing.length, driver.timing.length);
  if (sequence === 0) return { kind: "unavailable", reason: "no-common-gate" };
  const leaderGate = leader.timing[sequence - 1];
  const driverGate = driver.timing[sequence - 1];
  const deltaUs = driverGate.atUs - leaderGate.atUs;
  if (deltaUs < 0) return { kind: "unavailable", reason: "order-changed-since-gate" };
  return {
    kind: "time", deltaUs, gateSequence: sequence,
    leaderCrossedAtUs: leaderGate.atUs, driverCrossedAtUs: driverGate.atUs,
    source: "timing-gate", approximate: true,
  };
}

/** Classification becomes official only when every car has taken the chequered flag. */
export function getClassification(state: AnyRaceState): readonly ClassifiedDriver[] {
  if (state.status !== "completed") return [];
  const order = getRaceOrder(state);
  const winner = order[0];
  return order.map((driver, index) => ({
    position: index + 1,
    driverId: driver.driverId,
    teamId: driver.teamId,
    completedLaps: driver.completedLaps,
    lapsDown: winner.completedLaps - driver.completedLaps,
    finishAtUs: driver.finishAtUs,
    gapToWinnerUs: driver.finishAtUs !== null && winner.finishAtUs !== null && driver.completedLaps === winner.completedLaps ? driver.finishAtUs - winner.finishAtUs : null,
  }));
}
