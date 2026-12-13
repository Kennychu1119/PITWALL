/** Fictional Bellara presentation geometry. SVG pixels never enter race physics. */
export interface Point { readonly x: number; readonly y: number }

// Exact presentation anchors at the v2 scenario's .78 entry and .93 exit
// fractions when the full SVG lap is traversed uniformly from the finish line.
export const BELLARA_BRANCH: Point = { x: 170.9231376, y: 224.0695422 };
export const BELLARA_MERGE: Point = { x: 265.7910328, y: 265 };
export const BELLARA_FINISH_DISTANCE = 170;

export const BELLARA_PIT_POINTS: readonly Point[] = [
  BELLARA_BRANCH,
  { x: 198, y: 240 },
  { x: 260, y: 240 },
  BELLARA_MERGE,
];

export const BELLARA_PIT_PATH = BELLARA_PIT_POINTS.map((point, index) =>
  `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");

/** One stable garage per fictional team. Team branding is presentation-only. */
export const BELLARA_TEAM_BOXES = [
  { teamId: "team-vertex", label: "VTX", x: 204 },
  { teamId: "team-veloce", label: "VEL", x: 214 },
  { teamId: "team-apex", label: "APX", x: 224 },
  { teamId: "team-elan", label: "ELN", x: 234 },
  { teamId: "team-solara", label: "SOL", x: 244 },
  { teamId: "team-nord", label: "NRD", x: 254 },
] as const;

export const FULL_GRID_BOXES = Array.from({length:11},(_,i)=>({teamId:`entrant-${String(i+1).padStart(3,"0")}`,label:`T${i+1}`,x:200+i*5.5}));

function segmentLength(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export const BELLARA_PIT_ENTRY_LENGTH = segmentLength(BELLARA_PIT_POINTS[0], BELLARA_PIT_POINTS[1]);
export const BELLARA_PIT_LENGTH = BELLARA_PIT_POINTS.slice(1).reduce((sum, point, index) =>
  sum + segmentLength(BELLARA_PIT_POINTS[index], point), 0);

export function bellaraTeamBox(teamId: string) {
  const box = [...BELLARA_TEAM_BOXES,...FULL_GRID_BOXES].find((item) => item.teamId === teamId);
  if (!box) throw new Error(`No fictional Bellara pit box for ${teamId}`);
  return { ...box, distance: BELLARA_PIT_ENTRY_LENGTH + box.x - BELLARA_PIT_POINTS[1].x };
}

/** Exact polyline arc-length sampler used by the drawn SVG path as well. */
export function bellaraPitPoint(distance: number): Point {
  if (!Number.isFinite(distance)) throw new Error("Invalid pit-route distance");
  let remaining = Math.max(0, Math.min(BELLARA_PIT_LENGTH, distance));
  for (let index = 1; index < BELLARA_PIT_POINTS.length; index++) {
    const from = BELLARA_PIT_POINTS[index - 1];
    const to = BELLARA_PIT_POINTS[index];
    const length = segmentLength(from, to);
    if (remaining <= length || index === BELLARA_PIT_POINTS.length - 1) {
      const alpha = Math.max(0, Math.min(1, remaining / length));
      return { x: from.x + (to.x - from.x) * alpha, y: from.y + (to.y - from.y) * alpha };
    }
    remaining -= length;
  }
  return BELLARA_MERGE;
}
