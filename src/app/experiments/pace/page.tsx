import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { notFound } from "next/navigation";
import { paceTeams } from "@/simulation/dynamics/pace-heat";
import { TYRE_COMPOUNDS, tyreNomination } from "@/simulation/dynamics/tyre-model";
import type { HeatSetup } from "@/simulation/dynamics/physical-heat";
import { readPhysicalTrack } from "@/simulation/dynamics/physical-track";
import { pitMap } from "@/simulation/dynamics/physical-pit-route";
import { PaceLab } from "./pace-lab";
import { EVENT_FIXTURES, type EventFixture } from "@/simulation/dynamics/dynamic-race-control";

export const dynamic = "force-dynamic";
const fixtures = {
  monza: { name: "Monza · 8 laps", circuit: "monza", key: "0" },
  endurance: { name: "Monza · 12 laps", circuit: "monza", key: "endurance" },
  suzuka: { name: "Suzuka · 8 laps", circuit: "suzuka", key: "4" },
  silverstone: { name: "Silverstone · 8 laps", circuit: "silverstone", key: "6" },
} as const;

export default async function PaceExperiment({ searchParams }: {
  searchParams: Promise<{ heat?: string; team?: string; model?: string; first?: string; second?: string; event?: string; seed?: string }>;
}) {
  if (process.env.PITWALL_PACE_LAB !== "1") notFound();
  const { heat = "monza", team, model = "pace", first, second, event = "seeded", seed } = await searchParams;
  const recoveryAvailable = process.env.PITWALL_HYBRID_RECOVERY_LAB === "1";
  const hybridRecovery = model === "hybrid-recovery" && recoveryAvailable;
  const pitAvailable = process.env.PITWALL_PHYSICAL_PIT_LAB === "1";
  const eventsAvailable = process.env.PITWALL_DYNAMIC_RACE_LAB === "1";
  const dynamicRace = model === "dynamic-events" && eventsAvailable;
  const physicalPit = (model === "physical-pit" && pitAvailable) || dynamicRace;
  if (model !== "pace" && model !== "tyre" && model !== "hybrid" && !hybridRecovery && !physicalPit) notFound();
  const hybrid = model === "hybrid" || hybridRecovery || physicalPit;
  if (!Object.hasOwn(fixtures, heat)) notFound();
  const fixture = fixtures[heat as keyof typeof fixtures];
  if (physicalPit && fixture.circuit !== "monza") notFound();
  const qa = join(process.cwd(), "qa");
  const { setup } = JSON.parse(await readFile(join(qa, "phase-5d2i", `race-${fixture.key}.json`), "utf8")) as { setup: HeatSetup };
  const eventFixture = EVENT_FIXTURES.find(option => option === event);
  const eventSeed = seed === undefined || seed === "" ? setup.seed : Number(seed);
  if (dynamicRace && (!eventFixture || !Number.isSafeInteger(eventSeed) || eventSeed < 0 || eventSeed > 0xffffffff)) notFound();
  const events = dynamicRace ? { fixture: eventFixture as EventFixture, seed: eventSeed } : undefined;
  const teams = paceTeams(setup);
  const selected = team ? teams.find(candidate => candidate.teamId === team) : teams[0];
  if (!selected) notFound();
  const geometry = await readFile(join(qa, "phase-5d2b1", "geometry", fixture.circuit + ".json"), "utf8");
  const nomination = tyreNomination(fixture.circuit);
  const choices = [first, second].map(option => TYRE_COMPOUNDS.find(compound => compound === option) ?? "medium");
  const tyres = model !== "pace" ? { starts: Object.fromEntries(selected.drivers.map((driver, index) =>
    [driver.driverId, { compound: choices[index] }])) } : undefined;
  const track = hybrid ? await readPhysicalTrack(geometry) : undefined;
  const map = track?.geometry.samples.filter((_, i) => i % 4 === 0)
    .map(([x, y]) => [x / 1000, y / 1000] as const);
  const slot = heat + ":" + selected.teamId + (tyres ? ":" + choices.join(":") : "") +
    (events ? ":" + events.fixture + ":" + events.seed : "");
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 text-slate-100">
      <h1 className="text-2xl font-semibold">{dynamicRace ? "Experimental Race Control · Dynamic Events"
        : physicalPit ? "Experimental Race Control · Physical Pit Lane"
        : hybrid ? "Experimental Race Control · Hybrid Energy" : "Racing Dynamics · Pace Control"}</h1>
      {physicalPit && <p className="text-sm text-slate-300">Monza synthetic pit lane · 80 km/h · Two drivers share one pit box</p>}
      <form action="/experiments/pace" className="flex flex-wrap items-end gap-3 rounded border border-slate-700 bg-slate-950 p-4">
        <label className="grid gap-1 text-sm">Race
          <select name="heat" className="rounded border border-slate-600 bg-slate-900 p-2 text-white" defaultValue={heat}>
            {Object.entries(fixtures).filter(([, option]) => !physicalPit || option.circuit === "monza")
              .map(([id, option]) => <option key={id} value={id}>{option.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Team
          <select name="team" className="rounded border border-slate-600 bg-slate-900 p-2 text-white" defaultValue={selected.teamId}>
            {teams.map(option => <option key={option.teamId} value={option.teamId}>{option.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Model
          <select name="model" className="rounded border border-slate-600 bg-slate-900 p-2 text-white" defaultValue={model}>
            <option value="pace">Pace control</option>
            <option value="tyre">Tyre dynamics</option>
            <option value="hybrid">Hybrid energy · experimental</option>
            {recoveryAvailable && <option value="hybrid-recovery">Hybrid energy · bounded recovery</option>}
            {pitAvailable && <option value="physical-pit" disabled={fixture.circuit !== "monza"}>Physical pit lane · Monza experiment</option>}
            {eventsAvailable && <option value="dynamic-events" disabled={fixture.circuit !== "monza"}>Dynamic events · Monza experiment</option>}
          </select>
        </label>
        {(["first", "second"] as const).map((name, index) => <label key={name} className="grid gap-1 text-sm">
          {tyres ? selected.drivers[index].abbreviation + " starting tyre" : "Starting tyre " + (index + 1)}
          <select name={name} className="rounded border border-slate-600 bg-slate-900 p-2 capitalize text-white" defaultValue={choices[index]}>
            {TYRE_COMPOUNDS.map(compound => <option key={compound} value={compound}>{compound}</option>)}
          </select>
        </label>)}
        {events && <>
          <label className="grid gap-1 text-sm">Race events
            <select name="event" className="rounded border border-slate-600 bg-slate-900 p-2 text-white" defaultValue={events.fixture}>
              {EVENT_FIXTURES.map(option => <option key={option} value={option}>
                {option === "seeded" ? "Seeded incidents" : option === "green" ? "Green flag only" : "Fixture · " + option.replaceAll("-", " ")}
              </option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Incident seed
            <input type="number" name="seed" min={0} max={4294967295} step={1} defaultValue={events.seed}
              className="w-32 rounded border border-slate-600 bg-slate-900 p-2 text-white" />
          </label>
        </>}
        <button className="rounded border border-lime-300 px-3 py-2 text-lime-200" type="submit">Start heat</button>
      </form>
      {tyres && <p className="text-sm text-slate-300">2026 slick allocation · Hard {nomination.hard} · Medium {nomination.medium} · Soft {nomination.soft}</p>}
      <PaceLab key={model + ":" + slot} boot={{ geometry, setup, teamId: selected.teamId, slot, tyres, hybrid, hybridRecovery, physicalPit, events }}
        team={selected} map={map} pitRoute={physicalPit && track ? pitMap(track) : undefined} />
    </main>
  );
}
