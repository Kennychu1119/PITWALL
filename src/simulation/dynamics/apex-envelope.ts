// SPDX-License-Identifier: MIT
// Copyright (c) 2026 BridgeMind
// Adapted from src/ai/VehicleModel.ts at e5292b85c9a8773fd2a5e2b55df570d5da963488.
// The upstream MIT notice is in APEX-FORMULA-LICENSE.txt beside this file.

const GRAVITY = 9.81;
const V_REF = 250 / 3.6;
const LAT_DF = 2.4 / (V_REF * V_REF);
const LAT_LOW = 1.45;
const LAT_CAP = 3.9;
const BRAKE_DF = 2.1 / (V_REF * V_REF);
const BRAKE_LOW = 1.7;
const BRAKE_CAP = 3.8;
const DRAG = 0.00108;
const POWER_OVER_MASS = 760;
const TRACTION_G = 1.0;

export const APEX_TOP_SPEED_MPS = 93.5;

/** Scalar acceleration bounds, in SI units. */
export const lateralAccel = (v: number, grip: number): number =>
  GRAVITY * grip * Math.min(LAT_CAP, LAT_LOW + LAT_DF * v * v);
export const brakeAccel = (v: number, grip: number): number =>
  GRAVITY * grip * Math.min(BRAKE_CAP, BRAKE_LOW + BRAKE_DF * v * v);
export const dragAccel = (v: number): number => DRAG * v * v;

/** Preserve net coasting drag and apply vehicle-specific power and drag. */
export function driveAccel(v: number, grip: number, throttle: number, powerScale: number, dragScale: number): number {
  const power = (throttle * powerScale * POWER_OVER_MASS) / Math.max(v, 8);
  const traction = GRAVITY * TRACTION_G * grip * throttle;
  return Math.min(power, traction) - dragAccel(v) * dragScale;
}

/** Speed at the intersection of v²·curvature and the lateral force envelope. */
export function cornerSpeed(k: number, grip: number, topSpeed = APEX_TOP_SPEED_MPS): number {
  k = Math.abs(k);
  if (k < 1e-5) return topSpeed;
  const denominator = k - GRAVITY * grip * LAT_DF;
  const vDownforce = denominator > 1e-6 ? Math.sqrt((LAT_LOW * GRAVITY * grip) / denominator) : topSpeed;
  const vCap = Math.sqrt((LAT_CAP * GRAVITY * grip) / k);
  return Math.min(vDownforce, vCap, topSpeed);
}
