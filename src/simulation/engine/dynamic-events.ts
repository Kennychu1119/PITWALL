import type { StrategyState, StrategyDriverState } from "../../domain/strategy.ts";
import type { DynamicEvent } from "../../domain/dynamic-events.ts";
import { dynamicDraw } from "./dynamic-inputs.ts";

/** Effective tick ordering: expiry, variation, ordered inputs, existing caution,
 * existing AI/commands, physical projection. No rank/distance mutation here. */
export function advanceDynamicEvents(state: StrategyState): StrategyState {
  const model = state.scenario.dynamicModel;
  if (!model) return state;
  const tick = state.tick + 1;
  const dynamic = state.dynamic!;
  const events: DynamicEvent[] = [...dynamic.events];
  const cautions = [...dynamic.cautions];
  const commandResults = [...state.commandResults];
  const strategyEvents = [...state.strategyEvents];
  let drivers = state.drivers.map(driver => {
    const condition = driver.condition!;
    const active = condition.active.filter(effect => {
      if (effect.endTick === null || effect.endTick > tick) return true;
      events.push({ id: `${effect.id}/resolved`, inputId: effect.id, tick, driverId: driver.driverId, kind: effect.kind,
        transition: "RESOLVED", lapPenaltyMs: effect.lapPenaltyMs, endTick: effect.endTick, locationUnits: driver.lapProgressUnits, cautionId: null });
      return false;
    });
    const index = Math.floor((tick - 1) / model.variationTicks);
    const target = (n: number) => Math.round((dynamicDraw(model.seed, "DRIVER_VARIATION", driver.driverId, n, 0) * 2 - 1)
      * model.variationMs * model.consistencyPpm[driver.driverId] / 1e6);
    // Linear transition between 10-second bounded targets, never per-tick rerolls.
    const alpha = ((tick - 1) % model.variationTicks) / model.variationTicks;
    const variationMs = model.mode === "CONTROLLED" || driver.status !== "running" ? 0
      : Math.round((index === 0 ? 0 : target(index - 1)) * (1 - alpha) + target(index) * alpha);
    return { ...driver, condition: { ...condition, active, variationMs, variationIndex: index } };
  });
  for (const caution of cautions) if (tick === caution.triggerTick + caution.durationTicks) {
    const inputId = caution.id.replace("hazard/", "");
    const source = events.find(event => event.inputId === inputId && event.transition === "ACTIVE")!;
    events.push({ ...source, id: `${inputId}/cleared`, tick, transition: "HAZARD_CLEARED" });
  }
  let nextInput = dynamic.nextInput;
  while (nextInput < model.manifest.length && model.manifest[nextInput].tick <= tick) {
    const input = model.manifest[nextInput++];
    const index = drivers.findIndex(driver => driver.driverId === input.driverId);
    let driver: StrategyDriverState = drivers[index];
    const eligible = driver.status === "running" && (!input.kind.endsWith("ERROR") || ["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(driver.pit.phase));
    const endTick = input.durationTicks === null ? null : tick + input.durationTicks;
    let cautionId: string | null = null;
    if (eligible) {
      if (input.kind === "RETIREMENT") {
        const hazard = ["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(driver.pit.phase)
          ? model.hazards.find(zone => driver.lapProgressUnits >= zone.fromUnits && driver.lapProgressUnits < zone.toUnits) : null;
        if (hazard) {
          cautionId = `hazard/${input.id}`;
          cautions.push({ id: cautionId, type: hazard.response, triggerTick: tick, durationTicks: hazard.clearanceTicks,
            interval: hazard.response === "LOCAL_YELLOW" ? { from: hazard.fromUnits, to: hazard.toUnits } : null,
            description: "Fictional disabled-vehicle hazard; no collision modeled." });
        }
        driver = { ...driver, status: "retired", followingDriverId: null, condition: { ...driver.condition!, retiredTick: tick, variationMs: 0 } };
        for (const command of state.commands) {
          if (command.targetDriverId !== driver.driverId || command.effectiveTick < tick
            || commandResults.some(r => r.commandId === command.id && r.status !== "accepted")) continue;
          commandResults.push({ commandId: command.id, status: "rejected", reason: "driver-not-running", atTick: tick });
          strategyEvents.push({ type: "command-rejected", commandId: command.id, driverId: driver.driverId,
            reason: "driver-not-running", tick, atUs: state.elapsedMs * 1000 });
        }
      } else driver = { ...driver, condition: { ...driver.condition!, active: [...driver.condition!.active, { ...input, endTick }] } };
      drivers = drivers.map((candidate, i) => i === index ? driver as typeof candidate : candidate);
    }
    events.push({ id: `${input.id}/${eligible ? "active" : "ineligible"}`, inputId: input.id, driverId: input.driverId, kind: input.kind, tick,
      transition: eligible ? "ACTIVE" : "INELIGIBLE", endTick, lapPenaltyMs: input.lapPenaltyMs, locationUnits: driver.lapProgressUnits, cautionId });
  }
  return { ...state, drivers, commandResults, strategyEvents, dynamic: { nextInput, events, cautions } };
}
