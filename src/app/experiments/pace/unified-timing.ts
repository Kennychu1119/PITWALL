import type { DynamicRaceHeat, dynamicClassification } from "../../../simulation/dynamics/dynamic-race-heat.ts";

const gateStepMm = 100_000;
const gateCapacity = 128;
const gateIndex = (station: number) => Math.floor(station / gateStepMm);
const ringIndex = (gate: number) => ((gate % gateCapacity) + gateCapacity) % gateCapacity;

export function createUnifiedTiming() {
  const timing = new Map<string, {
    station: number; laps: number; lineTick?: number; bestTicks?: number;
    line?: {id:string;tick:number;lap:number;seconds:number|null;age:number};
    gates: ({ gate: number; tick: number } | undefined)[];
  }>();
  let lastTick = -1;

  function observe(run: DynamicRaceHeat) {
    const { heat } = run.pace.core;
    if (heat.tick === lastTick) return;
    if (heat.tick !== lastTick + 1) timing.clear();
    for (const [slot, driver] of heat.drivers.entries()) {
      const id = heat.setup.vehicles[slot].id;
      const station = driver.pose.sMm;
      const past = timing.get(id);
      if (!past) {
        timing.set(id, { station, laps: driver.crossedLaps, gates: [] });
        continue;
      }
      if (driver.crossedLaps > past.laps && run.condition[slot] !== "retired") {
        if(run.pace.controlledIds.includes(id))past.line={id,tick:heat.tick,lap:driver.crossedLaps,
          seconds:past.lineTick===undefined?null:(heat.tick-past.lineTick)/10,age:run.tyres[slot].distanceMm/heat.road.lapMm};
        if (past.lineTick !== undefined) {
          past.bestTicks = Math.min(past.bestTicks ?? Infinity, heat.tick - past.lineTick);
        }
        past.lineTick = heat.tick;
      }
      for (let gate = Math.max(gateIndex(past.station) + 1, gateIndex(station) - gateCapacity + 1);
        gate <= gateIndex(station); gate++) {
        if (!run.pit[slot].active && run.condition[slot] !== "retired") {
          const fraction = (gate * gateStepMm - past.station) / (station - past.station);
          if (fraction >= 0 && fraction <= 1) past.gates[ringIndex(gate)] = { gate, tick: heat.tick - 1 + fraction };
        }
      }
      past.station = station;
      past.laps = driver.crossedLaps;
    }
    lastTick = heat.tick;
  }

  function compare(reference: RaceRow, car: RaceRow, lapMm: number): RaceGap {
    if (car.retired || reference.id === car.id) return null;
    if (reference.finishUs !== null && car.finishUs !== null) return reference.laps > car.laps
      ? { kind: "laps", amount: reference.laps - car.laps } : { kind: "finish", amount: (car.finishUs - reference.finishUs) / 1e6 };
    const distance = reference.sMm - car.sMm;
    if (distance >= lapMm) return { kind: "laps", amount: Math.floor(distance / lapMm) };
    if (distance < 0) return null;
    const gate = gateIndex(car.sMm);
    const a = timing.get(reference.id)?.gates[ringIndex(gate)];
    const b = timing.get(car.id)?.gates[ringIndex(gate)];
    if (a?.gate === gate && b?.gate === gate && b.tick > a.tick) return { kind: "split", amount: (b.tick - a.tick) / 10 };
    return { kind: "distance", amount: distance / 1000 };
  }

  return {
    observe,
    clear() { timing.clear(); lastTick = -1; },
    view(run: DynamicRaceHeat, rows: RaceRow[], finished: boolean) {
      const { heat } = run.pace.core;
      return {
        lap: Math.min(heat.setup.laps, 1 + (rows[0]?.laps ?? 0)),
        laps: heat.setup.laps,
        lines:run.pace.controlledIds.flatMap(id=>timing.get(id)?.line??[]),
        gaps: rows.map((car, index) => ({ id: car.id, leader: compare(rows[0], car, heat.road.lapMm),
          interval: compare(rows[Math.max(0, index - 1)], car, heat.road.lapMm) })),
        ...(finished && { result: {
          fastest: rows.flatMap(car => {
            const ticks = timing.get(car.id)?.bestTicks;
            return ticks === undefined ? [] : [{ id: car.id, seconds: ticks / 10 }];
          }),
          events: run.authority.history,
          passes: heat.events.filter(event => event.action === "pass"),
          grid: heat.setup.vehicles.toSorted((a, b) => b.initial.sMm - a.initial.sMm).map(vehicle => vehicle.id),
          team: run.pace.controlledIds.map(id => {
            const slot = heat.setup.vehicles.findIndex(vehicle => vehicle.id === id);
            return { id, start: run.config.starts[id].compound, stops: run.pit[slot].history,
              pace: run.pace.journal.filter(entry => entry.command.targetDriverId === id && entry.result.status === "executed"),
              energy: run.energyJournal.filter(entry => entry.command.driverId === id && entry.result.status === "executed"),
              chargeJ: run.energy[slot].balance.storedJ };
          }),
        } }),
      };
    },
  };
}

type RaceRow = ReturnType<typeof dynamicClassification>[number];
export type RaceGap = { kind: "finish" | "laps" | "split" | "distance"; amount: number } | null;
export type UnifiedRaceView = ReturnType<ReturnType<typeof createUnifiedTiming>["view"]>;
