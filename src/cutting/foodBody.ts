import * as THREE from 'three';
import { splitAxis, toSplittable } from './planeSplit';

interface Decoration {
  obj: THREE.Object3D;
  anchor: THREE.Vector3;
}

/**
 * The uncut part of the food. Cuts on the third axis (Z) remove the front
 * layer: the remaining part keeps a flat cut face that shows the interior and
 * the grid of grooves; the removed layer is turned into cubes by DicePile.
 */
export class FoodBody {
  group = new THREE.Group();
  mesh: THREE.Mesh;
  readonly bbox: THREE.Box3;
  /** current front face (local z); everything with z > zCut is gone */
  zCut: number;
  private decorations: Decoration[] = [];
  onDetach: ((obj: THREE.Object3D) => void) | null = null;

  constructor(
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    materials: THREE.Material[],
    lift: number,
    decorations: THREE.Object3D[],
  ) {
    const base = toSplittable(geometry);
    base.computeBoundingBox();
    base.computeBoundingSphere();
    this.bbox = base.boundingBox!.clone();
    this.zCut = this.bbox.max.z + 1e-3;
    this.mesh = new THREE.Mesh(base, materials);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.group.position.y = lift;
    this.group.add(this.mesh);
    parent.add(this.group);
    for (const d of decorations) {
      const b = new THREE.Box3().setFromObject(d);
      d.traverse((o) => (o.castShadow = true));
      this.decorations.push({ obj: d, anchor: b.getCenter(new THREE.Vector3()) });
      this.group.add(d);
    }
  }

  /** Remove everything in front of local z. Returns false if nothing changed. */
  cutZ(z: number): boolean {
    if (z >= this.zCut) return false;
    this.zCut = z;
    for (const d of this.decorations) {
      if (d.obj.parent === this.group && d.anchor.z > z) {
        this.group.remove(d.obj);
        this.onDetach?.(d.obj);
      }
    }
    if (!this.mesh.visible) return false;
    if (z <= this.bbox.min.z + 1e-3) {
      this.mesh.visible = false;
      return true;
    }
    const res = splitAxis(this.mesh.geometry, 2, z);
    if (!res) return false;
    this.mesh.geometry.dispose();
    res[1].dispose();
    this.mesh.geometry = res[0];
    return true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.group.parent?.remove(this.group);
  }
}
