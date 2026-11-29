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
  const P = Math.floor(target / 3);
  return { target, P, Z: target - 2 * P };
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

/** Cubes = (a+1)(b+1)(c+1) × fill, 0 until the 3rd axis has been cut. */
export function cubesFor(n: number, plan: Plan, fill: number): number {
  const [a, b, c] = countsFor(n, plan);
  if (c === 0) return 0;
  return Math.round((a + 1) * (b + 1) * (c + 1) * fill);
}

export function formatCount(v: number, approx = false): string {
  const s = Math.round(v).toLocaleString('fr-FR').replace(/ | /g, ' ');
  return (approx ? '≈ ' : '') + s;
}

/**
 * Accelerating schedule of a run: number of cuts done after t seconds.
 * The X/Y grid phase accelerates exponentially, then the cubes phase.
 */
export class RunSchedule {
  readonly duration: number;
  private T1: number;
  private T2: number;
  private k: number;

  constructor(private plan: Plan, duration?: number) {
    this.duration = duration ?? 9 + 1.3 * Math.log(Math.max(plan.target, 10));
    this.T1 = this.duration * 0.58;
    this.T2 = this.duration - this.T1;
    // exponential growth whose initial rate is ~2.2 cuts/s
    const N = 2 * plan.P;
    const rate0 = 2.2;
    const f = (k: number) => (N * k) / ((Math.exp(k) - 1) * this.T1) - rate0;
    if (N === 0 || f(1e-3) <= 0) this.k = 0;
    else {
      let lo = 1e-3, hi = 40;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (f(mid) > 0) lo = mid;
        else hi = mid;
      }
      this.k = lo;
    }
  }

  cutsAt(t: number): number {
    const { P, Z } = this.plan;
    const N = 2 * P;
    if (t <= this.T1) {
      const u = t / this.T1;
      const v = this.k < 1e-3 ? u : (Math.exp(this.k * u) - 1) / (Math.exp(this.k) - 1);
      return Math.floor(N * v);
    }
    const u = Math.min(1, (t - this.T1) / this.T2);
    return Math.floor(N + Z * Math.pow(u, 1.1));
  }

  /** instantaneous rate, cuts/s */
  rateAt(t: number): number {
    return (this.cutsAt(t + 0.1) - this.cutsAt(t)) * 10;
  }
}
