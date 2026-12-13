/** Presentation-only camera. SVG units never enter simulation state. */
export interface TrackCamera {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

export const TRACK_CAMERA_CENTER = { x: 345, y: 170 } as const;
export const DEFAULT_TRACK_CAMERA: TrackCamera = { zoom: 1.08, panX: 0, panY: 0 };
export const TRACK_CAMERA_MIN_ZOOM = 1;
export const TRACK_CAMERA_MAX_ZOOM = 2.5;

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

function boundCamera(camera: TrackCamera): TrackCamera {
  const zoom = clamp(camera.zoom, TRACK_CAMERA_MIN_ZOOM, TRACK_CAMERA_MAX_ZOOM);
  // Keep a useful portion of Bellara in view even after repeated drags.
  const maxPanX = 22 + (zoom - 1) * 150;
  const maxPanY = 16 + (zoom - 1) * 100;
  return { zoom, panX: clamp(camera.panX, -maxPanX, maxPanX), panY: clamp(camera.panY, -maxPanY, maxPanY) };
}

export function zoomTrackCamera(camera: TrackCamera, direction: "in" | "out"): TrackCamera {
  return boundCamera({ ...camera, zoom: Number((camera.zoom * (direction === "in" ? 1.25 : 0.8)).toFixed(3)) });
}

export function panTrackCamera(camera: TrackCamera, deltaX: number, deltaY: number): TrackCamera {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) throw new Error("Invalid camera movement");
  return boundCamera({ ...camera, panX: camera.panX + deltaX, panY: camera.panY + deltaY });
}

export function trackCameraTransform(camera: TrackCamera): string {
  const { x, y } = TRACK_CAMERA_CENTER;
  return `translate(${x + camera.panX} ${y + camera.panY}) scale(${camera.zoom}) translate(${-x} ${-y})`;
}

/** Stable label slots separate cars starting at the same grid coordinate; dots remain exact. */
export function markerLabelOffset(gridPosition: number, trackY = 170): { readonly x: number; readonly y: number } {
  const slots = [
    { x: 31, y: -27 }, { x: -31, y: -27 },
    { x: 31, y: -9 }, { x: -31, y: -9 },
    { x: 31, y: 9 }, { x: -31, y: 9 },
    { x: 31, y: 27 }, { x: -31, y: 27 },
  ] as const;
  if (!Number.isSafeInteger(gridPosition) || gridPosition < 1) throw new Error("Invalid grid position");
  if (!Number.isFinite(trackY)) throw new Error("Invalid marker position");
  const index = (gridPosition - 1) % slots.length;
  const middle = slots[index];
  const column = index % 4;
  const lower = { x: [-66, -22, 22, 66][column], y: index < 4 ? -46 : -27 };
  const upper = { x: [-66, -22, 22, 66][column], y: index < 4 ? 28 : 47 };
  const lowerBlend = clamp((trackY - 195) / 45, 0, 1);
  const upperBlend = clamp((110 - trackY) / 40, 0, 1);
  const target = lowerBlend > 0 ? lower : upper;
  const blend = Math.max(lowerBlend, upperBlend);
  return { x: middle.x + (target.x - middle.x) * blend, y: middle.y + (target.y - middle.y) * blend };
}
