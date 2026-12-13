import type { SeasonRoster } from "../../domain/roster.ts";

/** Fictional identities only; no licensed assets or performance assumptions. */
export const fictionalRoster: SeasonRoster = {
  id: "pitwall-fictional-roster",
  version: "1.0.0",
  context: { kind: "fictional", label: "PITWALL test roster v1" },
  teams: [
    { teamId: "team-vertex", name: "Vertex Motorsport" },
    { teamId: "team-veloce", name: "Scuderia Veloce" },
    { teamId: "team-apex", name: "Apex Racing" },
    { teamId: "team-elan", name: "Élan Racing" },
    { teamId: "team-solara", name: "Solara Racing" },
    { teamId: "team-nord", name: "Nord Motorsport" },
  ],
  drivers: [
    { driverId: "driver-001", teamId: "team-vertex", name: "Ren Kai", abbreviation: "KAI" },
    { driverId: "driver-002", teamId: "team-apex", name: "Oliver Webb", abbreviation: "WEB" },
    { driverId: "driver-003", teamId: "team-veloce", name: "Luca Rossi", abbreviation: "ROS" },
    { driverId: "driver-004", teamId: "team-elan", name: "Émile Durand", abbreviation: "DUR" },
    { driverId: "driver-005", teamId: "team-solara", name: "Mateo Santos", abbreviation: "SAN" },
    { driverId: "driver-006", teamId: "team-nord", name: "Felix Berg", abbreviation: "BER" },
    { driverId: "driver-007", teamId: "team-apex", name: "Theo Morgan", abbreviation: "MOR" },
    { driverId: "driver-008", teamId: "team-vertex", name: "Hana Ito", abbreviation: "ITO" },
  ],
};
