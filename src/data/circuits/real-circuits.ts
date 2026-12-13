import { sampledCurve, type CurveSample } from "../../animation/bellara-monitor-geometry.ts";
import type { CurrentCircuitReference, RealCircuitId } from "../../domain/circuits.ts";
import { realCircuitKnots } from "./real-circuit-knots.ts";

type Point = Readonly<{ x: number; y: number }>;
type Knot = readonly [number, number];
type Cubic = readonly [Point, Point, Point, Point];
const wrap = (f: number) => ((f % 1) + 1) % 1;
const point = ([x, y]: Knot): Point => ({ x, y });

const settings = {
  monza: {
    name: "Autodromo Nazionale Monza", label: "Monza", location: "Monza, Italy",
    geometryVersion: "monza-2.0.0", lapTimeScale: 1.34, width: 19, lateral: 6,
    sectors: [0.343, 0.633], sectorPace: [0.97, 0.98, 1.04],
    passing: [[0, .085], [.132, .274], [.44, .58], [.685, .82], [.91, 1]],
    pitSpeedKph: 80, focusZoom: 1.85, pitZoom: 2.35,
  },
  suzuka: {
    name: "Suzuka Circuit", label: "Suzuka", location: "Suzuka, Japan",
    geometryVersion: "suzuka-1.0.0", lapTimeScale: 1.47, width: 18, lateral: 5.6,
    sectors: [0.337, 0.752], sectorPace: [1.08, 1.02, .91],
    passing: [[0, .07], [.295, .36], [.478, .53], [.685, .81], [.95, 1]],
    pitSpeedKph: 80, focusZoom: 1.8, pitZoom: 2.15,
  },
  silverstone: {
    name: "Silverstone Circuit", label: "Silverstone", location: "Northamptonshire, United Kingdom",
    geometryVersion: "silverstone-1.0.0", lapTimeScale: 1.44, width: 19, lateral: 5.8,
    sectors: [0.30, 0.66], sectorPace: [1.05, .94, 1.01],
    passing: [[0, .052], [.122, .223], [.307, .407], [.586, .642], [.781, .895]],
    pitSpeedKph: 80, focusZoom: 1.85, pitZoom: 2.2,
  },
  spa: {
    name: "Circuit de Spa-Francorchamps", label: "Spa-Francorchamps", location: "Stavelot, Belgium",
    geometryVersion: "spa-1.0.0", lapTimeScale: 1.70, width: 17, lateral: 5.3,
    sectors: [0.301, 0.712], sectorPace: [.91, 1.1, .96],
    passing: [[.006, .031], [.118, .281], [.50, .555], [.758, .92]],
    pitSpeedKph: 80, focusZoom: 1.9, pitZoom: 2.35,
  },
  monaco: {
    name: "Circuit de Monaco", label: "Monaco", location: "Monte Carlo, Monaco",
    geometryVersion: "monaco-1.0.0", lapTimeScale: 1.22, width: 14, lateral: 4,
    sectors: [0.337, 0.744], sectorPace: [.96, 1.13, .88],
    passing: [[0, .05], [.515, .60], [.935, 1]],
    pitSpeedKph: 60, focusZoom: 1.7, pitZoom: 2.05,
  },
} as const;

// Bounded tangent lengths prevent a long straight from pulling a neighboring
// short chicane off its source alignment. The pit join uses the track tangent.
function buildCurve(knots: readonly Point[], closed: boolean, joins?: readonly [CurveSample, CurveSample]) {
  const tangent = (i: number) => {
    if (joins && i === 0) return joins[0];
    if (joins && i === knots.length - 1) return joins[1];
    const a = knots[closed ? (i + knots.length - 1) % knots.length : Math.max(0, i - 1)];
    const b = knots[closed ? (i + 1) % knots.length : Math.min(knots.length - 1, i + 1)];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return { tx: (b.x - a.x) / length, ty: (b.y - a.y) / length };
  };
  const curves: Cubic[] = [];
  for (let i = 0; i < knots.length - Number(!closed); i++) {
    const j = (i + 1) % knots.length;
    const a = knots[i], b = knots[j];
    const length = Math.hypot(b.x - a.x, b.y - a.y) / 3;
    const ta = tangent(i), tb = tangent(j);
    curves.push([a,
      { x: a.x + ta.tx * length, y: a.y + ta.ty * length },
      { x: b.x - tb.tx * length, y: b.y - tb.ty * length }, b,
    ]);
  }
  return sampledCurve(curves, closed, 16);
}

function nearestFraction(target: Point, sample: (fraction: number) => Point) {
  let best = 0;
  let error = Infinity;
  for (let i = 0; i <= 4096; i++) {
    const f = i / 4096;
    const p = sample(f);
    const distance = (p.x - target.x) ** 2 + (p.y - target.y) ** 2;
    if (distance < error) { best = f; error = distance; }
  }
  let lo = best - 1 / 4096, hi = best + 1 / 4096;
  const distance = (f: number) => {
    const p = sample(f);
    return (p.x - target.x) ** 2 + (p.y - target.y) ** 2;
  };
  for (let i = 0; i < 24; i++) {
    const a = (2 * lo + hi) / 3, b = (lo + 2 * hi) / 3;
    if (distance(a) < distance(b)) hi = b;
    else lo = a;
  }
  return (lo + hi) / 2;
}

function buildCircuit(id: RealCircuitId) {
  const config = settings[id];
  const source = realCircuitKnots[id];
  const curve = buildCurve(source.main.map(point), true);
  const unaligned = (fraction: number) => curve.sample(fraction * curve.length);
  const origin = nearestFraction(point(source.finish), unaligned);
  const sample = (fraction: number) => unaligned(origin + fraction);
  const pitKnots = source.pit.map(point);
  const entry = wrap(nearestFraction(pitKnots[0], sample));
  const exitOnLap = wrap(nearestFraction(pitKnots.at(-1)!, sample));
  const exit = exitOnLap + Number(exitOnLap < entry);
  const joins = [sample(entry), sample(exit)] as const;
  // Replace the surveyed endpoints with their nearest samples on the smoothed track.
  pitKnots[0] = joins[0];
  pitKnots[pitKnots.length - 1] = joins[1];
  const road = buildCurve(pitKnots, false, joins);
  const garage = source.garage.map(p => nearestFraction(point(p), f => road.sample(road.length * f)));
  const pitMeters = road.length / source.unitsPerMeter;
  const service = entry + (exit - entry) * (garage[0] + garage[1]) / 2;
  const pit = {
    entryUnits: Math.round(entry * 1_000_000),
    exitUnits: Math.round(exit * 1_000_000),
    serviceUnits: Math.round(service * 1_000_000),
    decisionUnits: Math.round((entry - .025) * 1_000_000),
    laneSpeedPpm: Math.round((exit - entry) * 62_000 * config.lapTimeScale * config.pitSpeedKph / (pitMeters * 3_600) * 1_000_000),
  };
  // Re-sample the rounded authoritative joins for the geometry contract. The
  // sub-millimeter correction blends out over the first/last SVG unit.
  const exactEntry = sample(pit.entryUnits / 1_000_000);
  const exactExit = sample(pit.exitUnits / 1_000_000);
  const connectedRoad = buildCurve(
    [exactEntry, ...pitKnots.slice(1, -1), exactExit], false, [exactEntry, exactExit],
  );
  const circuitPoint = (fraction: number) => sample(wrap(fraction));

  const sections = Array.from({ length: 2048 }, (_, i) => {
    const f = i / 2048;
    const bend = (a: number, b: number) => {
      const p = sample(f + a), q = sample(f + b);
      return Math.atan2(p.tx * q.ty - p.ty * q.tx, p.tx * q.tx + p.ty * q.ty);
    };
    const turn = bend(-.004, .004);
    const tight = Math.abs(turn) > .24;
    const kind = tight ? "APEX" : Math.abs(turn) < .07 ? "STRAIGHT"
      : Math.abs(bend(-.004, 0)) > Math.abs(bend(0, .004)) ? "CORNER_EXIT" : "CORNER_ENTRY";
    return { kind, inside: Math.sign(turn), limit: Math.round(config.lateral * (tight ? 710 : 1000)) };
  });
  const edges = [0, ...config.sectors, 1];
  const average = config.sectorPace.reduce((sum, scale, i) => sum + scale * (edges[i + 1] - edges[i]), 0);
  const sectorPacePpm = config.sectorPace.map(scale => Math.round(scale / average * 1_000_000));

  return {
    ...config, id, version: config.geometryVersion, curve,
    pitEquivalentLapMs: Math.round(pitMeters * 3600 / (config.pitSpeedKph * (exit - entry))),
    lapMeters: source.lapMeters, pitMeters, pit, sectorPacePpm,
    carScale: config.width / 34,
    point: circuitPoint,
    section(fraction: number) { return sections[Math.floor(wrap(fraction) * sections.length)]; },
    pitLayout(teamIds: readonly string[]) {
      const teams = [...new Set(teamIds)].sort();
      const boxes = teams.map((teamId, i) => {
        const fraction = garage[0] + (garage[1] - garage[0]) * (i + .5) / teams.length;
        const distance = connectedRoad.length * fraction;
        const { x, y } = connectedRoad.sample(distance);
        return { teamId, label: String(i + 1).padStart(2, "0"), x, y, distance };
      });
      return {
        entry: exactEntry, exit: exactExit, boxes, path: connectedRoad.path,
        length: connectedRoad.length, sample: connectedRoad.sample, laneY: boxes[0]?.y ?? 325,
      };
    },
  };
}

export type CircuitDefinition = ReturnType<typeof buildCircuit>;
const definitions = new Map<RealCircuitId, CircuitDefinition>();
export function realCircuit(id: RealCircuitId, version: string | undefined = settings[id]?.geometryVersion): CircuitDefinition {
  if (!Object.hasOwn(settings, id) || version !== settings[id].geometryVersion) {
    throw new Error("Unsupported circuit geometry");
  }
  let definition = definitions.get(id);
  if (!definition) {
    definition = buildCircuit(id);
    definitions.set(id, definition);
  }
  return definition;
}
export function currentCircuitReference(id: RealCircuitId): CurrentCircuitReference {
  return { id, geometryVersion: settings[id].geometryVersion };
}
