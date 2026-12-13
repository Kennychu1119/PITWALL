import type { StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import { createRace } from "../engine/create-race.ts";
import { stepStrategyRace } from "../engine/step-strategy-race.ts";
import { scheduleAtOwnLap, type ComparisonRun } from "./compare-strategies.ts";
import { validateStrategyPlan, type StrategyPlan } from "./strategy-plan.ts";

/** Additive envelope; existing single-driver schema 2 remains unchanged. */
export interface TeamStrategyPlan {
  readonly schemaVersion: 1;
  readonly drivers: readonly [StrategyPlan, StrategyPlan];
}
export interface TeamComparisonRun {
  readonly state: StrategyState;
  readonly schedules: readonly ComparisonRun[];
}
export function startTeamComparison(scenario: StrategyScenario, plan: TeamStrategyPlan): TeamComparisonRun {
  if (!scenario.sharedPitModel || plan.schemaVersion !== 1 || plan.drivers.length !== 2
    || new Set(plan.drivers.map(p=>p.driverId)).size !== 2) throw Error("Two distinct managed driver plans and shared pit model required");
  plan.drivers.forEach(p=>validateStrategyPlan(p, scenario));
  const state = createRace(scenario);
  return { state, schedules: plan.drivers.map(p=>({plan:structuredClone(p),state,scheduledIds:[],issues:[]})) };
}
/** Chunkable: every driver's existing own-lap scheduler runs before one shared
 * physics tick. Opponents and exogenous inputs remain in that same engine. */
export function advanceTeamComparison(run: TeamComparisonRun, ticks: number): TeamComparisonRun {
  if (!Number.isSafeInteger(ticks) || ticks < 1) throw Error("Invalid batch size");
  let state = run.state;
  let schedules = [...run.schedules];
  for (let i=0;i<ticks && state.status!=="completed";i++) {
    schedules = schedules.map(schedule=>{
      const next = scheduleAtOwnLap({...schedule,state}, `${schedule.plan.driverId}:`);
      state = next.state;
      return next;
    });
    state = stepStrategyRace(state);
  }
  return {state,schedules};
}
