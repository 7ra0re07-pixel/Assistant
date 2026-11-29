import type { CutAxis } from './cleaver';

/**
 * A run goes to a target number of cuts, like in the videos:
 *  - the first 2/3 alternate X and Y cuts: a regular grid of grooves, 0 cubes;
 *  - the last 1/3 cut the third axis (Z) layer by layer, which releases cubes.
 * Beyond the target, cuts keep going round-robin on the 3 axes.
 */
export interface Plan {
  target: number;
  /** cuts per axis on X and Y */
  P: number;
  /** cuts on the third axis */
  Z: number;
}

export function makePlan(target: number): Plan {
  // measured on the video: the cube phase starts at 2·⌈N/3⌉ (667 → 0 cubes for 1 000)
  const P = Math.ceil(target / 3);
  return { target, P, Z: Math.max(1, target - 2 * P) };
}

/** axis of the n-th cut (1-based) */
export function axisOf(n: number, plan: Plan): CutAxis {
  if (n <= 2 * plan.P) return n % 2 === 1 ? 0 : 1;
  if (n <= plan.target) return 2;
  return ((n - plan.target - 1) % 3) as CutAxis;
}

/** number of cuts per axis [x, y, z] after `n` cuts */
export function countsFor(n: number, plan: Plan): [number, number, number] {
  const { P, Z, target } = plan;
  if (n <= 2 * P) return [Math.ceil(n / 2), Math.floor(n / 2), 0];
  if (n <= target) return [P, P, n - 2 * P];
  const e = n - target;
  return [P + Math.floor((e + 2) / 3), P + Math.floor((e + 1) / 3), Z + Math.floor(e / 3)];
}

/**
 * Cubes counter, as in the videos:
 *  - 0 while the third axis has not been cut;
 *  - during the third-axis phase, the cubes that have actually fallen so far:
 *    (a+1)(b+1)(Z+1) × fill × (fraction of the food volume already released);
 *  - at the end of the run (and beyond) it equals (a+1)(b+1)(c+1) × fill.
 */
export function cubesFor(n: number, plan: Plan, fill: number, released = 1): number {
  const [a, b, c] = countsFor(n, plan);
  if (c === 0) return 0;
  if (n < plan.target) return Math.round((a + 1) * (b + 1) * (plan.Z + 1) * fill * released);
  return Math.round((a + 1) * (b + 1) * (c + 1) * fill);
}

/** above this value the counter shows "≈" and rounds to the thousand (like the videos) */
export const APPROX_FROM = 20000;

export function formatCount(v: number): string {
  const approx = v >= APPROX_FROM;
  const r = approx ? Math.round(v / 1000) * 1000 : Math.round(v);
  const s = r.toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
  return (approx ? '≈ ' : '') + s;
}

/** Auto mode: a series of ever longer runs, like the videos (exponential up to 10 000). */
export const AUTO_TARGETS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];

/**
 * Timing of a run, fitted on the reference video:
 *  - grid phase (2/3 of the cuts): ~6 s for 100 cuts, ~9 s for 1 000, never
 *    faster than ~3 cuts/s for short runs (every swing is visible);
 *  - cube phase (1/3): ~6 s, at most ~4 cuts/s for short runs.
 * Steady pace inside each phase.
 */
export class RunSchedule {
  readonly T1: number;
  readonly T2: number;
  constructor(private plan: Plan) {
    const N = 2 * plan.P;
    const short = plan.target <= 60;
    this.T1 = short ? Math.max(N / 3.1, 2) : Math.max(5.5, 6 + 0.9 * Math.log2(plan.target / 100));
    this.T2 = short ? Math.max(plan.Z / 4.2, 2) : 6 + 0.4 * Math.max(0, Math.log2(plan.target / 500));
  }

  get duration() {
    return this.T1 + this.T2;
  }

  cutsAt(t: number): number {
    const { P, Z } = this.plan;
    const N = 2 * P;
    if (t <= this.T1) return Math.floor(N * (t / this.T1));
    return Math.min(N + Z, Math.floor(N + Z * Math.min(1, (t - this.T1) / this.T2)));
  }

  /** current pace, cuts/s */
  rateAt(t: number): number {
    return t <= this.T1 ? (2 * this.plan.P) / this.T1 : this.plan.Z / this.T2;
  }
}
