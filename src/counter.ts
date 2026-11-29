import type { CutAxis } from './cleaver';

/** Cut order: X, Z, then Y (3rd axis). */
export const AXIS_ORDER: CutAxis[] = [0, 2, 1];

/** number of cuts per axis [x, y, z] after `n` cuts */
export function countsFor(n: number): [number, number, number] {
  const c: [number, number, number] = [0, 0, 0];
  const full = Math.floor(n / 3);
  const rem = n % 3;
  for (let i = 0; i < 3; i++) c[AXIS_ORDER[i]] = full + (i < rem ? 1 : 0);
  return c;
}

/** Cubes = (a+1)(b+1)(c+1) × fill, 0 until the 3rd axis has been cut. */
export function cubesFor(n: number, fill: number): number {
  const [a, b, c] = countsFor(n); // c[1] = Y = third axis
  if (b === 0) return 0;
  return Math.round((a + 1) * (b + 1) * (c + 1) * fill);
}

export function formatCount(v: number, approx = false): string {
  const s = Math.round(v).toLocaleString('fr-FR').replace(/ | /g, ' ');
  return (approx ? '≈ ' : '') + s;
}

/** van der Corput sequence (base 2): evenly spread cut positions */
export function vdc(k: number): number {
  let v = 0, denom = 1;
  let n = k;
  while (n > 0) {
    denom *= 2;
    v += (n % 2) / denom;
    n = Math.floor(n / 2);
  }
  return v;
}
