import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Brush, Evaluator, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import type { Physics } from '../physics';
import type { CutAxis } from '../cleaver';

interface Piece {
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody;
}

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const BOX = 20;

/**
 * Real geometric slicing with three-bvh-csg. Each piece keeps its geometry in
 * FOOD-LOCAL coordinates; only the rigid body transform moves. That keeps the
 * volumetric interior shaders coherent on every new face.
 */
export class CsgFood {
  pieces: Piece[] = [];
  private evaluator = new Evaluator();
  private cutterGeo = new THREE.BoxGeometry(BOX, BOX, BOX);
  private decorations: { obj: THREE.Object3D; anchor: THREE.Vector3 }[] = [];
  private tmpBox = new THREE.Box3();
  lastCutMs = 0;

  constructor(
    private scene: THREE.Scene,
    private physics: Physics,
    geometry: THREE.BufferGeometry,
    private outer: THREE.Material,
    private inner: THREE.Material,
    restPos: THREE.Vector3,
    restQuat: THREE.Quaternion,
    decorations: THREE.Object3D[],
  ) {
    this.evaluator.attributes = ['position', 'normal'];
    this.evaluator.useGroups = true;
    this.cutterGeo.deleteAttribute('uv');
    geometry.clearGroups();
    geometry.addGroup(0, geometry.index ? geometry.index.count : geometry.getAttribute('position').count, 0);
    const mesh = new Brush(geometry, [outer, inner]);
    const body = this.createBody(mesh.geometry, restPos, restQuat);
    this.addPiece(mesh, body);
    for (const d of decorations) {
      const b = new THREE.Box3().setFromObject(d);
      const anchor = new THREE.Vector3((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2);
      d.traverse((o) => {
        o.castShadow = true;
      });
      mesh.add(d);
      this.decorations.push({ obj: d, anchor });
    }
  }

  private createBody(geo: THREE.BufferGeometry, pos: THREE.Vector3, quat: THREE.Quaternion, from?: RAPIER.RigidBody) {
    const R = this.physics.R;
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
      .setLinearDamping(0.8)
      .setAngularDamping(2.0);
    if (from) {
      const lv = from.linvel();
      const av = from.angvel();
      desc.setLinvel(lv.x, lv.y, lv.z).setAngvel(av);
    }
    const body = this.physics.world.createRigidBody(desc);
    const src = geo.getAttribute('position').array as Float32Array;
    const n = src.length / 3;
    const stride = Math.max(1, Math.floor(n / 350));
    const pts = new Float32Array(Math.ceil(n / stride) * 3);
    let k = 0;
    for (let i = 0; i < n; i += stride) {
      pts[k++] = src[i * 3];
      pts[k++] = src[i * 3 + 1];
      pts[k++] = src[i * 3 + 2];
    }
    const box = () => {
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      const c = bb.getCenter(new THREE.Vector3());
      const s = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      return R.ColliderDesc.cuboid(Math.max(s.x, 0.005), Math.max(s.y, 0.005), Math.max(s.z, 0.005)).setTranslation(c.x, c.y, c.z);
    };
    const finish = (cd: RAPIER.ColliderDesc) => cd.setDensity(1).setFriction(0.85).setRestitution(0.02);
    const hull = R.ColliderDesc.convexHull(pts.subarray(0, k));
    try {
      this.physics.world.createCollider(finish(hull ?? box()), body);
    } catch {
      // degenerate hull (very thin slice): fall back to a box
      this.physics.world.createCollider(finish(box()), body);
    }
    return body;
  }

  private addPiece(mesh: THREE.Mesh, body: RAPIER.RigidBody) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = true;
    this.scene.add(mesh);
    const p: Piece = { mesh, body };
    this.pieces.push(p);
    this.syncPiece(p);
    return p;
  }

  private syncPiece(p: Piece) {
    const t = p.body.translation();
    const r = p.body.rotation();
    p.mesh.position.set(t.x, t.y, t.z);
    p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
  }

  sync() {
    for (const p of this.pieces) this.syncPiece(p);
  }

  /** World bounding box of all pieces */
  bounds(target = new THREE.Box3()) {
    target.makeEmpty();
    for (const p of this.pieces) {
      p.mesh.geometry.computeBoundingBox();
      this.tmpBox.copy(p.mesh.geometry.boundingBox!).applyMatrix4(p.mesh.matrixWorld);
      target.union(this.tmpBox);
    }
    return target;
  }

  /**
   * Cut every piece crossed by the world plane (axis, pos).
   * Returns the impact point (top of the cut) or null if nothing was hit.
   */
  cut(axis: CutAxis, pos: number, push = 0.35): THREE.Vector3 | null {
    const t0 = performance.now();
    const n = AXES[axis];
    const planeWorld = new THREE.Plane(n.clone(), -pos);
    const impact = new THREE.Vector3();
    let hits = 0;
    let topY = -Infinity;
    const next: Piece[] = [];
    const inv = new THREE.Matrix4();
    const corner = new THREE.Vector3();

    const current = this.pieces;
    this.pieces = [];
    for (const p of current) {
      p.mesh.updateMatrixWorld();
      const g = p.mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox!;
      // does the plane cross this piece?
      let minD = Infinity, maxD = -Infinity;
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(p.mesh.matrixWorld);
        const d = planeWorld.distanceToPoint(corner);
        minD = Math.min(minD, d);
        maxD = Math.max(maxD, d);
      }
      if (minD > -0.004 || maxD < 0.004) {
        next.push(p);
        continue;
      }
      // plane in local coordinates
      inv.copy(p.mesh.matrixWorld).invert();
      const local = planeWorld.clone().applyMatrix4(inv);
      const ln = local.normal.clone().normalize();
      const lp = ln.clone().multiplyScalar(-local.constant);

      const a = new Brush(g, p.mesh.material as THREE.Material[]);
      a.updateMatrixWorld();
      const cutter = new Brush(this.cutterGeo, this.inner);
      cutter.position.copy(lp).addScaledVector(ln, BOX / 2);
      cutter.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), ln);
      cutter.updateMatrixWorld();

      let results: Brush[];
      try {
        results = this.evaluator.evaluate(a, cutter, [SUBTRACTION, INTERSECTION], [new Brush(), new Brush()]) as Brush[];
      } catch (e) {
        console.warn('CSG failed', e);
        next.push(p);
        continue;
      }
      const valid = results.filter((r) => {
        const pc = r.geometry.getAttribute('position');
        return pc && pc.count >= 12;
      });
      if (valid.length < 2) {
        for (const r of results) r.geometry.dispose();
        next.push(p);
        continue;
      }
      hits++;
      const pos3 = p.body.translation();
      const rot = p.body.rotation();
      const wp = new THREE.Vector3(pos3.x, pos3.y, pos3.z);
      const wq = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
      const newPieces: Piece[] = [];
      valid.forEach((r, i) => {
        r.geometry.computeBoundingBox();
        r.geometry.computeBoundingSphere();
        const body = this.createBody(r.geometry, wp, wq, p.body);
        const np = this.addPiece(r, body);
        this.pieces.pop(); // collected in `next` instead
        // separate slightly along the cut normal
        const sign = i === 0 ? -1 : 1; // SUBTRACTION keeps the negative side
        const m = body.mass();
        const imp = axis === 1 ? (sign > 0 ? 0.05 : 0.0) : push;
        body.applyImpulse({ x: n.x * sign * imp * m, y: n.y * sign * imp * m + 0.05 * m, z: n.z * sign * imp * m }, true);
        body.applyTorqueImpulse({ x: (Math.random() - 0.5) * 0.002 * m, y: (Math.random() - 0.5) * 0.002 * m, z: (Math.random() - 0.5) * 0.002 * m }, true);
        newPieces.push(np);
        next.push(np);
        const c = r.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(r.matrixWorld);
        impact.add(c);
        const top = r.geometry.boundingBox!.max.y + wp.y;
        topY = Math.max(topY, top);
      });
      // move decorations (stem, crown...) to the piece that holds their anchor
      for (const d of this.decorations) {
        if (d.obj.parent !== p.mesh) continue;
        let best = newPieces[0];
        let bestD = Infinity;
        for (const np of newPieces) {
          const dist = np.mesh.geometry.boundingBox!.distanceToPoint(d.anchor);
          if (dist < bestD) {
            bestD = dist;
            best = np;
          }
        }
        best.mesh.add(d.obj);
      }
      this.removePiece(p, false);
    }
    this.pieces = next;
    this.lastCutMs = performance.now() - t0;
    if (!hits) return null;
    impact.divideScalar(hits * 2);
    impact.setComponent(axis, pos);
    impact.y = Math.max(impact.y, topY - 0.05);
    return impact;
  }

  private removePiece(p: Piece, disposeGeo = true) {
    this.scene.remove(p.mesh);
    this.physics.world.removeRigidBody(p.body);
    if (disposeGeo) p.mesh.geometry.dispose();
    else p.mesh.geometry.dispose();
  }

  dispose() {
    for (const p of this.pieces) this.removePiece(p);
    this.pieces = [];
    this.cutterGeo.dispose();
  }

  get meshes() {
    return this.pieces.map((p) => p.mesh);
  }
}
