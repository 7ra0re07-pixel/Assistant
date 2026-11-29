import * as THREE from 'three';

/**
 * Exact split of a closed triangle mesh by the plane x = x0, with capped
 * (watertight) results. Much faster than a generic CSG for this case: triangles
 * are classified by the sign of x - x0, crossing triangles are clipped, and the
 * cross-section loops are triangulated to close each half.
 *
 * Geometry convention: non-indexed, `position` + `normal`, group 0 = outer
 * skin (material 0), group 1 = cut faces (material 1).
 */

export function toSplittable(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = g.index ? g.toNonIndexed() : g.clone();
  if (!ni.getAttribute('normal')) ni.computeVertexNormals();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', ni.getAttribute('position'));
  out.setAttribute('normal', ni.getAttribute('normal'));
  out.addGroup(0, ni.getAttribute('position').count, 0);
  return out;
}

class Builder {
  pos: number[][] = [[], []];
  nor: number[][] = [[], []];
  tri(m: number, a: number[], b: number[], c: number[], na: number[], nb: number[], nc: number[]) {
    this.pos[m].push(...a, ...b, ...c);
    this.nor[m].push(...na, ...nb, ...nc);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(this.pos[0].length + this.pos[1].length);
    const n = new Float32Array(p.length);
    p.set(this.pos[0]);
    p.set(this.pos[1], this.pos[0].length);
    n.set(this.nor[0]);
    n.set(this.nor[1], this.nor[0].length);
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    const c0 = this.pos[0].length / 3;
    const c1 = this.pos[1].length / 3;
    if (c0) g.addGroup(0, c0, 0);
    if (c1) g.addGroup(c0, c1, 1);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
  get count() {
    return (this.pos[0].length + this.pos[1].length) / 9;
  }
}

const key = (y: number, z: number) => `${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;

export function splitX(geo: THREE.BufferGeometry, x0: number): [THREE.BufferGeometry, THREE.BufferGeometry] | null {
  const P = geo.getAttribute('position').array as ArrayLike<number>;
  const N = geo.getAttribute('normal').array as ArrayLike<number>;
  const L = new Builder();
  const R = new Builder();
  const segs: [number, number, number, number][] = []; // y1 z1 y2 z2

  const groups = geo.groups.length ? geo.groups : [{ start: 0, count: P.length / 3, materialIndex: 0 }];
  const v = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const nv = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const d = [0, 0, 0];

  // edge/plane intersection, computed from sorted endpoints so shared edges match bit for bit
  const cut = (a: number[], b: number[], na: number[], nb: number[]): [number[], number[]] => {
    let A = a, B = b, NA = na, NB = nb;
    if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) {
      A = b; B = a; NA = nb; NB = na;
    }
    const t = (x0 - A[0]) / (B[0] - A[0]);
    const p = [x0, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
    const n = [NA[0] + (NB[0] - NA[0]) * t, NA[1] + (NB[1] - NA[1]) * t, NA[2] + (NB[2] - NA[2]) * t];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [p, [n[0] / l, n[1] / l, n[2] / l]];
  };

  for (const grp of groups) {
    const m = grp.materialIndex ?? 0;
    for (let i = grp.start; i < grp.start + grp.count; i += 3) {
      let pos = 0, neg = 0;
      for (let k = 0; k < 3; k++) {
        const o = (i + k) * 3;
        v[k] = [P[o], P[o + 1], P[o + 2]];
        nv[k] = [N[o], N[o + 1], N[o + 2]];
        d[k] = P[o] - x0;
        if (d[k] === 0) d[k] = 1e-9; // vertices on the plane go right
        if (d[k] > 0) pos++;
        else neg++;
      }
      if (!neg) { R.tri(m, v[0], v[1], v[2], nv[0], nv[1], nv[2]); continue; }
      if (!pos) { L.tri(m, v[0], v[1], v[2], nv[0], nv[1], nv[2]); continue; }
      // the lone vertex is the one whose side differs from the other two
      const lone = (d[0] > 0) === (d[1] > 0) ? 2 : (d[0] > 0) === (d[2] > 0) ? 1 : 0;
      const a = lone, b = (lone + 1) % 3, c = (lone + 2) % 3; // keeps winding a→b→c
      const [pab, nab] = cut(v[a], v[b], nv[a], nv[b]);
      const [pac, nac] = cut(v[a], v[c], nv[a], nv[c]);
      const loneSide = d[a] > 0 ? R : L;
      const pairSide = d[a] > 0 ? L : R;
      loneSide.tri(m, v[a], pab, pac, nv[a], nab, nac);
      pairSide.tri(m, pab, v[b], v[c], nab, nv[b], nv[c]);
      pairSide.tri(m, pab, v[c], pac, nab, nv[c], nac);
      segs.push([pab[1], pab[2], pac[1], pac[2]]);
    }
  }
  if (!L.count || !R.count || !segs.length) return null;

  // ---- chain segments into closed loops
  const adj = new Map<string, { y: number; z: number; next: string[] }>();
  for (const [y1, z1, y2, z2] of segs) {
    const k1 = key(y1, z1), k2 = key(y2, z2);
    if (k1 === k2) continue;
    if (!adj.has(k1)) adj.set(k1, { y: y1, z: z1, next: [] });
    if (!adj.has(k2)) adj.set(k2, { y: y2, z: z2, next: [] });
    adj.get(k1)!.next.push(k2);
    adj.get(k2)!.next.push(k1);
  }
  const used = new Set<string>();
  const loops: THREE.Vector2[][] = [];
  for (const start of adj.keys()) {
    if (used.has(start)) continue;
    const loop: THREE.Vector2[] = [];
    let prev = '', cur = start;
    while (cur && !used.has(cur)) {
      used.add(cur);
      const node = adj.get(cur)!;
      loop.push(new THREE.Vector2(node.y, node.z));
      const nxt = node.next.find((k) => k !== prev && !used.has(k)) ?? '';
      prev = cur;
      cur = nxt;
    }
    if (loop.length >= 3) loops.push(loop);
  }

  // ---- outer contours vs holes (a loop inside an odd number of others is a hole)
  const area = (l: THREE.Vector2[]) => THREE.ShapeUtils.area(l);
  const inside = (p: THREE.Vector2, poly: THREE.Vector2[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const depth = loops.map((l, i) => loops.reduce((acc, o, j) => (j !== i && inside(l[0], o) ? acc + 1 : acc), 0));
  for (let i = 0; i < loops.length; i++) {
    if (depth[i] % 2 === 1) continue;
    const contour = area(loops[i]) < 0 ? loops[i].slice().reverse() : loops[i];
    const holes = loops
      .filter((h, j) => depth[j] === depth[i] + 1 && inside(h[0], loops[i]))
      .map((h) => (area(h) > 0 ? h.slice().reverse() : h));
    let faces: number[][];
    try {
      faces = THREE.ShapeUtils.triangulateShape(contour, holes);
    } catch {
      continue;
    }
    const all = contour.concat(...holes);
    for (const [ia, ib, ic] of faces) {
      const A = [x0, all[ia].x, all[ia].y], B = [x0, all[ib].x, all[ib].y], C = [x0, all[ic].x, all[ic].y];
      // winding: normal x component of (B-A)x(C-A)
      const nx = (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]);
      const posFirst = nx > 0;
      // left half cap faces +X, right half cap faces -X
      if (posFirst) {
        L.tri(1, A, B, C, [1, 0, 0], [1, 0, 0], [1, 0, 0]);
        R.tri(1, A, C, B, [-1, 0, 0], [-1, 0, 0], [-1, 0, 0]);
      } else {
        L.tri(1, A, C, B, [1, 0, 0], [1, 0, 0], [1, 0, 0]);
        R.tri(1, A, B, C, [-1, 0, 0], [-1, 0, 0], [-1, 0, 0]);
      }
    }
  }
  return [L.build(), R.build()];
}
