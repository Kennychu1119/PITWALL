/** Event documents are pinned to the race weekend. Detection distances remain provisional. */
export const FIA_EVENT_ENERGY_2026 = {
  monza: {
    event: "2026 Italian Grand Prix", issued: "2026-09-03", document: 8,
    source: "https://www.fia.com/system/files/decision-document/2026_italian_grand_prix_-_power_unit_information.pdf",
    centrelineMm: 5_793_000, detectionMm: 5_050_000, detectionProvisional: true,
    detectionLoop: "L18", activationMm: 5_249_000, activationLoop: "L19",
    detectionGapMs: 1_000, raceRechargeJ: 7_000_000, overtakeRechargeJ: 7_500_000,
    format: "Standard", alternativeCurve: "Alt 1",
  },
  silverstone: {
    event: "2026 British Grand Prix", issued: "2026-07-02", document: 7,
    source: "https://www.fia.com/system/files/decision-document/2026_british_grand_prix_-_power_unit_information.pdf",
    centrelineMm: 5_891_000, detectionMm: 5_560_000, detectionProvisional: true,
    detectionLoop: "L25", activationMm: 5_631_000, activationLoop: "L26",
    detectionGapMs: 1_000, raceRechargeJ: 8_000_000, overtakeRechargeJ: 8_500_000,
    format: "Alternative", alternativeCurve: "Alt 1",
  },
  suzuka: {
    event: "2026 Japanese Grand Prix", issued: "2026-03-26", document: 4,
    source: "https://www.fia.com/system/files/decision-document/2026_japanese_grand_prix_-_power_unit_information.pdf",
    circuitMap: "https://www.fia.com/system/files/decision-document/2026_japanese_grand_prix_-_competition_notes_-_circuit_map_pit_lane_drawing_emergency_exits_map_battery_containment_area_and_red_zone.pdf",
    centrelineMm: 5_807_000, detectionMm: 5_480_000, detectionProvisional: true,
    detectionLoop: "L24", activationMm: 5_562_000, activationLoop: "L25/SC1",
    detectionGapMs: 1_000, raceRechargeJ: 8_500_000, overtakeRechargeJ: 9_000_000,
    format: "Standard", alternativeCurve: null,
  },
} as const;

export type FiaEventCircuit = keyof typeof FIA_EVENT_ENERGY_2026;

export function validateOvertakeGeometry(circuit: FiaEventCircuit, geometryLengthMm: number,
  mapping?: { detectionMm: number; activationMm: number; geometryHash: string; verified: boolean }) {
  const event = FIA_EVENT_ENERGY_2026[circuit];
  if (!mapping?.verified || event.detectionProvisional || !mapping.geometryHash ||
      mapping.detectionMm < 0 || mapping.activationMm < 0 ||
      mapping.detectionMm >= geometryLengthMm || mapping.activationMm >= geometryLengthMm) {
    return { qualified: false as const, reason: "Detection line or physical mapping unverified" };
  }
  return { qualified: true as const, mapping };
}
