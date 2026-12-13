export const finishDuration = 3200;

export type FinishOutcome = "winner" | "podium" | "finish" | "retired";

// Interleaving keeps the logo mix balanced even when only the mobile subset is visible.
const symbols = [
  "pitwall", "kenny", "circuit", "pitwall", "flag",
  "kenny", "pitwall", "tyre", "circuit", "pitwall",
  "car", "kenny", "pitwall", "energy", "pitwall",
  "circuit", "flag", "kenny", "pitwall", "pitwall",
] as const;
const tiers = {
  winner: { count: 38, mobile: 22, palette: ["accent", "silver", "white", "team", "lime"] },
  podium: { count: 32, mobile: 18, palette: ["silver", "lime", "white", "silver", "team"] },
  finish: { count: 24, mobile: 14, palette: ["white", "lime", "white", "silver", "lime"] },
} as const;

export function finishParticles(outcome: FinishOutcome) {
  if (outcome === "retired") return [];
  const { count, mobile, palette } = tiers[outcome];
  let seed = 4609;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  }
  return Array.from({ length: count }, (_, index) => {
    const depth = random();
    const delay = index < 8 ? Math.round(random() * 260) : Math.round(280 + random() * 630);
    const rotation = Math.round(random() * 120 - 60);
    const turn = (index % 2 ? -1 : 1) * Math.round(45 + random() * 185);
    return {
      symbol: symbols[index % symbols.length],
      mobile: index < mobile,
      tint: palette[(index * 3 + Math.floor(index / palette.length)) % palette.length],
      foreground: depth >= .64,
      left: 3 + (index * 37 + random() * 7) % 94,
      top: index < 8 ? random() * 28 : random() * 23 - 12,
      size: 18 + depth * 22 + random() * 10,
      delay,
      duration: Math.min(finishDuration - delay, Math.round(2240 + random() * 900)),
      rotation,
      turn,
      drift: (index % 2 ? -1 : 1) * (24 + random() * 94),
      travel: 58 + random() * 52,
      opacity: .46 + depth * .47,
    };
  });
}
