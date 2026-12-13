import { createRace } from "../src/simulation/engine/create-race.ts";
import { stepRace } from "../src/simulation/engine/step-race.ts";
import { getClassification } from "../src/simulation/engine/selectors.ts";
import { validateScenarioRoster } from "../src/simulation/engine/validate-scenario.ts";
import { fictionalSprintV1 } from "../src/simulation/scenarios/fictional-sprint-v1.ts";
import { fictionalRoster } from "../src/data/rosters/fictional-v1.ts";

const lapArgument = process.argv[2];
const scenario = { ...fictionalSprintV1, raceLaps: lapArgument === undefined ? fictionalSprintV1.raceLaps : Number(lapArgument) };
validateScenarioRoster(scenario, fictionalRoster);
let state = createRace(scenario);
// Constant pace guarantees completion by the winner's distance plus one slowest lap.
const maxTicks = Math.ceil((Math.min(...scenario.entries.map((entry) => entry.baselineLapTimeMs)) * scenario.raceLaps
  + Math.max(...scenario.entries.map((entry) => entry.baselineLapTimeMs))) / scenario.timestepMs) + 1;
while (state.status !== "completed" && state.tick < maxTicks) state = stepRace(state);
if (state.status !== "completed") throw new Error("Race exceeded its completion bound");

console.log(`Fictional scenario: ${scenario.id}@${scenario.version}; model: ${scenario.modelVersion}; laps: ${scenario.raceLaps}`);
console.log("SIMPLIFIED SIMULATION OUTPUT — no measured racing data or real-world accuracy claim.");
console.table(getClassification(state).map((result) => ({
  position: result.position,
  driverId: result.driverId,
  driver: fictionalRoster.drivers.find((driver) => driver.driverId === result.driverId)?.name,
  laps: result.completedLaps,
  lapsDown: result.lapsDown,
  finishSeconds: (result.finishAtUs / 1_000_000).toFixed(3),
})));
console.log(`Race complete after ${state.tick} fixed ticks (${state.elapsedMs / 1000}s clock); last finish ${state.completedAtUs / 1_000_000}s; ${state.events.length} events.`);
