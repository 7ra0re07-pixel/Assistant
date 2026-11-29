import * as THREE from 'three';
import { splitX, toSplittable } from './planeSplit';

interface Slab {
  mesh: THREE.Mesh;
  lo: number;
  hi: number;
}

/**
 * Real geometric slicing along the food's local X axis (exact plane split).
 * Only the slab under the blade is split, so each cut works on an ever
 * smaller mesh. Slabs stay in place
 * like in the ASMR videos, separated by hairline gaps; the end slices lean.
 */
export class SliceFood {
  group = new THREE.Group();
  slabs: Slab[] = [];
  private decorations: { obj: THREE.Object3D; anchor: THREE.Vector3 }[] = [];
  readonly bbox: THREE.Box3;
  lastCutMs = 0;

  constructor(
    private scene: THREE.Scene,
    geometry: THREE.BufferGeometry,
    outer: THREE.Material,
    inner: THREE.Material,
    restPos: THREE.Vector3,
    restQuat: THREE.Quaternion,
    decorations: THREE.Object3D[],
  ) {
    const base = toSplittable(geometry);
    geometry.dispose();
    base.computeBoundingBox();
    this.bbox = base.boundingBox!.clone();

    this.group.position.copy(restPos);
    this.group.quaternion.copy(restQuat);
    scene.add(this.group);

    // first slab = the whole food (shares the base geometry)
    const whole = new THREE.Mesh(base, [outer, inner]);
    this.addSlab(whole, this.bbox.min.x - 1, this.bbox.max.x + 1);
    for (const d of decorations) {
      const b = new THREE.Box3().setFromObject(d);
      d.traverse((o) => (o.castShadow = true));
      this.decorations.push({ obj: d, anchor: new THREE.Vector3((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2) });
      whole.add(d);
    }
  }

  private addSlab(mesh: THREE.Mesh, lo: number, hi: number) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    const s = { mesh, lo, hi };
    this.slabs.push(s);
    this.slabs.sort((a, b) => a.lo - b.lo);
    return s;
  }

  /** Cut at local x. Returns the local impact point, or null when nothing was cut. */
  cutX(x: number): THREE.Vector3 | null {
    const t0 = performance.now();
    const i = this.slabs.findIndex((s) => x > s.lo + 0.002 && x < s.hi - 0.002);
    if (i < 0) return null;
    const old = this.slabs[i];
    const res = splitX(old.mesh.geometry, x);
    if (!res) return null;
    const mats = old.mesh.material as THREE.Material[];
    const a = new THREE.Mesh(res[0], mats);
    const b = new THREE.Mesh(res[1], mats);
    this.group.remove(old.mesh);
    old.mesh.geometry.dispose();
    this.slabs.splice(i, 1);
    const sa = this.addSlab(a, old.lo, x);
    const sb = this.addSlab(b, x, old.hi);
    for (const d of this.decorations) {
      if (d.obj.parent !== old.mesh) continue;
      (d.anchor.x < x ? sa : sb).mesh.add(d.obj);
    }
    this.layout();
    this.lastCutMs = performance.now() - t0;
    const top = Math.max(a.geometry.boundingBox!.max.y, b.geometry.boundingBox!.max.y);
    return new THREE.Vector3(x, top, 0);
  }

  /** hairline gaps between slabs, thin end slices lean outward */
  private layout() {
    const n = this.slabs.length;
    const gap = Math.min(0.007, 0.22 / Math.max(1, n - 1));
    const q = new THREE.Quaternion();
    const pivot = new THREE.Vector3();
    const minY = this.bbox.min.y;
    this.slabs.forEach((s, k) => {
      const off = (k - (n - 1) / 2) * gap;
      s.mesh.position.set(off, 0, 0);
      s.mesh.quaternion.identity();
      const bb = s.mesh.geometry.boundingBox!;
      const w = bb.max.x - bb.min.x;
      const isEnd = k === 0 || k === n - 1;
      if (isEnd && n > 1 && w < 0.32) {
        // end slice tips over a little, pivoting on its outer bottom edge
        const left = k === 0;
        const ang = (left ? 1 : -1) * THREE.MathUtils.lerp(0.45, 0.08, w / 0.32);
        q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang);
        pivot.set(left ? bb.min.x : bb.max.x, minY, 0);
        const p = pivot.clone().applyQuaternion(q);
        s.mesh.position.add(pivot).sub(p);
        s.mesh.quaternion.copy(q);
      }
    });
  }

  get meshes() {
    return this.slabs.map((s) => s.mesh);
  }

  dispose() {
    for (const s of this.slabs) s.mesh.geometry.dispose();
    this.scene.remove(this.group);
    this.slabs = [];
  }
}
