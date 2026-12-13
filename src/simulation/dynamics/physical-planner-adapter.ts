import { signedTrackGap, samplePhysicalTrack, type PhysicalTrack } from "./physical-track.ts";
import { reachableSpeedAt, type ReachableModel, type ReachableState } from "./reachable-solo.ts";
import { spanWithinRoad, type PlannerVehicle, type RoadSection } from "./planner-motion.ts";

// Station neighborhood for matching two grade-separated branches, independent
// of the planner horizon. This is a route filter and does not alter the road.
const CROSSING_BRANCH_RADIUS_MM = 30_000;

export function physicalPlannerPose(track: PhysicalTrack, state: ReachableState, dMm = 0, lateralMmps = 0) {
  if (!state.fingerprint.startsWith(`${track.sha256}:center:`)) throw new Error("Planner pose requires center station");
  const stationMm = Math.floor(state.stationUm / 1000);
  const local = samplePhysicalTrack(track, stationMm);
  return { stationMm, lateralMm: dMm, speedMmps: Math.floor(state.speedUmps / 1000), lateralMmps,
    segment: local.segment, headingRad: local.headingRad, curvatureE8: local.curvatureE8 };
}

/** Select the closest lap image in a finite local-route horizon. At Suzuka
 * this explicitly excludes the other level even at zero XY clearance. */
export function localPlannerStation(track: PhysicalTrack, anchorMm: number, targetMm: number, horizonMm: number) {
  if (!Number.isFinite(horizonMm) || horizonMm <= 0 || horizonMm >= track.geometry.lengthMm / 2) {
    throw new Error("Planner lookahead must be less than half a lap");
  }
  const gap = signedTrackGap(track, anchorMm, targetMm);
  if (Math.abs(gap) > horizonMm) return null;
  const near = (station: number, crossing: number) =>
    Math.abs(signedTrackGap(track, station, crossing)) <= CROSSING_BRANCH_RADIUS_MM;
  const separated = track.geometry.topology.some(({ firstMm, secondMm }) =>
    (near(anchorMm, firstMm) && near(targetMm, secondMm)) ||
    (near(anchorMm, secondMm) && near(targetMm, firstMm)));
  return separated ? null : anchorMm + gap;
}

/** Project a fixed station window into the 5D.2A road interface. Each width
 * is the smallest measured half-width in that section. Asymmetry is available
 * through the track sampler for the future planner's full footprint check. */
export function physicalPlannerWindow(track: PhysicalTrack, model: ReachableModel,
  originMm: number, lengthMm: number, sectionMm = 20_000): readonly RoadSection[] {
  const g = track.geometry;
  if (g.boundaryStatus !== "source-consistent") throw new Error("Physical road boundaries unavailable or provisional");
  if (model.circuitFingerprint !== `${track.sha256}:center`) throw new Error("Planner requires the physical center envelope");
  if (![originMm, lengthMm, sectionMm].every(Number.isSafeInteger) || lengthMm <= 0 ||
    lengthMm >= g.lengthMm / 2 || sectionMm <= 0 || Math.ceil(lengthMm / sectionMm) > 64) {
    throw new Error("Invalid physical planner window");
  }
  const stepMm = g.lengthMm / g.samples.length;
  const sections: RoadSection[] = [];
  for (let startMm = 0; startMm < lengthMm; startMm += sectionMm) {
    const start = originMm + startMm;
    const end = Math.min(start + sectionMm, originMm + lengthMm);
    const at = samplePhysicalTrack(track, start);
    const last = samplePhysicalTrack(track, end);
    let width = Math.min(at.leftMm!, at.rightMm!, last.leftMm!, last.rightMm!);
    let limit = Math.min(reachableSpeedAt(model, start / 1000), reachableSpeedAt(model, end / 1000));
    for (let i = Math.ceil(start / stepMm); i * stepMm < end; i++) {
      const sample = g.samples[(i % g.samples.length + g.samples.length) % g.samples.length];
      width = Math.min(width, sample[6]!, sample[7]!);
    }
    const boundaries = Math.ceil((end - start) / model.meshMm) + 2;
    let s = start;
    for (let i = 0; i < boundaries && s < end; i++) {
      const local = ((s % g.lengthMm) + g.lengthMm) % g.lengthMm;
      s += Math.min(g.lengthMm, (Math.floor(local / model.meshMm) + 1) * model.meshMm) - local;
      if (s < end) limit = Math.min(limit, reachableSpeedAt(model, s / 1000));
    }
    sections.push({ startMm, halfWidthMm: Math.floor(width), speedLimitMmps: Math.floor(limit * 1000),
      inside: samplePhysicalTrack(track, (start + end) / 2).curvatureE8 < 0 ? -1 : 1 });
  }
  return sections;
}

/** A road entry check for a forecast span already rebased into the window.
 * The full planner continues to apply its swept two-car checks independently. */
export function withinPhysicalPlannerWindow(road: readonly RoadSection[], windowLengthMm: number,
  vehicle: PlannerVehicle, from: PlannerVehicle["initial"], to: PlannerVehicle["initial"]) {
  const pad = Math.ceil(vehicle.lengthMm / 2) + 20;
  return from.stationMm >= pad && to.stationMm + pad <= windowLengthMm &&
    spanWithinRoad(road, vehicle, from.stationMm, to.stationMm, from.lateralMm, to.lateralMm,
      from.speedMmps, to.speedMmps);
}
