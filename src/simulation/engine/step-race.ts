import type { RaceEvent, RaceEventPayload, SimulationState } from "../../domain/simulation.ts";
import { crossedGates, integrateProgress } from "./progress.ts";
import { getRaceOrder } from "./selectors.ts";

interface PendingEvent {
  atUs: number;
  gridPosition: number;
  payload: RaceEventPayload;
}

const EVENT_PRIORITY: Record<RaceEventPayload["type"], number> = {
  "race-started": 0, "chequered": 1, "timing-gate": 2,
  "lap-completed": 3, "driver-finished": 4, "race-completed": 5,
};

/** Pure transition: exactly one 100 ms tick, no wall clock, rendering or I/O. */
export function stepRace(state: SimulationState): SimulationState {
  if (state.status === "completed") return state;
  const { scenario } = state;
  const tick = state.tick + 1;
  const elapsedMs = tick * scenario.timestepMs;
  const pending: PendingEvent[] = [];
  const projections = state.drivers.map((driver) => {
    if (driver.status === "finished") return { driver, progress: driver, crossings: [] };
    const progress = integrateProgress(driver, scenario);
    return { driver, progress, crossings: crossedGates(driver, progress.totalProgressUnits, scenario, state.elapsedMs) };
  });

  // Find the first winning crossing across the WHOLE field before finishing any car.
  // A lapped car can take the flag earlier than another car classified ahead of it.
  let chequeredAtUs = state.chequeredAtUs;
  let winnerId = state.winnerId;
  if (chequeredAtUs === null) {
    const candidates = projections.flatMap(({ driver, crossings }) => crossings
      .filter((crossing) => crossing.gateIndex === scenario.timingGates.length - 1 && crossing.lap === scenario.raceLaps)
      .map((crossing) => ({ driver, atUs: crossing.atUs })));
    candidates.sort((a, b) => a.atUs - b.atUs || a.driver.gridPosition - b.driver.gridPosition);
    if (candidates.length) {
      chequeredAtUs = candidates[0].atUs;
      winnerId = candidates[0].driver.driverId;
      pending.push({ atUs: chequeredAtUs, gridPosition: candidates[0].driver.gridPosition, payload: { type: "chequered", driverId: winnerId } });
    }
  }

  const drivers = projections.map(({ driver, progress, crossings }) => {
    if (driver.status === "finished") return driver;
    const finish = crossings.find((crossing) => crossing.gateIndex === scenario.timingGates.length - 1
      && chequeredAtUs !== null && crossing.atUs >= chequeredAtUs);
    const accepted = finish ? crossings.filter((crossing) => crossing.sequence <= finish.sequence) : crossings;
    for (const crossing of accepted) {
      pending.push({ atUs: crossing.atUs, gridPosition: driver.gridPosition, payload: { type: "timing-gate", driverId: driver.driverId, crossing } });
      if (crossing.gateIndex === scenario.timingGates.length - 1) {
        pending.push({ atUs: crossing.atUs, gridPosition: driver.gridPosition, payload: { type: "lap-completed", driverId: driver.driverId, completedLaps: crossing.lap } });
      }
    }
    if (finish) pending.push({ atUs: finish.atUs, gridPosition: driver.gridPosition, payload: { type: "driver-finished", driverId: driver.driverId, completedLaps: finish.lap } });
    const totalProgressUnits = finish ? finish.lap * scenario.lapUnits : progress.totalProgressUnits;
    const lapProgressUnits = totalProgressUnits % scenario.lapUnits;
    return {
      ...driver,
      totalProgressUnits,
      completedLaps: Math.floor(totalProgressUnits / scenario.lapUnits),
      lapProgressUnits,
      progressRemainder: finish ? 0 : progress.progressRemainder,
      sectorIndex: scenario.timingGates.findIndex((gate) => gate > lapProgressUnits),
      timing: accepted.length ? [...driver.timing, ...accepted] : driver.timing,
      tyreAgeUnits: driver.tyreAgeUnits + totalProgressUnits - driver.totalProgressUnits,
      status: finish ? "finished" as const : "running" as const,
      finishAtUs: finish?.atUs ?? null,
    };
  });
  const completed = drivers.every((driver) => driver.status === "finished");
  const completedAtUs = completed ? Math.max(...drivers.map((driver) => driver.finishAtUs!)) : null;
  const next: SimulationState = {
    ...state, tick, elapsedMs, drivers, chequeredAtUs, winnerId, completedAtUs,
    status: completed ? "completed" : chequeredAtUs === null ? "running" : "chequered",
  };
  if (completed) pending.push({ atUs: completedAtUs!, gridPosition: 0, payload: { type: "race-completed", classification: getRaceOrder(next).map((driver) => driver.driverId) } });
  pending.sort((a, b) => a.atUs - b.atUs || EVENT_PRIORITY[a.payload.type] - EVENT_PRIORITY[b.payload.type] || a.gridPosition - b.gridPosition);
  const events: RaceEvent[] = pending.map((event, index) => ({ ...event.payload, atUs: event.atUs, tick, sequence: state.events.length + index }));
  return { ...next, events: events.length ? [...state.events, ...events] : state.events };
}
