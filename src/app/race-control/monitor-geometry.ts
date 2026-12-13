import type { PhysicalGeometry } from "@/simulation/dynamics/physical-track";

export type Point = readonly [number, number];
export function pathThrough(points: readonly Point[], close = false) {
  return (
    points
      .map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`)
      .join(" ") + (close ? "Z" : "")
  );
}
export function bounds(points: readonly Point[], pad: number) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const x = Math.min(...xs) - pad,
    y = Math.min(...ys) - pad;
  return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
}

export function fitMap(
  points: readonly Point[],
  width: number,
  height: number,
  preferredAngle = 0,
) {
  const margin = Math.min(40, width * 0.09, height * 0.1);
  const angles = [
    preferredAngle,
    ...Array.from({ length: 36 }, (_, i) => i * 5 - 85),
  ].sort((a, b) => Math.abs(a - preferredAngle) - Math.abs(b - preferredAngle));
  const candidates = angles.map((angle) => {
    const radians = (angle * Math.PI) / 180;
    const c = Math.cos(radians);
    const s = Math.sin(radians);
    const box = bounds(
      points.map(([x, y]) => [x * c - y * s, x * s + y * c]),
      0,
    );
    return {
      angle,
      box,
      scale: Math.min(
        (width - 2 * margin) / Math.max(1, box.w),
        (height - 2 * margin) / Math.max(1, box.h),
      ),
    };
  });
  const best = Math.max(...candidates.map((candidate) => candidate.scale));
  // Prefer the familiar orientation when rotating further gains little space.
  return candidates.find((candidate) => candidate.scale >= best * 0.96)!;
}

export function monitorGeometry(g: PhysicalGeometry) {
  const samples = g.samples.filter((_, i) => i % 4 === 0);
  const offset = (
    sample: PhysicalGeometry["samples"][number],
    d: number,
  ): Point => [
    (sample[0] + (sample[4] * d) / 1e6) / 1000,
    -(sample[1] + (sample[5] * d) / 1e6) / 1000,
  ];
  const points = samples.map((p) => offset(p, 0));
  const left = samples.map((p) => offset(p, p[6] ?? 0));
  const right = samples.map((p) => offset(p, -(p[7] ?? 0)));
  return {
    points,
    length: g.lengthMm / 1000,
    bounds: bounds(points, 140),
    sampleStep: (4 * g.lengthMm) / g.samples.length,
    surface: pathThrough(left, true) + pathThrough(right.reverse(), true),
    center: pathThrough(points, true),
    line:
      g.referenceLine &&
      pathThrough(
        samples.map((p) => offset(p, p[8] ?? 0)),
        true,
      ),
    heading: (-g.samples[0][2] * 180) / (Math.PI * 1e6),
    sectors: [0, 1, 2].map((i) =>
      offset(g.samples[Math.floor((i * g.samples.length) / 3)], 0),
    ),
  };
}
export type MonitorGeometry = ReturnType<typeof monitorGeometry>;
