import type { CautionEvent, RaceControlModel, RaceControlState } from "../../domain/race-control.ts";
import type { StrategyDriverState, StrategyState } from "../../domain/strategy.ts";
import { getRaceOrder } from "./selectors.ts";

export const initialRaceControl = (): RaceControlState => ({ phase: "GREEN", activeEventId: null, sinceTick: 0,
  restartLeaderId: null, restartAtUnits: null, history: [] });

/** Dedicated exogenous xorshift stream, sampled ONLY before the race. */
export function cautionManifest(seed: number, laps: number): readonly CautionEvent[] {
  let word = (seed ^ 0xa341316c) >>> 0;
  const draw = () => { word ^= word << 13; word ^= word >>> 17; word ^= word << 5; return (word >>> 0) / 4294967296; };
  if (draw() >= .35) return []; // Fictional 35% chance of one caution; never guaranteed.
  const type = (["LOCAL_YELLOW", "VSC", "SC"] as const)[Math.floor(draw() * 3)];
  return [{ id: "exogenous-1", type, triggerTick: 500 + Math.floor(draw() * (laps - 3) * 500),
    durationTicks: type === "SC" ? 1400 : 300,
    interval: type === "LOCAL_YELLOW" ? { from: 333333, to: 666667 } : null,
    description: "Fictional race-control intervention; no collision or retirement modeled." }];
}

export function validateRaceControl(model: RaceControlModel): void {
  const integer = (n: number, lo: number, hi: number) => Number.isSafeInteger(n) && n >= lo && n <= hi;
  if (model.manifestVersion !== 1 || !["CONTROLLED", "DYNAMIC"].includes(model.mode)
    || !integer(model.eventSeed, 0, 0xffffffff) || !Array.isArray(model.manifest) || model.manifest.length > 32
    || !integer(model.yellowPacePpm, 1000000, 3000000) || !integer(model.vscPacePpm, 1000000, 3000000)
    || !integer(model.scLapTimeMs, 70000, 300000) || !integer(model.catchupLapTimeMs, 70000, model.scLapTimeMs)
    || !integer(model.deploymentTicks, 1, 1000) || !integer(model.restartTicks, 1, 1000)
    || !integer(model.queueUnits, 650, 20000)) throw new Error("Invalid race-control model");
  const ids = new Set<string>();
  for (const event of model.manifest) {
    if (!event.id || ids.has(event.id) || !["LOCAL_YELLOW", "VSC", "SC"].includes(event.type)
      || !integer(event.triggerTick, 1, 50000) || !integer(event.durationTicks, model.deploymentTicks + 1, 20000)
      || typeof event.description !== "string" || event.description.length > 500
      || (event.type === "LOCAL_YELLOW" ? !event.interval || !integer(event.interval.from, 0, 999999)
        || !integer(event.interval.to, event.interval.from + 1, 1000000) : event.interval !== null)) throw new Error("Invalid caution event");
    ids.add(event.id);
  }
}

/** Transitions occur before movement of tick n, using completed tick n-1. */
export function advanceRaceControl(state: StrategyState): StrategyState {
  const model = state.scenario.raceControlModel;
  if (!model) return state;
  const previous = state.raceControl!;
  const tick = state.tick + 1;
  const priority = { SC: 3, VSC: 2, LOCAL_YELLOW: 1 };
  const event = [...model.manifest, ...(state.dynamic?.cautions ?? [])].filter((e) => e.triggerTick <= tick && tick < e.triggerTick + e.durationTicks)
    .sort((a, b) => priority[b.type] - priority[a.type] || a.triggerTick - b.triggerTick || a.id.localeCompare(b.id))[0];
  let phase = previous.phase;
  let leaderId = previous.restartLeaderId, target = previous.restartAtUnits;
  let id = previous.activeEventId;
  if (event) {
    id = event.id;
    phase = event.type === "SC" ? tick - event.triggerTick < model.deploymentTicks ? "SC_DEPLOYING" : "SC_ACTIVE"
      : event.type === "VSC" ? "VSC_ACTIVE" : "LOCAL_YELLOW";
    leaderId = null; target = null;
  } else if (["SC_ACTIVE", "SC_DEPLOYING"].includes(previous.phase)) {
    phase = "SC_ENDING";
    const leader = getRaceOrder(state).find((d) => d.status === "running");
    if (!leader) return { ...state, raceControl: { ...previous, phase: "GREEN", activeEventId: null } };
    leaderId = leader.driverId; target = (leader.completedLaps + 1) * state.scenario.lapUnits;
  } else if (previous.phase === "SC_ENDING") {
    const leader = state.drivers.find((d) => d.driverId === leaderId)!;
    if (leader.totalProgressUnits >= target! || leader.status !== "running") phase = "RESTART";
  } else if (previous.phase === "RESTART") {
    if (tick - previous.sinceTick >= model.restartTicks) { phase = "GREEN"; id = null; }
  } else { phase = "GREEN"; id = null; }
  const changed = phase !== previous.phase || id !== previous.activeEventId;
  return { ...state, raceControl: { phase, activeEventId: id, sinceTick: changed ? tick : previous.sinceTick,
    restartLeaderId: leaderId, restartAtUnits: target,
    history: changed ? [...previous.history, { tick, phase, eventId: id }] : previous.history } };
}

export function yellowInterval(state: StrategyState) {
  return state.raceControl?.phase === "LOCAL_YELLOW"
    ? [...(state.scenario.raceControlModel?.manifest ?? []), ...(state.dynamic?.cautions ?? [])].find((e) => e.id === state.raceControl!.activeEventId)?.interval ?? null : null;
}
export function cautionRestricted(state: StrategyState, driver: StrategyDriverState): boolean {
  const phase = state.raceControl?.phase;
  if (!phase || phase === "GREEN") return false;
  if (phase !== "LOCAL_YELLOW") return true;
  const zone = yellowInterval(state)!;
  // Conservative 100 ms boundary guard: no pass begun just before zone entry.
  return driver.lapProgressUnits >= zone.from - 2000 && driver.lapProgressUnits < zone.to;
}

export function cautionLapTime(state: StrategyState, driver: StrategyDriverState, greenMs: number): number {
  const model = state.scenario.raceControlModel;
  const control = state.raceControl;
  if (!model || !control || control.phase === "GREEN") return greenMs;
  if (control.phase === "LOCAL_YELLOW") {
    const zone = yellowInterval(state)!;
    return driver.lapProgressUnits >= zone.from && driver.lapProgressUnits < zone.to ? Math.ceil(greenMs * model.yellowPacePpm / 1000000) : greenMs;
  }
  if (control.phase === "VSC_ACTIVE") return Math.ceil(greenMs * model.vscPacePpm / 1000000);
  const main = state.drivers.filter((d) => d.status === "running" && ["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(d.pit.phase));
  const leader = [...main].sort((a,b) => b.progressSubunits - a.progressSubunits)[0];
  const lap = state.scenario.lapUnits * 1000000;
  const gap = Math.min(lap, ...main.filter((d) => d.driverId !== driver.driverId).map((d) => ((d.progressSubunits - driver.progressSubunits) % lap + lap) % lap));
  const sc = driver.driverId === leader?.driverId || gap <= model.queueUnits * 1000000
    ? model.scLapTimeMs : model.catchupLapTimeMs;
  if (control.phase === "RESTART") {
    const remaining = Math.max(0, model.restartTicks - (state.tick + 1 - control.sinceTick));
    return Math.max(greenMs, greenMs + Math.ceil((sc - greenMs) * remaining / model.restartTicks));
  }
  return Math.max(greenMs, sc);
}
