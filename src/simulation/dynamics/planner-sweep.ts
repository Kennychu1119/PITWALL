/** Entry time as a fraction of one shared interval, or null if the swept boxes
 * never intersect. Axis thresholds include both half-bodies and safety pads.
 * Touching is treated as unsafe. */
export function sweptOverlapEntry(
  fromS: number, toS: number, fromD: number, toD: number, halfS: number, halfD: number,
): number | null {
  if ((fromS > halfS && toS > halfS) || (fromS < -halfS && toS < -halfS) ||
      (fromD > halfD && toD > halfD) || (fromD < -halfD && toD < -halfD)) return null;

  let entry = 0;
  let exit = 1;
  if (fromS !== toS) {
    const a = (-halfS - fromS) / (toS - fromS);
    const b = (halfS - fromS) / (toS - fromS);
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  if (fromD !== toD) {
    const a = (-halfD - fromD) / (toD - fromD);
    const b = (halfD - fromD) / (toD - fromD);
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  return entry <= exit ? entry : null;
}
