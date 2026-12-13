import { createStrategyRace } from "../src/simulation/engine/create-strategy-race.ts";
import { stepStrategyRace } from "../src/simulation/engine/step-strategy-race.ts";
import { submitRaceCommand } from "../src/simulation/engine/strategy-commands.ts";
import { getClassification } from "../src/simulation/engine/selectors.ts";
import { fictionalStrategyV2 } from "../src/simulation/scenarios/fictional-strategy-v2.ts";

const selectedId = "driver-001";
const seconds = (us) => (us / 1_000_000).toFixed(3);

function run(playerPitAfterLaps) {
  let state = createStrategyRace(fictionalStrategyV2);
  let sent = false;
  while (state.status !== "completed" && state.tick < 15_000) {
    const player = state.drivers.find((driver) => driver.driverId === selectedId);
    if (!sent && player.completedLaps >= playerPitAfterLaps) {
      state = submitRaceCommand(state, {
        id: `player-stop-after-${playerPitAfterLaps}`, type: "REQUEST_PIT", targetDriverId: selectedId,
        source: "player", issuedTick: state.tick, effectiveTick: state.tick + 1, compound: "hard",
      });
      sent = true;
    }
    state = stepStrategyRace(state);
  }
  if (state.status !== "completed") throw new Error("Fictional strategy race exceeded tick bound");
  return state;
}

function printRace(state) {
  console.log(`Fictional scenario ${state.scenario.id}@${state.scenario.version}; seed ${state.scenario.seed}; ${state.scenario.raceLaps} laps.`);
  console.log("SIMPLIFIED SIMULATION OUTPUT — authored fictional parameters, no measured F1 performance or accuracy claim.");
  const stops = state.strategyEvents.filter((event) => event.type === "tyre-fitted");
  console.table(getClassification(state).map((result) => ({
    position: result.position, driverId: result.driverId, laps: result.completedLaps,
    lapsDown: result.lapsDown, finishSeconds: seconds(result.finishAtUs),
    pitStops: stops.filter((stop) => stop.driverId === result.driverId).map((stop) => `L${stop.lap} ${stop.from}->${stop.to}`).join(", ") || "none",
  })));
  const player = state.drivers.find((driver) => driver.driverId === selectedId);
  console.log(`Selected ${selectedId} lap times:`, player.lapTimesUs.map((lap, index) => `L${index + 1} ${seconds(lap)}s`).join(" | "));
  console.log(`Autonomous rival pit commands: ${state.commands.filter((command) => command.source === "opponent" && command.type === "REQUEST_PIT").length}; fitted rival stops: ${stops.filter((stop) => stop.driverId !== selectedId).length}.`);
}

const early = run(1);
const late = run(4);
printRace(early);
const a = early.drivers.find((driver) => driver.driverId === selectedId);
const b = late.drivers.find((driver) => driver.driverId === selectedId);
console.log("Controlled comparison: identical scenario and seed; only player pit request timing changes.");
console.log(`Late-stop ${selectedId} lap times:`, b.lapTimesUs.map((lap, index) => `L${index + 1} ${seconds(lap)}s`).join(" | "));
console.table([
  { strategy: "A early after L1", playerFinishSeconds: seconds(a.finishAtUs), playerLaps: a.completedLaps, pitLap: early.strategyEvents.find((event) => event.type === "tyre-fitted" && event.driverId === selectedId)?.lap ?? "none" },
  { strategy: "B late after L4", playerFinishSeconds: seconds(b.finishAtUs), playerLaps: b.completedLaps, pitLap: late.strategyEvents.find((event) => event.type === "tyre-fitted" && event.driverId === selectedId)?.lap ?? "none" },
]);
console.log(`B minus A player finish time: ${seconds(b.finishAtUs - a.finishAtUs)}s.`);
