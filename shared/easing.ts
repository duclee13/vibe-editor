/**
 * Exact Cubic-Bezier Easing Solver using Newton-Raphson with Bisection fallback.
 * Default curve for Vibe Editor kinetic lyrics: cubic-bezier(0.16, 1, 0.3, 1)
 */

export type CubicBezierTuple = [number, number, number, number];

export const DEFAULT_ENTRY_BEZIER: CubicBezierTuple = [0.16, 1, 0.3, 1];

function sampleCurve(a: number, b: number, c: number, t: number): number {
  return ((a * t + b) * t + c) * t;
}

function sampleCurveDerivative(a: number, b: number, c: number, t: number): number {
  return (3.0 * a * t + 2.0 * b) * t + c;
}

export function solveCubicBezier(
  progress: number,
  bezier: CubicBezierTuple = DEFAULT_ENTRY_BEZIER
): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;

  const [x1, y1, x2, y2] = bezier;
  if (x1 === y1 && x2 === y2) {
    return progress;
  }

  const cx = 3.0 * x1;
  const bx = 3.0 * (x2 - x1) - cx;
  const ax = 1.0 - cx - bx;

  const cy = 3.0 * y1;
  const by = 3.0 * (y2 - y1) - cy;
  const ay = 1.0 - cy - by;

  // Step 1: Newton-Raphson iterations
  let u = progress;
  for (let i = 0; i < 8; i++) {
    const currentX = sampleCurve(ax, bx, cx, u) - progress;
    if (Math.abs(currentX) < 1e-7) {
      return sampleCurve(ay, by, cy, u);
    }
    const derivative = sampleCurveDerivative(ax, bx, cx, u);
    if (Math.abs(derivative) < 1e-6) {
      break;
    }
    u -= currentX / derivative;
  }

  // Step 2: Guaranteed monotonic Bisection fallback if outside [0, 1] or steep slope
  let low = 0.0;
  let high = 1.0;
  u = Math.min(1, Math.max(0, u));

  for (let i = 0; i < 14; i++) {
    const currentX = sampleCurve(ax, bx, cx, u);
    if (Math.abs(currentX - progress) < 1e-7) {
      break;
    }
    if (progress > currentX) {
      low = u;
    } else {
      high = u;
    }
    u = 0.5 * (low + high);
  }

  return sampleCurve(ay, by, cy, u);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
