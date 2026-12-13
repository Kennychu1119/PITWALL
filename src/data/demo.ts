import type { Driver, Strategy } from "@/domain/race";
export const TOTAL_LAPS = 53;
export const drivers: Driver[] = [
  {
    id: "ROS",
    name: "Luca Rossi",
    team: "Scuderia Veloce",
    color: "#f27474",
    gap: 0,
    compound: "medium",
    age: 15,
  },
  {
    id: "WEB",
    name: "Oliver Webb",
    team: "Apex Racing",
    color: "#9c90ec",
    gap: 2.418,
    compound: "medium",
    age: 14,
  },
  {
    id: "KAI",
    name: "Ren Kai",
    team: "Vertex Motorsport",
    color: "#b9ef60",
    gap: 4.832,
    compound: "medium",
    age: 16,
  },
  {
    id: "DUR",
    name: "Émile Durand",
    team: "Élan Racing",
    color: "#75bee7",
    gap: 6.105,
    compound: "hard",
    age: 8,
  },
  {
    id: "SAN",
    name: "Mateo Santos",
    team: "Solara Racing",
    color: "#efac63",
    gap: 8.724,
    compound: "medium",
    age: 15,
  },
  {
    id: "BER",
    name: "Felix Berg",
    team: "Nord Motorsport",
    color: "#88acbf",
    gap: 11.302,
    compound: "hard",
    age: 10,
  },
  {
    id: "MOR",
    name: "Theo Morgan",
    team: "Apex Racing",
    color: "#9c90ec",
    gap: 13.615,
    compound: "soft",
    age: 7,
  },
  {
    id: "ITO",
    name: "Hana Ito",
    team: "Vertex Motorsport",
    color: "#b9ef60",
    gap: 15.904,
    compound: "hard",
    age: 11,
  },
];
export const strategies: Record<
  Strategy,
  { name: string; pit: number; description: string; tradeoff: string }
> = {
  balanced: {
    name: "Stay on plan",
    pit: 24,
    description: "Keep track position and switch to hard tyres on lap 24.",
    tradeoff: "A little more tyre wear now. A shorter final stint later.",
  },
  early: {
    name: "Pit early",
    pit: 20,
    description: "Switch to fresh hard tyres sooner and try an undercut.",
    tradeoff: "Fresher tyres now, but more laps to complete on the next set.",
  },
  long: {
    name: "Extend the stint",
    pit: 28,
    description: "Stay out until lap 28, then finish on hard tyres.",
    tradeoff: "More wear before the stop. Fresher tyres for the final laps.",
  },
};
