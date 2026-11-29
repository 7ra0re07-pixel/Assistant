import * as THREE from 'three';

const MAX = 500;

/** Juice droplets: instanced glossy spheres with gravity, splat on the board. */
export class Juice {
  mesh: THREE.InstancedMesh;
  private mat: THREE.MeshPhysicalMaterial;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private stuck = new Uint8Array(MAX);
  private next = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.MeshPhysicalMaterial({
      color: 0xff2030,
      roughness: 0.05,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: 0.85,
      ior: 1.33,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), this.mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.count = MAX;
    for (let i = 0; i < MAX; i++) this.mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    scene.add(this.mesh);
  }

  setColor(hex: number) {
    this.mat.color.setHex(hex);
  }

  /** spawn droplets at p, spraying sideways from the cut plane with normal n */
  burst(p: THREE.Vector3, n: THREE.Vector3, count: number, strength = 1) {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX;
      const side = Math.random() < 0.5 ? -1 : 1;
      const sp = (0.8 + Math.random() * 1.8) * strength;
      this.pos[i * 3] = p.x + (Math.random() - 0.5) * 0.3;
      this.pos[i * 3 + 1] = p.y + Math.random() * 0.05;
      this.pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * 0.3;
      this.vel[i * 3] = n.x * side * sp + (Math.random() - 0.5) * 1.6;
      this.vel[i * 3 + 1] = 0.8 + Math.random() * 2.2 * strength;
      this.vel[i * 3 + 2] = n.z * side * sp + (Math.random() - 0.5) * 1.6 + 0.4;
      this.life[i] = 1.4 + Math.random() * 0.8;
      this.size[i] = 0.008 + Math.random() * Math.random() * 0.028;
      this.stuck[i] = 0;
    }
  }

  update(dt: number) {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      let sx = this.size[i], sy = sx, sz = sx;
      if (!this.stuck[i]) {
        this.vel[j + 1] -= 9.81 * dt;
        this.pos[j] += this.vel[j] * dt;
        this.pos[j + 1] += this.vel[j + 1] * dt;
        this.pos[j + 2] += this.vel[j + 2] * dt;
        // stretch along velocity
        const sp = Math.hypot(this.vel[j], this.vel[j + 1], this.vel[j + 2]);
        sy = sx * (1 + Math.min(sp * 0.25, 1.5));
        this.v.set(this.vel[j], this.vel[j + 1], this.vel[j + 2]).normalize();
        this.q.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.v);
        if (this.pos[j + 1] < 0.002 && Math.abs(this.pos[j]) < 1.7 && Math.abs(this.pos[j + 2]) < 1.25) {
          this.stuck[i] = 1;
          this.pos[j + 1] = 0.001;
        } else if (this.pos[j + 1] < -0.14) {
          this.stuck[i] = 1;
          this.pos[j + 1] = -0.139;
        }
      } else {
        // splat: flat, slowly drying
        this.q.identity();
        sx = sz = this.size[i] * 2.2;
        sy = this.size[i] * 0.25;
      }
      const fade = Math.min(1, this.life[i] / 0.5);
      this.s.set(sx * fade, sy * fade, sz * fade);
      this.v.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]);
      this.m.compose(this.v, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
      if (this.life[i] <= 0) this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    for (let i = 0; i < MAX; i++) this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
