import * as THREE from 'three';
import { canvasTexture } from './materials/procedural';

/**
 * Procedural long chef's knife: brushed steel blade (anisotropic) + riveted wooden handle.
 * Local frame: blade lies in the XY plane, cutting edge along -Y, handle along +X.
 */
function buildCleaver(): THREE.Group {
  const g = new THREE.Group();

  const brushed = canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#b8b8b8';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const y = Math.random() * h;
      const v = 150 + Math.random() * 105;
      ctx.strokeStyle = `rgba(${v},${v},${v},${0.08 + Math.random() * 0.2})`;
      ctx.lineWidth = Math.random() * 1.4;
      ctx.beginPath();
      const x = Math.random() * w;
      ctx.moveTo(x - 200, y);
      ctx.lineTo(x + 200 + Math.random() * 200, y + (Math.random() - 0.5) * 2);
      ctx.stroke();
    }
  }, false);

  const steel = new THREE.MeshPhysicalMaterial({
    color: 0xd6d8db,
    metalness: 1,
    roughness: 0.32,
    roughnessMap: brushed,
    anisotropy: 0.75,
    anisotropyRotation: 0,
    clearcoat: 0.2,
    clearcoatRoughness: 0.2,
  });

  // long chef's knife: straight spine, edge curving up to the tip (tip at -X)
  const W = 2.3, H = 0.5;
  const s = new THREE.Shape();
  s.moveTo(W / 2, -H / 2);
  s.lineTo(-W / 2 + 0.75, -H / 2);
  s.bezierCurveTo(-W / 2 + 0.35, -H / 2, -W / 2 + 0.08, H / 2 - 0.22, -W / 2, H / 2 - 0.04);
  s.lineTo(-W / 2 + 0.06, H / 2);
  s.lineTo(W / 2 - 0.02, H / 2);
  s.quadraticCurveTo(W / 2, H / 2, W / 2, H / 2 - 0.03);
  s.lineTo(W / 2, -H / 2);
  const blade = new THREE.ExtrudeGeometry(s, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 2,
    curveSegments: 32,
  });
  blade.translate(0, 0, -0.009);
  // thin out toward the sharp edge
  const p = blade.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const t = THREE.MathUtils.smoothstep(y, -H / 2, -H / 2 + 0.2);
    p.setZ(i, p.getZ(i) * (0.06 + 0.94 * t));
  }
  // UVs for brushed direction
  const uv = blade.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + W / 2) / W, (p.getY(i) + H / 2) / W);
  blade.computeVertexNormals();
  const bladeMesh = new THREE.Mesh(blade, steel);
  bladeMesh.castShadow = true;
  g.add(bladeMesh);

  // polished edge strip
  const edge = new THREE.Mesh(
    new THREE.BoxGeometry(W - 0.75, 0.02, 0.003),
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 1, roughness: 0.08 }),
  );
  edge.position.set(0.375, -H / 2 + 0.012, 0);
  g.add(edge);

  // wooden handle
  const wood = canvasTexture(256, 64, (ctx, w, h) => {
    const grd = ctx.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#4a2a15');
    grd.addColorStop(0.5, '#6b3d1e');
    grd.addColorStop(1, '#3d220f');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) {
      ctx.strokeStyle = `rgba(${30 + Math.random() * 40},${15 + Math.random() * 20},5,${0.2 + Math.random() * 0.4})`;
      ctx.lineWidth = 0.5 + Math.random() * 1.5;
      ctx.beginPath();
      const y = Math.random() * h;
      ctx.moveTo(0, y);
      for (let x = 0; x <= w; x += 16) ctx.lineTo(x, y + Math.sin(x * 0.05 + i) * 3);
      ctx.stroke();
    }
  });
  const handleMat = new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.4 });
  const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.62, 6, 16), handleMat);
  handle.rotation.z = Math.PI / 2;
  handle.scale.set(1, 1, 0.75);
  handle.position.set(W / 2 + 0.36, H / 2 - 0.1, 0);
  handle.castShadow = true;
  g.add(handle);
  // bolster
  const bolster = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.06, 20), steel);
  bolster.rotation.z = Math.PI / 2;
  bolster.scale.set(1, 1, 0.75);
  bolster.position.set(W / 2 + 0.03, H / 2 - 0.1, 0);
  g.add(bolster);
  // rivets
  const rivetMat = new THREE.MeshPhysicalMaterial({ color: 0xe8e2d0, metalness: 1, roughness: 0.2 });
  for (const x of [0.18, 0.38, 0.58]) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.086, 12), rivetMat);
    r.rotation.x = Math.PI / 2;
    r.position.set(W / 2 + 0.06 + x, H / 2 - 0.1, 0);
    g.add(r);
  }
  return g;
}

export type CutAxis = 0 | 1 | 2; // 0 = X, 1 = Y (horizontal), 2 = Z

interface Swing {
  axis: CutAxis;
  pos: number;
  t: number;
  dur: number;
  onImpact: () => void;
  hit: boolean;
}

export class Cleaver {
  /** cleaver poses are expressed in the food's local frame */
  frame = new THREE.Group();
  floorY = 0;
  root = new THREE.Group();
  model: THREE.Group;
  ghosts: THREE.Group[] = [];
  private queue: Swing[] = [];
  private current: Swing | null = null;
  /** chops per second, used for motion blur intensity */
  speed = 0;
  private restY = 2.6;
  private lastPos = new THREE.Vector3();
  private lastQuat = new THREE.Quaternion();
  private ghostMat: THREE.MeshBasicMaterial[] = [];
  bladeHalfH = 0.25;
  /** depth of the food (z extent), for the horizontal slide */
  depth = 1.2;

  constructor(scene: THREE.Scene) {
    this.model = buildCleaver();
    this.root.add(this.model);
    scene.add(this.frame);
    this.frame.add(this.root);
    // motion-blur ghosts: translucent copies trailing the blade
    for (let i = 0; i < 7; i++) {
      const gh = this.model.clone(true);
      const m = new THREE.MeshBasicMaterial({ color: 0xc8ccd2, transparent: true, opacity: 0, depthWrite: false });
      this.ghostMat.push(m);
      gh.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          (o as THREE.Mesh).material = m;
          (o as THREE.Mesh).castShadow = false;
        }
      });
      gh.visible = false;
      this.frame.add(gh);
      this.ghosts.push(gh);
    }
    this.setPose(0, 0, 1);
  }

  /** pose for a cut on axis at `pos`, k = 0 (impact) .. 1 (raised) */
  private pose(axis: CutAxis, pos: number, k: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion) {
    const m = new THREE.Matrix4();
    const lift = this.floorY + this.bladeHalfH;
    if (axis === 0) {
      // vertical chop across the food (blade plane YZ), seen slightly from the side
      m.makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0));
      m.premultiply(new THREE.Matrix4().makeRotationY(-0.25));
      outPos.set(pos, lift + k * this.restY, -0.25);
    } else if (axis === 2) {
      // vertical chop along the food (blade plane XY), handle to the right
      m.identity();
      outPos.set(-0.15, lift + k * this.restY, pos);
    } else {
      // horizontal slice: blade flat, edge toward the back, slides in from the front
      m.makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0));
      outPos.set(-0.15, pos, -this.depth * 0.5 + this.bladeHalfH + k * (this.depth + 1.4));
    }
    outQuat.setFromRotationMatrix(m);
  }

  private setPose(axis: CutAxis, pos: number, k: number) {
    this.pose(axis, pos, k, this.root.position, this.root.quaternion);
  }

  chop(axis: CutAxis, pos: number, dur: number, onImpact: () => void) {
    this.queue.push({ axis, pos, t: 0, dur, onImpact, hit: false });
  }

  get busy() {
    return this.current !== null || this.queue.length > 0;
  }

  clear() {
    for (const s of this.queue) if (!s.hit) s.onImpact();
    if (this.current && !this.current.hit) this.current.onImpact();
    this.queue = [];
    this.current = null;
  }

  update(dt: number) {
    this.lastPos.copy(this.root.position);
    this.lastQuat.copy(this.root.quaternion);
    let remaining = dt;
    while (remaining > 0) {
      if (!this.current) {
        this.current = this.queue.shift() ?? null;
        if (!this.current) break;
      }
      const s = this.current;
      const step = Math.min(remaining, s.dur - s.t);
      s.t += step;
      remaining -= step;
      // 0..0.45 fall (ease-in), 0.45..0.55 hold, 0.55..1 rise
      const u = s.t / s.dur;
      let k: number;
      if (u < 0.45) k = 1 - Math.pow(u / 0.45, 2.2);
      else if (u < 0.55) k = 0;
      else k = Math.pow((u - 0.55) / 0.45, 1.5);
      if (!s.hit && u >= 0.45) {
        s.hit = true;
        s.onImpact();
      }
      this.setPose(s.axis, s.pos, k);
      if (s.t >= s.dur - 1e-6) this.current = null;
      if (this.queue.length > 6) {
        // way too many queued swings: resolve them instantly
        for (const q of this.queue.splice(0, this.queue.length - 2)) if (!q.hit) q.onImpact();
      }
    }

    // motion blur: ghosts interpolate between the previous and current pose
    const blur = THREE.MathUtils.clamp((this.speed - 3) / 15, 0, 1);
    const moved = this.lastPos.distanceTo(this.root.position);
    for (let i = 0; i < this.ghosts.length; i++) {
      const gh = this.ghosts[i];
      const f = (i + 1) / (this.ghosts.length + 1);
      gh.visible = blur > 0.01 && moved > 0.01;
      if (!gh.visible) continue;
      gh.position.lerpVectors(this.root.position, this.lastPos, f);
      gh.quaternion.slerpQuaternions(this.root.quaternion, this.lastQuat, f);
      this.ghostMat[i].opacity = blur * 0.16 * (1 - f * 0.6);
    }
    this.model.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && 'opacity' in m) {
        m.transparent = blur > 0.3;
        m.opacity = 1 - blur * 0.35;
      }
    });
  }
}
