import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MeshBVH } from 'three-mesh-bvh';
import { BOARD } from '../stage';
import { mulberry32 } from '../geometry';

/** Column map of the food: for each (x, y) column, the z intervals that are inside. */
export class Occupancy {
  readonly nx = 80;
  readonly ny = 56;
  private iv: Float32Array[] = [];
  constructor(geometry: THREE.BufferGeometry, readonly bb: THREE.Box3) {
    const g = geometry.clone();
    const bvh = new MeshBVH(g);
    const ray = new THREE.Ray();
    const size = bb.getSize(new THREE.Vector3());
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const x = bb.min.x + ((i + 0.5) / this.nx) * size.x;
        const y = bb.min.y + ((j + 0.5) / this.ny) * size.y;
        ray.origin.set(x + 1e-4, y + 1.3e-4, bb.min.z - 1);
        ray.direction.set(0, 0, 1);
        const zs = bvh
          .raycast(ray, THREE.DoubleSide)
          .map((h) => h.point.z)
          .sort((a, b) => a - b);
        const out: number[] = [];
        for (let k = 0; k + 1 < zs.length; k += 2) out.push(zs[k], zs[k + 1]);
        this.iv.push(new Float32Array(out));
      }
    }
    g.dispose();
  }
  column(x: number, y: number): Float32Array | null {
    const s = this.bb;
    const i = Math.floor(((x - s.min.x) / (s.max.x - s.min.x)) * this.nx);
    const j = Math.floor(((y - s.min.y) / (s.max.y - s.min.y)) * this.ny);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return null;
    return this.iv[j * this.nx + i];
  }
  inside(x: number, y: number, z: number): boolean {
    const c = this.column(x, y);
    if (!c) return false;
    for (let k = 0; k < c.length; k += 2) if (z >= c[k] && z <= c[k + 1]) return true;
    return false;
  }
  /** volume profile along z: cumulative fraction of the food in front of z */
  private profile: Float32Array | null = null;
  private readonly bins = 256;
  fractionInFront(z: number): number {
    const bb = this.bb;
    if (!this.profile) {
      const area = new Float64Array(this.bins);
      const dz = (bb.max.z - bb.min.z) / this.bins;
      for (const c of this.iv)
        for (let k = 0; k < c.length; k += 2) {
          const b0 = Math.max(0, Math.floor((c[k] - bb.min.z) / dz));
          const b1 = Math.min(this.bins - 1, Math.floor((c[k + 1] - bb.min.z) / dz));
          for (let b = b0; b <= b1; b++) {
            const lo = bb.min.z + b * dz, hi = lo + dz;
            area[b] += Math.max(0, Math.min(hi, c[k + 1]) - Math.max(lo, c[k]));
          }
        }
      // cumulative from the front (max z) backwards
      this.profile = new Float32Array(this.bins + 1);
      let acc = 0;
      for (let b = this.bins - 1; b >= 0; b--) {
        acc += area[b];
        this.profile[b] = acc;
      }
      for (let b = 0; b <= this.bins; b++) this.profile[b] /= acc || 1;
    }
    const u = ((z - bb.min.z) / (bb.max.z - bb.min.z)) * this.bins;
    if (u <= 0) return 1;
    if (u >= this.bins) return 0;
    const b = Math.floor(u), f = u - b;
    return this.profile[b] * (1 - f) + this.profile[b + 1] * f;
  }
  /** does the food cover the board at (x, z)? (any y) */
  footprint(x: number, z: number): boolean {
    for (let j = 0; j < this.ny; j += 2) {
      const y = this.bb.min.y + ((j + 0.5) / this.ny) * (this.bb.max.y - this.bb.min.y);
      if (this.inside(x, y, z)) return true;
    }
    return false;
  }
}

interface Falling {
  idx: number; // instance index
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Quaternion;
  spin: THREE.Vector3;
  size: THREE.Vector3;
  delay: number;
  vol: number; // volume carried into the heightfield (powder grains)
  grain: boolean;
}

const CELL = 0.022; // heightfield resolution
const NB8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

/**
 * Cubes released by the cuts on the third axis. They fall from the removed
 * layer and pile up on the board. Coarse cuts keep every cube as an instance;
 * fine cuts send grains that melt into a heap surface (heightfield), which
 * looks like the "powder" dome of the videos.
 */
export class DicePile {
  root = new THREE.Group(); // board frame, y = 0 on the board
  private occ: Occupancy;
  private dice: THREE.InstancedMesh;
  private grains: THREE.InstancedMesh;
  private pile: THREE.Mesh;
  private diceOrigin: THREE.InstancedBufferAttribute;
  private diceSize: THREE.InstancedBufferAttribute;
  private grainOrigin: THREE.InstancedBufferAttribute;
  private grainSize: THREE.InstancedBufferAttribute;
  private falling: Falling[] = [];
  private objects: { obj: THREE.Object3D; vel: THREE.Vector3 }[] = [];
  private nx: number;
  private nz: number;
  private h: Float32Array;
  private blocked: Uint8Array;
  private pileDirty = false;
  private pileTimer = 0;
  private nextGrain = 0;
  private rnd = mulberry32(3);
  private m4 = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private firstActive = 0;
  private minI = 1e9;
  private maxI = -1;
  private minK = 1e9;
  private maxK = -1;
  private relaxFrames = 0;
  /** max height difference between neighbour cells, in cells (≈ angle of repose) */
  private repose = 1.15;
  /** true when every cube is shown individually */
  coarse = true;

  constructor(
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    private bb: THREE.Box3,
    private lift: number,
    diceMat: THREE.Material,
    pileMat: THREE.Material,
    private capacity: number,
  ) {
    parent.add(this.root);
    this.occ = new Occupancy(geometry, bb);

    const box = new RoundedBoxGeometry(1, 1, 1, 1, 0.12);
    box.deleteAttribute('uv');
    const mk = (n: number) => {
      const g = box.clone();
      const o = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      const s = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      g.setAttribute('aOrigin', o);
      g.setAttribute('aSize', s);
      const m = new THREE.InstancedMesh(g, diceMat, n);
      m.count = 0;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.root.add(m);
      return { m, o, s };
    };
    const d = mk(capacity);
    this.dice = d.m;
    this.diceOrigin = d.o;
    this.diceSize = d.s;
    const gr = mk(1500);
    this.grains = gr.m;
    this.grainOrigin = gr.o;
    this.grainSize = gr.s;
    this.grains.count = 1500;
    for (let i = 0; i < 1500; i++) this.grains.setMatrixAt(i, this.m4.makeScale(0, 0, 0));

    // heap surface
    this.nx = Math.round(BOARD.w / CELL);
    this.nz = Math.round(BOARD.d / CELL);
    this.h = new Float32Array(this.nx * this.nz);
    this.blocked = new Uint8Array(this.nx * this.nz);
    const pg = new THREE.PlaneGeometry(BOARD.w, BOARD.d, this.nx - 1, this.nz - 1);
    pg.rotateX(-Math.PI / 2);
    pg.deleteAttribute('uv');
    const p = pg.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, -0.01);
    this.pile = new THREE.Mesh(pg, pileMat);
    this.pile.receiveShadow = true;
    this.pile.castShadow = true;
    this.pile.visible = false;
    this.root.add(this.pile);
  }

  // ------------------------------------------------------------ heightfield
  private cellOf(x: number, z: number) {
    const i = Math.floor((x + BOARD.w / 2) / CELL);
    const k = Math.floor((z + BOARD.d / 2) / CELL);
    if (i < 0 || k < 0 || i >= this.nx || k >= this.nz) return -1;
    return k * this.nx + i;
  }
  private height(x: number, z: number, r = 0): number {
    let m = 0;
    const n = Math.max(0, Math.round(r / CELL));
    for (let dk = -n; dk <= n; dk++)
      for (let di = -n; di <= n; di++) {
        const c = this.cellOf(x + di * CELL, z + dk * CELL);
        if (c >= 0) m = Math.max(m, this.h[c] + (this.blocked[c] ? 10 : 0));
      }
    return m;
  }

  /** mark the board under the remaining food so the heap does not slide into it */
  updateBlocked(zCut: number) {
    for (let k = 0; k < this.nz; k++) {
      const z = -BOARD.d / 2 + (k + 0.5) * CELL;
      if (z < zCut - 0.02) continue; // still blocked
      for (let i = 0; i < this.nx; i++) this.blocked[k * this.nx + i] = 0;
    }
  }
  initBlocked() {
    for (let k = 0; k < this.nz; k++) {
      const z = -BOARD.d / 2 + (k + 0.5) * CELL;
      for (let i = 0; i < this.nx; i++) {
        const x = -BOARD.w / 2 + (i + 0.5) * CELL;
        this.blocked[k * this.nx + i] = this.occ.footprint(x, z) ? 1 : 0;
      }
    }
  }

  private addVolume(x: number, z: number, vol: number): number {
    let c = this.cellOf(x, z);
    if (c < 0) return -1;
    // roll downhill a little before settling
    for (let it = 0; it < 12; it++) {
      const i = c % this.nx, k = (c / this.nx) | 0;
      let best = c, bh = this.h[c] - CELL * 0.5;
      for (const [di, dk] of NB8) {
        const ii = i + di, kk = k + dk;
        if (ii < 0 || kk < 0 || ii >= this.nx || kk >= this.nz) continue;
        const n = kk * this.nx + ii;
        if (!this.blocked[n] && this.h[n] < bh) {
          best = n;
          bh = this.h[n];
        }
      }
      if (best === c) break;
      c = best;
    }
    // deposit on a small disc so a single grain never makes a spike
    const ci = c % this.nx, ck = (c / this.nx) | 0;
    const r = Math.min(8, Math.max(1, Math.ceil(Math.sqrt(vol / (Math.PI * 0.003)) / CELL)));
    let wsum = 0;
    for (let dk = -r; dk <= r; dk++)
      for (let di = -r; di <= r; di++) {
        const d2 = (di * di + dk * dk) / (r * r);
        if (d2 > 1) continue;
        const ii = ci + di, kk = ck + dk;
        if (ii < 0 || kk < 0 || ii >= this.nx || kk >= this.nz || this.blocked[kk * this.nx + ii]) continue;
        wsum += 1 - d2 * 0.7;
      }
    if (wsum <= 0) return c;
    const per = vol / (CELL * CELL) / wsum;
    for (let dk = -r; dk <= r; dk++)
      for (let di = -r; di <= r; di++) {
        const d2 = (di * di + dk * dk) / (r * r);
        if (d2 > 1) continue;
        const ii = ci + di, kk = ck + dk;
        if (ii < 0 || kk < 0 || ii >= this.nx || kk >= this.nz) continue;
        const n = kk * this.nx + ii;
        if (this.blocked[n]) continue;
        this.h[n] += per * (1 - d2 * 0.7);
      }
    this.minI = Math.min(this.minI, ci - r - 1);
    this.maxI = Math.max(this.maxI, ci + r + 1);
    this.minK = Math.min(this.minK, ck - r - 1);
    this.maxK = Math.max(this.maxK, ck + r + 1);
    this.pileDirty = true;
    this.relaxFrames = 90;
    return c;
  }

  /** sand toppling: slopes steeper than the angle of repose flow downhill */
  private relax() {
    const slope = CELL * this.repose;
    const i0 = Math.max(1, this.minI), i1 = Math.min(this.nx - 2, this.maxI);
    const k0 = Math.max(1, this.minK), k1 = Math.min(this.nz - 2, this.maxK);
    const h = this.h, nx = this.nx;
    let moved = false;
    for (let k = k0; k <= k1; k++)
      for (let i = i0; i <= i1; i++) {
        const c = k * nx + i;
        if (h[c] <= 0 || this.blocked[c]) continue;
        for (const n of [c + 1, c - 1, c + nx, c - nx]) {
          if (this.blocked[n]) continue;
          const d = h[c] - h[n] - slope;
          if (d > 1e-4) {
            const t = d * 0.2;
            h[c] -= t;
            h[n] += t;
            moved = true;
          }
        }
      }
    if (moved) {
      this.pileDirty = true;
      this.minI = Math.max(0, this.minI - 1);
      this.maxI = Math.min(this.nx - 1, this.maxI + 1);
      this.minK = Math.max(0, this.minK - 1);
      this.maxK = Math.min(this.nz - 1, this.maxK + 1);
    }
  }

  private refreshPile() {
    const p = this.pile.geometry.getAttribute('position') as THREE.BufferAttribute;
    // light smoothing for the rendered surface
    for (let k = 0; k < this.nz; k++)
      for (let i = 0; i < this.nx; i++) {
        const c = k * this.nx + i;
        let s = this.h[c] * 4, w = 4;
        if (i > 0) { s += this.h[c - 1]; w++; }
        if (i < this.nx - 1) { s += this.h[c + 1]; w++; }
        if (k > 0) { s += this.h[c - this.nx]; w++; }
        if (k < this.nz - 1) { s += this.h[c + this.nx]; w++; }
        const hh = s / w;
        p.setY(c, hh > 0.002 ? hh : -0.01);
      }
    p.needsUpdate = true;
    this.pile.geometry.computeVertexNormals();
    this.pile.visible = true;
  }

  // ------------------------------------------------------------ spawning
  /**
   * Release the layer between local z1 < z0 (cut off the front), with a grid of
   * counts[0]+1 by counts[1]+1 cells in x/y and `layers` cells in z.
   */
  release(z1: number, z0: number, counts: [number, number], layers: number, grainSize: number) {
    const bb = this.bb;
    const sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y;
    const dx = sx / (counts[0] + 1), dy = sy / (counts[1] + 1), dz = (z0 - z1) / Math.max(1, layers);
    const nCand = (counts[0] + 1) * (counts[1] + 1) * layers;
    if (this.coarse && nCand <= 6000 && this.dice.count + nCand * 0.7 < this.capacity) {
      for (let l = 0; l < layers; l++)
        for (let j = 0; j <= counts[1]; j++)
          for (let i = 0; i <= counts[0]; i++) {
            const c = new THREE.Vector3(bb.min.x + (i + 0.5) * dx, bb.min.y + (j + 0.5) * dy, z1 + (l + 0.5) * dz);
            if (!this.occ.inside(c.x, c.y, c.z)) continue;
            if (this.dice.count >= this.capacity) return;
            this.spawn(c, new THREE.Vector3(dx, dy, dz), false, 0, (c.y - bb.min.y) / sy);
          }
      return;
    }
    // powder: a few grains carry the volume to the heap
    this.coarse = false;
    const slabVol = sx * sy * (z0 - z1);
    const tries = 160;
    const pts: THREE.Vector3[] = [];
    let inside = 0;
    for (let t = 0; t < tries; t++) {
      const p = new THREE.Vector3(bb.min.x + this.rnd() * sx, bb.min.y + this.rnd() * sy, z1 + this.rnd() * (z0 - z1));
      if (this.occ.inside(p.x, p.y, p.z)) {
        inside++;
        pts.push(p);
      }
    }
    if (!inside) return;
    const vol = slabVol * (inside / tries);
    const g = Math.max(grainSize, 0.016);
    const n = Math.min(pts.length, Math.max(1, Math.round(vol / (g * g * g) * 0.25)), 90);
    for (let k = 0; k < n; k++) {
      const s = g * (0.7 + this.rnd() * 0.6);
      this.spawn(pts[k], new THREE.Vector3(s, s, s), true, vol / n, (pts[k].y - bb.min.y) / sy);
    }
  }

  private spawn(local: THREE.Vector3, size: THREE.Vector3, grain: boolean, vol: number, hNorm: number) {
    let idx: number;
    if (grain) {
      idx = this.nextGrain;
      this.nextGrain = (this.nextGrain + 1) % this.grains.count;
      local.toArray(this.grainOrigin.array as Float32Array, idx * 3);
      size.toArray(this.grainSize.array as Float32Array, idx * 3);
      this.grainOrigin.needsUpdate = this.grainSize.needsUpdate = true;
    } else {
      idx = this.dice.count++;
      local.toArray(this.diceOrigin.array as Float32Array, idx * 3);
      size.toArray(this.diceSize.array as Float32Array, idx * 3);
      this.diceOrigin.needsUpdate = this.diceSize.needsUpdate = true;
    }
    // place it right away: the frame may render before the next update()
    const mesh = grain ? this.grains : this.dice;
    this.m4.compose(this.v.set(local.x, local.y + this.lift, local.z), new THREE.Quaternion(), size.clone().multiplyScalar(0.96));
    mesh.setMatrixAt(idx, this.m4);
    mesh.instanceMatrix.addUpdateRange(idx * 16, 16);
    mesh.instanceMatrix.needsUpdate = true;
    const big = Math.min(1, size.x / 0.12);
    this.falling.push({
      idx,
      pos: new THREE.Vector3(local.x, local.y + this.lift, local.z),
      vel: new THREE.Vector3(
        (this.rnd() - 0.5) * 0.25,
        this.rnd() * 0.15,
        (0.1 + this.rnd() * 0.5) * (0.45 + big * 1.4) * (0.5 + hNorm),
      ),
      rot: new THREE.Quaternion(),
      spin: new THREE.Vector3((this.rnd() - 0.5) * 9, (this.rnd() - 0.5) * 4, (this.rnd() - 0.5) * 9),
      size: size.clone(),
      delay: this.rnd() * 0.12 + (1 - hNorm) * 0.06,
      vol,
      grain,
    });
  }

  /** share of the food volume already cut off (in front of local z) */
  releasedFraction(zCut: number) {
    return this.occ.fractionInFront(zCut);
  }

  /** a decoration (stem, crown...) that lost its support falls on the heap */
  drop(obj: THREE.Object3D) {
    this.root.attach(obj);
    this.objects.push({ obj, vel: new THREE.Vector3(0, 0.3, 0.4) });
  }

  // ------------------------------------------------------------ simulation
  update(dt: number) {
    const g = 9.81;
    const keep: Falling[] = [];
    let minIdx = Infinity;
    for (const f of this.falling) {
      const mesh = f.grain ? this.grains : this.dice;
      if (f.delay > 0) {
        f.delay -= dt;
        keep.push(f);
        if (!f.grain) minIdx = Math.min(minIdx, f.idx);
        this.m4.compose(f.pos, f.rot, this.v.copy(f.size).multiplyScalar(0.96));
        mesh.setMatrixAt(f.idx, this.m4);
        continue;
      }
      f.vel.y -= g * dt;
      f.pos.addScaledVector(f.vel, dt);
      const ang = f.spin.length();
      if (ang > 0) f.rot.premultiply(new THREE.Quaternion().setFromAxisAngle(this.v.copy(f.spin).normalize(), ang * dt));
      const half = Math.max(f.size.x, f.size.y, f.size.z) * 0.5;
      let ground = this.height(f.pos.x, f.pos.z, 0);
      const blockedHere = ground >= 10;
      if (blockedHere) {
        // bumped into the remaining food: bounce forward
        f.vel.z = Math.abs(f.vel.z) + 0.3;
        ground -= 10;
      }
      if (f.pos.y - half <= ground && f.vel.y < 0) {
        if (f.grain) {
          this.addVolume(f.pos.x, f.pos.z, f.vol);
          this.grains.setMatrixAt(f.idx, this.m4.makeScale(0, 0, 0));
          continue;
        }
        // the cube joins the heap: it rolls downhill and rests on its surface
        const c = this.addVolume(f.pos.x, f.pos.z, f.size.x * f.size.y * f.size.z * 0.85);
        if (c >= 0) {
          f.pos.x = -BOARD.w / 2 + ((c % this.nx) + 0.5) * CELL + (this.rnd() - 0.5) * CELL;
          f.pos.z = -BOARD.d / 2 + (((c / this.nx) | 0) + 0.5) * CELL + (this.rnd() - 0.5) * CELL;
          f.pos.y = Math.max(f.size.y * 0.5, this.h[c] - f.size.y * 0.2);
        } else f.pos.y = f.size.y * 0.5;
        const yaw = this.rnd() * Math.PI * 2;
        f.rot.setFromEuler(new THREE.Euler((this.rnd() - 0.5) * 0.5, yaw, (this.rnd() - 0.5) * 0.5));
        this.m4.compose(f.pos, f.rot, this.v.copy(f.size).multiplyScalar(0.96));
        mesh.setMatrixAt(f.idx, this.m4);
        continue;
      }
      keep.push(f);
      if (!f.grain) minIdx = Math.min(minIdx, f.idx);
      this.m4.compose(f.pos, f.rot, this.v.copy(f.size).multiplyScalar(0.96));
      mesh.setMatrixAt(f.idx, this.m4);
    }
    // only upload the moving part of the dice buffer
    const im = this.dice.instanceMatrix;
    im.clearUpdateRanges();
    const from = Math.min(this.firstActive, minIdx === Infinity ? this.dice.count : minIdx);
    if (this.dice.count > from) {
      im.addUpdateRange(from * 16, (this.dice.count - from) * 16);
      im.needsUpdate = true;
    }
    this.firstActive = minIdx === Infinity ? this.dice.count : minIdx;
    this.falling = keep;
    this.grains.instanceMatrix.clearUpdateRanges(); // full upload (small buffer)
    this.grains.instanceMatrix.needsUpdate = true;

    for (const o of this.objects) {
      if (o.vel.lengthSq() === 0) continue;
      o.vel.y -= g * dt;
      o.obj.position.addScaledVector(o.vel, dt);
      const gh = this.height(o.obj.position.x, o.obj.position.z, 0.05) % 10;
      if (o.obj.position.y < gh) {
        o.obj.position.y = gh;
        o.vel.set(0, 0, 0);
      }
    }

    if (this.relaxFrames > 0) {
      this.relaxFrames--;
      this.relax();
      this.relax();
    }
    this.pileTimer -= dt;
    if (this.pileDirty && this.pileTimer <= 0) {
      this.pileDirty = false;
      this.pileTimer = 1 / 20;
      this.refreshPile();
    }
  }

  get meshes() {
    return [this.dice, this.pile];
  }

  dispose() {
    this.root.parent?.remove(this.root);
    this.dice.geometry.dispose();
    this.grains.geometry.dispose();
    this.pile.geometry.dispose();
    this.dice.dispose();
    this.grains.dispose();
  }
}
