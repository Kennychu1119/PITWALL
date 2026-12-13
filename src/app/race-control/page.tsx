import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { monitorGeometry } from "./monitor-geometry";
import { notFound } from "next/navigation";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import { EVENT_FIXTURES } from "@/simulation/dynamics/dynamic-race-control";
import { DYNAMIC_HEAT_VERSION, THIRD_COMPETITIVE_VERSION, SECOND_COMPETITIVE_VERSION, FIRST_COMPETITIVE_VERSION, RELEASE_CANDIDATE_VERSION, PREDICTIVE_VERSION, STRATEGY_HEAT_VERSION, STRATEGY_PURSUIT_VERSION, STRATEGY_TOW_VERSION, STRATEGY_RACING_VERSION, STRATEGY_PASSING_VERSION, SUZUKA_OVERTAKE_VERSION, SUZUKA_PASSING_VERSION, type DynamicVersion } from "@/simulation/dynamics/dynamic-race-heat";
import { HYBRID_PROFILE } from "@/simulation/dynamics/hybrid-energy";
import { RC5_VERSION, RC6A_VERSION, RC6B_VERSION, RC6C_VERSION } from "@/simulation/dynamics/dynamic-race-heat";
import { FINAL_ENGINE_MODEL, FINAL_ENGINE_VERSION } from "@/simulation/dynamics/final-engine";
import { paceTeams } from "@/simulation/dynamics/pace-heat";
import type { HeatSetup } from "@/simulation/dynamics/physical-heat";
import { pitFacilityGeometry } from "./pit-facility-geometry";
import { readPhysicalTrack } from "@/simulation/dynamics/physical-track";
import { TYRE_COMPOUNDS } from "@/simulation/dynamics/tyre-model";
import { PaceLab } from "../experiments/pace/pace-lab";
import {
  acceptsUnifiedCircuit,
  CIRCUIT_CAPABILITIES,
  unifiedDistances,
  parseIncidentSeed,
} from "./experimental/capabilities";
import { Garage } from "./experimental/garage";

export const dynamic = "force-dynamic";
const route = "/race-control";
const raceModels = new Map<string, DynamicVersion>([
  [FINAL_ENGINE_MODEL, FINAL_ENGINE_VERSION],
  ["qualified", DYNAMIC_HEAT_VERSION],
  ["strategy", STRATEGY_RACING_VERSION],
  ["strategy-1.4", STRATEGY_PASSING_VERSION],
  ["competitive-rc3", THIRD_COMPETITIVE_VERSION],
  ["competitive-rc2", SECOND_COMPETITIVE_VERSION],
  ["competitive-rc1", FIRST_COMPETITIVE_VERSION],
  ["release-1.0", RELEASE_CANDIDATE_VERSION],
  ["competitive-rc5", RC5_VERSION],
  ["competitive-rc6a", RC6A_VERSION],
  ["competitive-rc6b", RC6B_VERSION],
  ["competitive-rc6c", RC6C_VERSION],
  ["predictive", PREDICTIVE_VERSION],
  ["strategy-1.2", STRATEGY_TOW_VERSION],
  ["strategy-1.1", STRATEGY_PURSUIT_VERSION],
  ["strategy-1.0", STRATEGY_HEAT_VERSION],
  ["overtake", SUZUKA_PASSING_VERSION],
  ["overtake-0.1", SUZUKA_OVERTAKE_VERSION],
]);
const eventName = (event: string) =>
  event === "seeded"
    ? "Seeded incidents"
    : event === "green"
      ? "Green flag only"
      : `Test fixture · ${event.replaceAll("-", " ")}`;

export default async function UnifiedRaceControl({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const model = query.model ?? FINAL_ENGINE_MODEL;
  if (typeof model !== "string") notFound();
  const version = raceModels.get(model);
  if (!version) notFound();
  const experimentalOvertake = version === SUZUKA_OVERTAKE_VERSION || version === SUZUKA_PASSING_VERSION;
  // Previously shared start URLs without a circuit still open Monza.
  const setupCircuit = query.start === undefined ? "silverstone" : "monza";
  const {
    start,
    circuit = experimentalOvertake ? "suzuka" : setupCircuit,
    laps = "8",
    team = "f1-team-ferrari",
    first = "medium",
    second = "medium",
    event = experimentalOvertake ? "green" : "seeded",
    seed = "2026",
  } = query;
  if (
    typeof circuit !== "string" ||
    !acceptsUnifiedCircuit(circuit) ||
    (experimentalOvertake && (circuit !== "suzuka" || event !== "green")) ||
    (start !== undefined && start !== "1")
  )
    notFound();
  const distance = unifiedDistances(circuit).find(
    (choice) => String(choice.laps) === laps,
  );
  const eventFixture = EVENT_FIXTURES.find((fixture) => fixture === event);
  const firstTyre = TYRE_COMPOUNDS.find((compound) => compound === first);
  const secondTyre = TYRE_COMPOUNDS.find((compound) => compound === second);
  const incidentSeed =
    typeof seed === "string" ? parseIncidentSeed(seed) : null;
  if (
    !distance ||
    !eventFixture ||
    !firstTyre ||
    !secondTyre ||
    incidentSeed === null
  )
    notFound();
  const qa = join(process.cwd(), "qa");
  const { setup: pinned } = JSON.parse(
    await readFile(
      join(qa, "phase-5d2i", `race-${distance.fixture}.json`),
      "utf8",
    ),
  ) as { setup: HeatSetup };
  const setup = {
    ...pinned,
    laps: distance.laps,
    ...("endurance" in distance && { endurance: distance.endurance }),
  };
  const teams = paceTeams(setup);
  const selected = teams.find((option) => option.teamId === team);
  if (!selected) notFound();

  const values = new URLSearchParams({
    circuit,
    laps: String(distance.laps),
    team: selected.teamId,
    first: firstTyre,
    second: secondTyre,
    event: eventFixture,
    seed: String(incidentSeed),
    model: FINAL_ENGINE_MODEL,
  });
  const geometry = start
    ? await readFile(
        join(qa, "phase-5d2b1", "geometry", `${circuit}.json`),
        "utf8",
      )
    : undefined;
  const track = geometry && (await readPhysicalTrack(geometry));
  const circuitName = CIRCUIT_CAPABILITIES.find(
    (item) => item.id === circuit,
  )!.name;
  const slot = `${version === DYNAMIC_HEAT_VERSION ? "" : version + ":"}${distance.slot}:${selected.teamId}:${firstTyre}:${secondTyre}:${eventFixture}:${incidentSeed}`;
  const guide = (
    <details className="rounded border border-[#38515b] bg-[#0d1920] px-4 py-3 text-sm text-slate-300">
      <summary className="cursor-pointer font-semibold text-lime-200">
        First race guide
      </summary>
      <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <p>
          <strong>Your first race.</strong> Try Monza, 8 laps, Ferrari, two
          medium sets and seeded incidents. Start at 1× and press Play.
        </p>
        <p>
          <strong>Team strategy.</strong> Each driver has a separate panel. PUSH
          asks for pace and spends tyre life. BALANCED is the reference. MANAGE
          preserves tyres. Check the effective command and its tick.
        </p>
        <p>
          <strong>Battery.</strong> AUTO manages deployment. SAVE holds charge.
          RECHARGE captures more braking energy. BOOST requests extra power for
          a short window when the car can use it.
        </p>
        <p>
          <strong>Tyres and stops.</strong> Soft offers grip, hard lasts longer.
          Watch condition and temperature. Choose a compound and request a stop.
          Cancel before entry is committed. Teammates share a box and the second
          car can queue.
        </p>
        <p>
          <strong>Neutralisations.</strong> VSC slows the field. The Safety Car
          gathers it. Check pit entry and exit status before calling a driver
          in.
        </p>
        <p>
          <strong>Playback and saves.</strong> Pause to change between 1×, 2×
          and 4×. Save locally, then Load to continue or Replay to watch. Pause
          a replay and choose Branch to try another call.
        </p>
      </div>
    </details>
  );
  const capabilities = (
    <details className="space-y-2 rounded border border-slate-700 bg-slate-950 p-4 text-sm text-slate-300">
      <summary className="min-h-8 cursor-pointer font-semibold text-slate-100">
        Circuit capabilities
      </summary>
      <p>
        Playable circuits use synthetic experimental pit lanes, team boxes and
        Safety Car routes. {experimentalOvertake
          ? "Overtake Mode uses provisional Suzuka landmarks in this green-flag prototype."
          : "Overtake Mode is unavailable in this model."}
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {CIRCUIT_CAPABILITIES.map((item) => (
          <div key={item.id} className="rounded border border-slate-800 p-3">
            <h2 className="mb-1 font-semibold text-slate-100">{item.name}</h2>
            <p>Main track · {item.road}</p>
            <p>
              Fleet · {item.fleet} / Tyres · {item.tyres}
            </p>
            <p>Hybrid · {item.energy}</p>
            <p>Pit and team service · {item.pit}</p>
            <p>Safety Car · {item.safetyCar}</p>
            <p>Flags · {item.flags}</p>
          </div>
        ))}
      </div>
    </details>
  );
  if (!geometry || !track) {
    return (
      <Garage
        route={route}
        candidate={version !== DYNAMIC_HEAT_VERSION ? { model, version } : undefined}
        teams={teams}
        events={EVENT_FIXTURES.map((value) => ({
          value,
          label: eventName(value),
        }))}
        initial={{
          circuit,
          laps: distance.laps,
          team: selected.teamId,
          first: firstTyre,
          second: secondTyre,
          event: eventFixture,
          seed: incidentSeed,
        }}
      >
        {guide}
        {capabilities}
      </Garage>
    );
  }

  return (
    <main translate="no">
      <PaceLab
        key={slot}
        team={selected}
        desk={{
          name: circuitName,
          setupUrl: route + "?" + values,
          geometry: monitorGeometry(track.geometry),
          facility: pitFacilityGeometry(track),
          laps: distance.laps,
        }}
        boot={{
          geometry,
          setup,
          slot,
          teamId: selected.teamId,
          hybrid: true,
          physicalPit: true,
          events: { fixture: eventFixture, seed: incidentSeed, version },
          unified: true,
          tyres: {
            starts: {
              [selected.drivers[0].driverId]: { compound: firstTyre },
              [selected.drivers[1].driverId]: { compound: secondTyre },
            },
          },
        }}
      >
        {guide}
        <details className="rounded border border-slate-700 bg-slate-950 p-3 text-sm text-slate-300">
          <summary className="cursor-pointer font-semibold text-slate-100">
            Race configuration
          </summary>
          <p className="mt-2 break-all">
            {version} · {track.geometry.version} · {track.sha256}
          </p>
          <p>
            {f12026Brazil.id} {f12026Brazil.version} · {HYBRID_PROFILE.id} ·{" "}
            {eventName(eventFixture)}
          </p>
        </details>
        {capabilities}
      </PaceLab>
    </main>
  );
}
