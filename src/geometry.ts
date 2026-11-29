import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Brush, Evaluator, ADDITION } from 'three-bvh-csg';

/** Remove uv/normals, weld seams so the mesh is watertight, recompute normals. */
export function weld(g: THREE.BufferGeometry, tol = 1e-4): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  let out = new THREE.BufferGeometry();
  out.setAttribute('position', pos.clone());
  if (g.index) out.setIndex(g.index.clone());
  out = mergeVertices(out, tol);
  out.computeVertexNormals();
  return out;
}

/** Star-shaped closed surface: a sphere whose radius is a function of direction. */
export function radialGeometry(
  radius: (dir: THREE.Vector3) => number,
  wSeg = 96,
  hSeg = 64,
): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, wSeg, hSeg);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const d = v.clone().normalize();
    v.copy(d).multiplyScalar(radius(d));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  return weld(g);
}

/** Closed lathe around +Y (profile from bottom pole to top pole). */
export function latheGeometry(profile: THREE.Vector2[], segments = 48): THREE.BufferGeometry {
  return weld(new THREE.LatheGeometry(profile, segments));
}

/** Boolean union of several watertight geometries (build time only). */
export function unionAll(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const ev = new Evaluator();
  ev.attributes = ['position', 'normal'];
  ev.useGroups = false;
  let acc = new Brush(geos[0]);
  acc.updateMatrixWorld();
  for (let i = 1; i < geos.length; i++) {
    const b = new Brush(geos[i]);
    b.updateMatrixWorld();
    acc = ev.evaluate(acc, b, ADDITION) as Brush;
  }
  const g = acc.geometry;
  g.clearGroups();
  return g;
}

/** Deterministic PRNG */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** cheap JS value noise for geometry displacement */
export function noise3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 1.7 + y * 3.1) * Math.cos(y * 2.3 - z * 1.3) + Math.sin(z * 2.9 + x * 0.7) * 0.5;
  return s / 1.5;
}
