import type { StrategyState, StrategyEvent } from "../../domain/strategy.ts";

/** Allocate once at the input boundary. Arrival microseconds, then stable ID;
 * retiring cars are removed before allocation. Reservation includes approach.
 * Exit cars have already cleared the logical service resource. */
export function allocatePitBoxes(state: StrategyState): StrategyState {
  if (!state.scenario.sharedPitModel) return state;
  const events: StrategyEvent[] = [];
  const atUs = state.elapsedMs * 1000;
  const pitBoxes = Object.fromEntries([...new Set(state.drivers.map(d => d.teamId))].sort().map(teamId => {
    const team = state.drivers.filter(d => d.teamId === teamId && d.status === "running");
    const previous = state.pitBoxes?.[teamId]?.occupantId ?? null;
    let occupantId = team.find(d => d.driverId === previous && ["PIT_APPROACH", "PIT_SERVICE", "PIT_CLEARANCE"].includes(d.pit.phase))?.driverId ?? null;
    const queue = team.filter(d => d.pit.phase === "PIT_WAIT")
      .sort((a,b) => (a.pit.arrivalAtUs ?? atUs) - (b.pit.arrivalAtUs ?? atUs) || a.driverId.localeCompare(b.driverId)).map(d => d.driverId);
    if (previous && !occupantId) events.push({ type: "pit-box", action: "released", driverId: previous, teamId, tick: state.tick + 1, atUs, waitingUs: 0 });
    if (!occupantId && queue.length) {
      occupantId = queue.shift()!;
      const driver = team.find(d => d.driverId === occupantId)!;
      events.push({ type: "pit-box", action: "occupied", driverId: occupantId, teamId, tick: state.tick + 1, atUs, waitingUs: driver.pit.waitingUs ?? 0 });
    }
    return [teamId, { occupantId, queue }];
  }));
  return { ...state, pitBoxes, strategyEvents: [...state.strategyEvents, ...events] };
}

/** End-of-tick resource view includes new arrivals and releases. */
export function reconcilePitBoxes(state: StrategyState): StrategyState {
  if (!state.scenario.sharedPitModel) return state;
  const pitBoxes = Object.fromEntries(Object.keys(state.pitBoxes ?? {}).map(teamId => {
    const team = state.drivers.filter(d => d.teamId === teamId && d.status === "running");
    return [teamId, {
      occupantId: team.find(d => ["PIT_APPROACH", "PIT_SERVICE", "PIT_CLEARANCE"].includes(d.pit.phase))?.driverId ?? null,
      queue: team.filter(d => d.pit.phase === "PIT_WAIT").sort((a,b) => a.pit.arrivalAtUs! - b.pit.arrivalAtUs! || a.driverId.localeCompare(b.driverId)).map(d=>d.driverId),
    }];
  }));
  return { ...state, pitBoxes };
}
