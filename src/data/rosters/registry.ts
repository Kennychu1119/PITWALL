import { f12026Brazil, f12026Lite12 } from "./f1-2026-brazil.ts";
import type { SeasonRoster, RosterReference } from "../../domain/roster.ts";
import { fictionalRoster } from "./fictional-v1.ts";
export function developmentRoster(size: 12 | 22): SeasonRoster {
  return {
    id: `development-grid-${size}`,
    version: "1.0.0",
    context: {
      kind: "fictional",
      label: `Fictional ${size}-car engineering roster`,
    },
    teams: Array.from({ length: size / 2 }, (_, i) => ({
      teamId: `entrant-${String(i + 1).padStart(3, "0")}`,
      name: `Development Team ${i + 1}`,
      color: `hsl(${(i * 137.5) % 360} 55% 65%)`,
    })),
    drivers: Array.from({ length: size }, (_, i) => ({
      driverId: `person-${String(i + 1).padStart(3, "0")}`,
      teamId: `entrant-${String(Math.floor(i / 2) + 1).padStart(3, "0")}`,
      name: `Development Driver ${i + 1}`,
      abbreviation: `D${String(i + 1).padStart(2, "0")}`,
    })),
  };
}
let localRoster: SeasonRoster | null = null;
/** Explicit local file import; no names or assets are included in public bundles. */
export function installLocalRoster(json: string): SeasonRoster {
  if (process.env.NODE_ENV === "production")
    throw Error("Real roster disabled in production pending rights review");
  if (json.length > 32768) throw Error("Roster file too large");
  const r = JSON.parse(json);
  const template = developmentRoster(22);
  if (
    r.id !== "season-2026-11-07" ||
    r.version !== "1.0.0" ||
    r.snapshotDate !== "2026-11-07" ||
    r.context?.kind !== "season" ||
    r.context.year !== 2026 ||
    r.context.seriesId !== "formula-one" ||
    !Array.isArray(r.teams) ||
    r.teams.length !== 11 ||
    !Array.isArray(r.drivers) ||
    r.drivers.length !== 22
  )
    throw Error("Unsupported roster snapshot");
  for (const [items, expected, key] of [
    [r.teams, template.teams, "teamId"],
    [r.drivers, template.drivers, "driverId"],
  ] as const) {
    if (
      new Set(items.map((x: Record<string, unknown>) => x[key])).size !==
      expected.length
    )
      throw Error("Duplicate identities");
    for (const e of expected) {
      const item = items.find(
        (x: Record<string, unknown>) => x[key] === e[key as keyof typeof e],
      );
      if (
        !item ||
        typeof item.name !== "string" ||
        item.name.length > 100 ||
        !item.name.trim()
      )
        throw Error("Invalid identity");
    }
  }
  for (const d of template.drivers) {
    const item = r.drivers.find(
      (x: { driverId: string }) => x.driverId === d.driverId,
    );
    if (
      item.teamId !== d.teamId ||
      typeof item.abbreviation !== "string" ||
      !/^[A-Z]{3}$/.test(item.abbreviation)
    )
      throw Error("Invalid membership or abbreviation");
  }
  localRoster = {
    id: r.id,
    version: r.version,
    context: { kind: "season", seriesId: "formula-one", year: 2026 },
    teams: r.teams.map((t: { teamId: string; name: string }) => ({
      teamId: t.teamId,
      name: t.name,
    })),
    drivers: r.drivers.map(
      (d: {
        driverId: string;
        teamId: string;
        name: string;
        abbreviation: string;
      }) => ({
        driverId: d.driverId,
        teamId: d.teamId,
        name: d.name,
        abbreviation: d.abbreviation,
      }),
    ),
  };
  return localRoster;
}
export function rosterFor(ref: RosterReference): SeasonRoster {
  const r =
    ref.id === f12026Brazil.id ? f12026Brazil : ref.id === fictionalRoster.id
      ? fictionalRoster      : ref.id === f12026Lite12.id        ? f12026Lite12
      : ref.id === "development-grid-12"
        ? developmentRoster(12)
        : ref.id === "development-grid-22"
          ? developmentRoster(22)
          : ref.id === "season-2026-11-07"
            ? localRoster
            : null;
  if (!r || r.version !== ref.version)
    throw Error(
      "Roster unavailable: import the compatible local snapshot first",
    );
  return r;
}
