import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { notFound } from "next/navigation";
import { RecoveryLab } from "./recovery-lab";
import type { LabBoot } from "./recovery-protocol";

export const dynamic = "force-dynamic";

const fixtures = {
  eight: { race: "0", circuit: "monza" },
  twelve: { race: "endurance", circuit: "monza" },
  suzuka: { race: "new-suzuka", circuit: "suzuka" },
  suzuka12: { race: "new-suzuka", circuit: "suzuka", laps: 12 },
  silverstone: { race: "new-silverstone", circuit: "silverstone" },
  silverstone12: { race: "new-silverstone", circuit: "silverstone", laps: 12 },
} as const;

export default async function RecoveryExperiment({ searchParams }: { searchParams: Promise<{ heat?: string; trace?: string }> }) {
  if (process.env.PITWALL_RECOVERY_LAB !== "1") notFound();
  const qa = join(process.cwd(), "qa");
  const { heat = "incident", trace } = await searchParams;
  let boot: LabBoot, circuit = "monza";
  if (heat === "incident") {
    const state = await readFile(join(qa, "phase-5d2j", "incident.snapshot.json"), "utf8");
    boot = { state, digest: "0911288e16d402fa6e716eabec7deea9f08607556e0b5a3bf1205aee9356cf0d" };
  } else {
    if (!Object.hasOwn(fixtures, heat)) notFound();
    const fixture = fixtures[heat as keyof typeof fixtures];
    circuit = fixture.circuit;
    const { setup } = JSON.parse(await readFile(join(qa, "phase-5d2i", `race-${fixture.race}.json`), "utf8"));
    if ("laps" in fixture) setup.laps = fixture.laps;
    boot = { setup };
  }
  const geometry = await readFile(join(qa, "phase-5d2b1", "geometry", circuit + ".json"), "utf8");
  return <RecoveryLab key={heat} geometry={geometry} boot={boot} slot={heat} diagnostics={trace === "1"} />;
}
