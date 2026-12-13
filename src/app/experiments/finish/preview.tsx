"use client";

import { useState } from "react";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import { RaceFinish } from "../../race-control/race-finish";
import type { FinishOutcome } from "../../race-control/finish-particles";

const ferrari = f12026Brazil.teams.find(team => team.teamId === "f1-team-ferrari")!;
const team = { ...ferrari, drivers: f12026Brazil.drivers.filter(driver => driver.teamId === ferrari.teamId) };
const results = {
  winner: { label: "Winner", places: [1, 4] },
  podium: { label: "Podium", places: [3, 9] },
  finish: { label: "Ordinary finish", places: [7, 11] },
  retired: { label: "Both drivers retired", places: [21, 22] },
} as const;

export function FinishPreview() {
  const [outcome, setOutcome] = useState<FinishOutcome | null>(null);
  const [circuit, setCircuit] = useState("Monza");
  return <main className="mx-auto grid min-h-screen max-w-2xl content-center gap-4 p-6">
    <h1 className="text-2xl font-bold">Race finish animation preview</h1>
    <label className="flex items-center gap-3">Circuit
      <select className="rounded border border-slate-500 bg-[#161e19] p-2" value={circuit} disabled={!!outcome}
        onChange={event => setCircuit(event.target.value)}>
        {["Monza", "Silverstone", "Suzuka"].map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <div className="flex flex-wrap gap-2">
      {(Object.keys(results) as FinishOutcome[]).map(key =>
        <button type="button" key={key} disabled={!!outcome}
          className="rounded border border-slate-500 px-3 py-2 hover:border-lime-300 disabled:opacity-60"
          onClick={() => setOutcome(key)}>{results[key].label}</button>)}
    </div>
    {outcome && <RaceFinish circuit={circuit} team={team} result={{ outcome,
      drivers: team.drivers.map((driver, index) => ({
        id: driver.driverId, position: results[outcome].places[index], retired: outcome === "retired",
      })),
    }} onComplete={() => setOutcome(null)} />}
  </main>;
}
