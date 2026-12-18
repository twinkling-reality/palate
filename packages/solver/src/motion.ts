import type { MotionCurve } from "@palate/ir";

export interface MotionKinematics {
  peakVelocity: number;
  peakAcceleration: number;
  hasOvershoot: boolean;
  isLinear: boolean;
  dampingRatio?: number;
  energyBand: "still" | "restrained" | "kinetic" | "expressive";
}

function cubicVal(u: number, p1: number, p2: number): number {
  const inv = 1 - u;
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
}

function cubicDeriv(u: number, p1: number, p2: number): number {
  const inv = 1 - u;
  return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2);
}

export function analyzeMotionCurve(curve: MotionCurve): MotionKinematics {
  if (curve.kind === "spring") {
    const zeta = curve.damping / (2 * Math.sqrt(curve.stiffness * curve.mass));
    const omegaN = Math.sqrt(curve.stiffness / curve.mass);
    const hasOvershoot = zeta < 0.98;
    const peakVelocity = Number((omegaN * Math.exp(-zeta * 0.6) * 0.25).toFixed(3));
    const peakAcceleration = Number((curve.stiffness / curve.mass / 30).toFixed(3));
    let energyBand: MotionKinematics["energyBand"] = "restrained";
    if (zeta < 0.45) {
      energyBand = "expressive";
    } else if (zeta < 0.78 || omegaN > 18) {
      energyBand = "kinetic";
    }
    return {
      peakVelocity,
      peakAcceleration,
      hasOvershoot,
      isLinear: false,
      dampingRatio: Number(zeta.toFixed(4)),
      energyBand
    };
  }

  const [x1, y1, x2, y2] = curve.value;
  const isLinear =
    Math.abs(x1 - y1) < 0.02 &&
    Math.abs(x2 - y2) < 0.02 &&
    Math.abs(x1) <= 0.05 &&
    Math.abs(x2 - 1) <= 0.05;

  const steps = 64;
  let peakVelocity = 0;
  let peakAcceleration = 0;
  let hasOvershoot = false;
  let prevV = 0;

  for (let i = 1; i < steps; i++) {
    const u = i / steps;
    const y = cubicVal(u, y1, y2);
    if (y > 1.005 || y < -0.005) {
      hasOvershoot = true;
    }
    const dx = Math.max(1e-4, cubicDeriv(u, x1, x2));
    const dy = cubicDeriv(u, y1, y2);
    const v = Math.abs(dy / dx);
    if (v > peakVelocity) peakVelocity = v;
    const a = Math.abs(v - prevV) * steps;
    if (i > 1 && a > peakAcceleration) peakAcceleration = a;
    prevV = v;
  }

  let energyBand: MotionKinematics["energyBand"] = "restrained";
  if (hasOvershoot || peakVelocity > 6.5) {
    energyBand = "expressive";
  } else if (peakVelocity > 3.2) {
    energyBand = "kinetic";
  } else if (peakVelocity < 1.15) {
    energyBand = "still";
  }

  return {
    peakVelocity: Number(peakVelocity.toFixed(3)),
    peakAcceleration: Number(peakAcceleration.toFixed(3)),
    hasOvershoot,
    isLinear,
    energyBand
  };
}
