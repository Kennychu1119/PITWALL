/** Bellara monitor presentation dimensions in the existing 1040-unit SVG view. */
export const MONITOR_VISUAL = {
  trackShadow: 66,
  trackEdge: 56,
  trackSurface: 52,
  pitEdge: 31,
  pitSurface: 27,
  carBodyLength: 13,
  carBodyWidth: 8.4,
} as const;

export const MONITOR_CAR = { length: 16.6, width: 8.4 } as const;

/** Camera scale and available asphalt affect only the display glyph. The
 * marker transform origin always comes from the recorded monitor pose. */
export function monitorMarkerScale(viewScale: number, zoom: number, width: number, lateral: number, pit = false, serviceFactor = 1, roadWidth = width) {
  const viewport = Math.max(0, Math.min(1, (viewScale - .34) / .34));
  const base = pit ? 13.5 + 4 * viewport : 15.8 + 6.2 * viewport;
  const focus = Math.min(1, Math.max(0, (zoom - 1) / 2.4));
  const length = base + focus * ((pit ? 21 : 27) - base);
  const target = (pit ? serviceFactor : 1) * length / (MONITOR_CAR.length * viewScale * zoom);
  const available = width - 2 * Math.abs(lateral) - (pit ? 2.7 : 1.5);
  const roadFit = available / (MONITOR_CAR.width + .7);
  // A road too narrow for the normal fit cap still gets a bounded presence
  // floor. Side-by-side clear lanes (wide road, narrow available width) keep
  // the strict fit so markers do not overlap their lane.
  const narrowRoad = roadWidth < MONITOR_CAR.width * 2.4;
  const presenceFloor = Math.min(target * 0.6, roadWidth / MONITOR_CAR.width * 1.35);
  const floor = narrowRoad ? presenceFloor : 0;
  return Math.min(target, 3.1, Math.max(floor, roadFit));
}

/** Presentation only: full overview has presence; focused cameras control crowding. */
export function monitorCarScale(
  svgWidth: number,
  mode = "overview",
  zoom = 1,
  route: "main" | "pit" = "main",
  emphasized = false,
  distanceToBox = Infinity,
) {
  if (!Number.isFinite(svgWidth) || svgWidth <= 0 || !Number.isFinite(zoom) || zoom <= 0)
    throw Error("Invalid monitor viewport");
  const base = Math.min(2.1, 1.8 + Math.max(0, 1040 / svgWidth - 1) * 0.16);
  const camera = mode === "battle" ? 0.94 : mode === "pit" ? 0.93 : mode === "driver" ? 0.95 : 1;
  const zoomLimit = Math.max(0.85, Math.min(1, 1 / Math.sqrt(zoom)));
  const scale = base * camera * zoomLimit * (emphasized ? 1.06 : 1);
  if (route !== "pit") return scale;
  const x = Math.max(0, Math.min(1, distanceToBox / 60));
  const approach = x * x * (3 - 2 * x);
  return 1.35 + (scale - 1.35) * approach;
}
