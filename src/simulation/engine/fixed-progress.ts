/** Fixed subunits per abstract track unit for the variable-pace model. */
export const DISTANCE_SCALE = 1_000_000;
export const MICROSECONDS_PER_MS = 1_000;

function safeNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new Error("Variable-pace distance exceeded the safe integer range");
  }
  return result;
}

/** A segment has a fixed effective lap time. The discarded fraction is < 1 subunit. */
export function distanceForDuration(
  lapUnits: number,
  effectiveLapTimeMs: number,
  durationUs: number,
): number {
  if (!Number.isSafeInteger(lapUnits) || lapUnits <= 0 ||
      !Number.isSafeInteger(effectiveLapTimeMs) || effectiveLapTimeMs <= 0 ||
      !Number.isSafeInteger(durationUs) || durationUs < 0) {
    throw new Error("Invalid fixed-progress input");
  }
  return safeNumber(
    BigInt(lapUnits) * BigInt(DISTANCE_SCALE) * BigInt(durationUs) /
    (BigInt(effectiveLapTimeMs) * BigInt(MICROSECONDS_PER_MS)),
  );
}

/** First whole microsecond at which this boundary can be reached. */
export function microsecondsToBoundary(
  distanceSubunits: number,
  lapUnits: number,
  effectiveLapTimeMs: number,
): number {
  if (!Number.isSafeInteger(distanceSubunits) || distanceSubunits < 0 ||
      !Number.isSafeInteger(lapUnits) || lapUnits <= 0 ||
      !Number.isSafeInteger(effectiveLapTimeMs) || effectiveLapTimeMs <= 0) {
    throw new Error("Invalid boundary input");
  }
  const numerator = BigInt(distanceSubunits) * BigInt(effectiveLapTimeMs) * BigInt(MICROSECONDS_PER_MS);
  const denominator = BigInt(lapUnits) * BigInt(DISTANCE_SCALE);
  return safeNumber((numerator + denominator - BigInt(1)) / denominator);
}

/** The fixed scale never changes when a command changes the effective pace. */
export function advanceFixedProgress(
  currentSubunits: number,
  lapUnits: number,
  effectiveLapTimeMs: number,
  durationUs: number,
): number {
  if (!Number.isSafeInteger(currentSubunits) || currentSubunits < 0) {
    throw new Error("Invalid current distance");
  }
  const next = currentSubunits + distanceForDuration(lapUnits, effectiveLapTimeMs, durationUs);
  if (!Number.isSafeInteger(next)) throw new Error("Variable-pace distance exceeded the safe integer range");
  return next;
}
