import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MeshBVH } from 'three-mesh-bvh';
import { mulberry32 } from '../geometry';

/** Uniform-ish samples inside a closed mesh (food-local coordinates). */
export function sampleInside(geometry: THREE.BufferGeometry, count: number, seed = 1): THREE.Vector3[] {
  const g = geometry.clone();
  const bvh = new MeshBVH(g);
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  const rnd = mulberry32(seed);
  const ray = new THREE.Ray();
  const out: THREE.Vector3[] = [];
  const dirs = [new THREE.Vector3(1, 0.0013, 0.0021).normalize(), new THREE.Vector3(-0.002, 1, 0.0017).normalize()];
  let guard = 0;
  while (out.length < count && guard++ < count * 12) {
    const p = new THREE.Vector3(bb.min.x + rnd() * size.x, bb.min.y + rnd() * size.y, bb.min.z + rnd() * size.z);
    let inside = 0;
    for (const d of dirs) {
      ray.set(p, d);
      const hits = bvh.raycast(ray, THREE.DoubleSide);
      if (hits.length % 2 === 1) inside++;
    }
    if (inside === 2) out.push(p);
  }
  g.dispose();
  return out;
}

const PILE_R = 1.2;

/**
 * Beyond the CSG budget the food is rendered as an InstancedMesh of small cubes
 * coloured by the same volumetric interior shader (aOrigin attribute), which
 * then collapse into a heap and finally into a glossy purée.
 */
export class DiceFood {
  mesh: THREE.InstancedMesh;
  mash: THREE.Mesh;
  private origins: THREE.Vector3[];
  private rest: THREE.Vector3[] = [];
  private pile: THREE.Vector3[] = [];
  private rot: THREE.Quaternion[] = [];
  private hashes: Float32Array;
  private aSize: THREE.InstancedBufferAttribute;
  private progress = 0; // smoothed heap progress
  private mashK = 0;
  private jiggle = 0;
  private jiggleX = 0;
  private size = new THREE.Vector3(0.1, 0.1, 0.1);
  private targetP = 0;
  private targetM = 0;
  private visibleCount = 0;
  private pileH: number;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private qi = new THREE.Quaternion();

  constructor(
    private scene: THREE.Scene,
    geometry: THREE.BufferGeometry,
    private restMatrix: THREE.Matrix4,
    private cap: number,
    diceMat: THREE.Material,
    mashMat: THREE.Material,
    private extent: THREE.Vector3,
    private foodVolume: number,
  ) {
    this.origins = sampleInside(geometry, cap, 11);
    this.cap = this.origins.length;
    const rnd = mulberry32(5);
    this.hashes = new Float32Array(this.cap);
    this.pileH = THREE.MathUtils.clamp((2 * foodVolume) / (Math.PI * PILE_R * PILE_R), 0.12, 0.55);
    // heap targets, lowest first so the heap builds up
    const pileTargets: THREE.Vector3[] = [];
    for (let i = 0; i < this.cap; i++) {
      const r = PILE_R * Math.sqrt(rnd());
      const th = rnd() * Math.PI * 2;
      const hmax = this.pileH * (1 - (r / PILE_R) ** 2);
      pileTargets.push(new THREE.Vector3(Math.cos(th) * r, Math.pow(rnd(), 0.8) * hmax, Math.sin(th) * r * 0.85));
    }
    for (let i = 0; i < this.cap; i++) {
      const o = this.origins[i];
      const w = o.clone().applyMatrix4(restMatrix);
      // slight explosion from the centre, like separated slices
      w.x *= 1.08;
      w.z *= 1.08;
      this.rest.push(w);
      // match pile target by polar angle so dice travel short distances
      this.pile.push(pileTargets[i]);
      this.hashes[i] = rnd();
      this.rot.push(new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28)));
    }
    // sort pile targets so each die goes to the nearest-angle target (keeps colours coherent)
    const idx = [...Array(this.cap).keys()];
    const ang = (v: THREE.Vector3) => Math.atan2(v.z, v.x);
    const restOrder = [...idx].sort((a, b) => ang(this.rest[a]) - ang(this.rest[b]));
    const pileOrder = [...idx].sort((a, b) => ang(pileTargets[a]) - ang(pileTargets[b]));
    for (let k = 0; k < this.cap; k++) this.pile[restOrder[k]] = pileTargets[pileOrder[k]];

    const box = new RoundedBoxGeometry(1, 1, 1, 1, 0.12);
    box.deleteAttribute('uv');
    const ori = new Float32Array(this.cap * 3);
    this.origins.forEach((o, i) => o.toArray(ori, i * 3));
    box.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(ori, 3));
    this.aSize = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3);
    box.setAttribute('aSize', this.aSize);
    this.mesh = new THREE.InstancedMesh(box, diceMat, this.cap);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);

    // purée mound
    const mg = new THREE.SphereGeometry(1, 96, 32, 0, Math.PI * 2, 0, Math.PI / 2);
    const p = mg.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = Math.sin(x * 9.1 + z * 3.3) * 0.04 + Math.sin(z * 11.7 - x * 5.1 + y * 7) * 0.035 + Math.sin(x * 23 + z * 19) * 0.012;
      const k = 1 + n;
      p.setXYZ(i, x * k, Math.max(0, y * (1 + n * 2)), z * k);
    }
    mg.computeVertexNormals();
    this.mash = new THREE.Mesh(mg, mashMat);
    this.mash.castShadow = true;
    this.mash.receiveShadow = true;
    this.mash.visible = false;
    scene.add(this.mash);
  }

  /** Update targets from the number of cuts per axis. */
  setCuts(total: number, counts: [number, number, number], realCubes: number) {
    const ext = this.extent;
    const cell = new THREE.Vector3(
      (ext.x * 2) / (counts[0] + 1),
      (ext.y * 2) / (counts[1] + 1),
      (ext.z * 2) / (counts[2] + 1),
    );
    const n = Math.min(this.cap, Math.max(1, Math.round(realCubes)));
    const minVis = Math.cbrt(this.foodVolume / this.cap) * 0.85;
    this.size.set(Math.max(cell.x, minVis), Math.max(cell.y, minVis), Math.max(cell.z, minVis));
    // cubes that would overflow the volume: cap size so dice don't overlap too much
    const maxS = Math.cbrt(this.foodVolume / n) * 1.05;
    this.size.min(new THREE.Vector3(maxS * 1.6, maxS * 1.6, maxS * 1.6));
    this.visibleCount = n;
    const lt = Math.log(Math.max(total, 1));
    this.targetP = THREE.MathUtils.clamp((lt - Math.log(200)) / (Math.log(2500) - Math.log(200)), 0, 1);
    this.targetM = THREE.MathUtils.clamp((lt - Math.log(2500)) / (Math.log(10000) - Math.log(2500)), 0, 1);
    for (let i = 0; i < this.cap; i++) this.size.toArray(this.aSize.array as Float32Array, i * 3);
    this.aSize.needsUpdate = true;
  }

  chop(x: number, strength = 1) {
    this.jiggle = Math.min(1.5, this.jiggle + 0.6 * strength);
    this.jiggleX = x;
  }

  /** instant jump (shortcuts) */
  snap() {
    this.progress = this.targetP;
    this.mashK = this.targetM;
  }

  update(dt: number) {
    this.progress += (this.targetP - this.progress) * Math.min(1, dt * 3);
    this.mashK += (this.targetM - this.mashK) * Math.min(1, dt * 2);
    this.jiggle = Math.max(0, this.jiggle - dt * 5);
    const P = this.progress;
    const M = this.mashK;
    const n = this.visibleCount;
    this.mesh.count = M > 0.995 ? 0 : n;
    const t = performance.now() * 0.001;
    for (let i = 0; i < n; i++) {
      const h = this.hashes[i];
      const pi = THREE.MathUtils.smoothstep(P * 1.5 - h * 0.5, 0, 1);
      const r = this.rest[i];
      const pl = this.pile[i];
      this.v.lerpVectors(r, pl, pi);
      // drop to the board while travelling
      this.v.y = THREE.MathUtils.lerp(r.y, pl.y + this.size.y * 0.5, pi);
      // hop under the cleaver
      const near = Math.exp(-((this.v.x - this.jiggleX) ** 2) * 6);
      this.v.y += this.jiggle * near * (0.04 + 0.08 * h) * Math.abs(Math.sin(t * 40 + h * 30));
      // sink into the purée
      this.v.y *= 1 - M * 0.55;
      this.qi.identity().slerp(this.rot[i], pi * 0.85);
      const shrink = 1 - M * 0.9 * (0.6 + 0.4 * h);
      this.s.copy(this.size).multiplyScalar(shrink * 0.94);
      this.m4.compose(this.v, this.qi, this.s);
      this.mesh.setMatrixAt(i, this.m4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mash.visible = M > 0.005;
    if (this.mash.visible) {
      const k = THREE.MathUtils.smoothstep(M, 0, 1);
      const breathe = 1 + this.jiggle * 0.015;
      this.mash.scale.set(PILE_R * (0.55 + 0.5 * k) * breathe, this.pileH * (0.25 + 0.95 * k) / breathe, PILE_R * 0.85 * (0.55 + 0.5 * k) * breathe);
    }
  }

  dispose() {
    this.scene.remove(this.mesh, this.mash);
    this.mesh.geometry.dispose();
    this.mash.geometry.dispose();
    this.mesh.dispose();
  }
}
