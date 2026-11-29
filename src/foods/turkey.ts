import * as THREE from 'three';
import type { FoodDef } from './types';
import { makeProcMaterial } from '../materials/procedural';
import { radialGeometry, latheGeometry, unionAll, noise3 } from '../geometry';

// body ellipsoid
const BR = new THREE.Vector3(0.88, 0.56, 0.68);
// drumsticks
const DRUM_BASE = [new THREE.Vector3(0.42, -0.08, 0.36), new THREE.Vector3(0.42, -0.08, -0.36)];
const DRUM_DIR = [new THREE.Vector3(0.86, 0.42, 0.2).normalize(), new THREE.Vector3(0.86, 0.42, -0.2).normalize()];
const DRUM_LEN = 0.9;
// wings
const WING_POS = [new THREE.Vector3(-0.2, 0.02, 0.6), new THREE.Vector3(-0.2, 0.02, -0.6)];
const WR = new THREE.Vector3(0.34, 0.13, 0.17);

const v3 = (v: THREE.Vector3) => `vec3(${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)})`;

const helpers = /* glsl */ `
float sdEll(vec3 p, vec3 r){ float k0 = length(p/r); float k1 = length(p/(r*r)); return k0*(k0-1.0)/max(k1,1e-4); }
float sdCap(vec3 p, vec3 a, vec3 b, float ra, float rb){
  vec3 pa = p-a, ba = b-a; float h = clamp(dot(pa,ba)/dot(ba,ba), 0.0, 1.0);
  return length(pa - ba*h) - mix(ra, rb, h);
}
// x = signed distance, y = 1 if drumstick/wing (dark meat)
vec2 tkSdf(vec3 p){
  float b = sdEll(p, ${v3(BR)});
  float d1 = sdCap(p, ${v3(DRUM_BASE[0])}, ${v3(DRUM_BASE[0].clone().addScaledVector(DRUM_DIR[0], DRUM_LEN * 0.6))}, 0.19, 0.08);
  float d2 = sdCap(p, ${v3(DRUM_BASE[1])}, ${v3(DRUM_BASE[1].clone().addScaledVector(DRUM_DIR[1], DRUM_LEN * 0.6))}, 0.19, 0.08);
  float w1 = sdEll(p - ${v3(WING_POS[0])}, ${v3(WR)});
  float w2 = sdEll(p - ${v3(WING_POS[1])}, ${v3(WR)});
  float legs = min(min(d1,d2), min(w1,w2));
  return vec2(min(b, legs), step(legs, b));
}
`;

function drumstick(base: THREE.Vector3, dir: THREE.Vector3): THREE.BufferGeometry {
  const L = DRUM_LEN;
  const prof: THREE.Vector2[] = [];
  const pts: [number, number][] = [
    [0.0, -0.05], [0.12, -0.03], [0.17, 0.05], [0.2, 0.18], [0.205, 0.28], [0.18, 0.4],
    [0.13, 0.5], [0.075, 0.58], [0.05, 0.66], [0.045, 0.72], [0.06, 0.78], [0.075, 0.82], [0.06, 0.87], [0.0, 0.89],
  ];
  for (const [r, y] of pts) prof.push(new THREE.Vector2(r, y * L));
  const g = latheGeometry(prof, 40);
  // small organic irregularity
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.05 * noise3(x * 9, y * 6, z * 9) * Math.min(1, Math.hypot(x, z) * 8);
    p.setXYZ(i, x * n, y, z * n);
  }
  g.computeVertexNormals();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  g.applyMatrix4(new THREE.Matrix4().compose(base, q, new THREE.Vector3(1, 1, 1)));
  return g;
}

export const turkey: FoodDef = {
  id: 'turkey',
  name: 'Dinde rôtie',
  emoji: '🍗',
  juiceColor: 0xe8b04a,
  fillFactor: 0.375,
  sound: { thud: 75, crunch: 0.55, juicy: 0.45, crunchFreq: 3000, soft: 0.8 },
  yaw: -0.35,
  buildGeometry() {
    const body = radialGeometry((d) => {
      let r = 1 / Math.sqrt((d.x / BR.x) ** 2 + (d.y / BR.y) ** 2 + (d.z / BR.z) ** 2);
      // breast bulge, keel and slight lumps
      r *= 1 + 0.08 * Math.max(0, d.y) * Math.max(0, 1 - Math.abs(d.z) * 1.4);
      r *= 1 - 0.04 * Math.max(0, d.y) * Math.exp(-(d.z * d.z) * 60);
      r *= 1 + 0.025 * noise3(d.x * 4, d.y * 4, d.z * 4);
      if (d.y < -0.7) r *= 1 - (-d.y - 0.7) * 0.35;
      return r;
    }, 72, 48);
    const wings = WING_POS.map((wp) => {
      const g = radialGeometry((d) => 1 / Math.sqrt((d.x / WR.x) ** 2 + (d.y / WR.y) ** 2 + (d.z / WR.z) ** 2), 28, 18);
      g.translate(wp.x, wp.y, wp.z);
      return g;
    });
    const drums = DRUM_BASE.map((b, i) => drumstick(b, DRUM_DIR[i]));
    return unionAll([body, ...drums, ...wings]);
  },
  outer() {
    return makeProcMaterial({
      key: 'tk-out',
      helpers,
      bump: 1.0,
      physical: { clearcoat: 1.0, clearcoatRoughness: 0.22, sheen: 0.2, sheenColor: new THREE.Color(1, 0.7, 0.3) },
      surf: /* glsl */ `
        float n = fbm(p*5.0);
        float n2 = fbm(p*22.0);
        vec3 gold = vec3(0.80,0.42,0.10);
        vec3 deep = vec3(0.45,0.17,0.035);
        vec3 pale = vec3(0.95,0.62,0.25);
        col = mix(pale, gold, smoothstep(0.25, 0.55, n));
        col = mix(col, deep, smoothstep(0.55, 0.85, n + p.y*0.25));
        // crispy darker spots on top
        col = mix(col, vec3(0.32,0.12,0.03), smoothstep(0.72, 0.9, n2)*smoothstep(0.0,0.4,p.y)*0.7);
        // pores / goosebumps
        vec4 c = voro(p*45.0);
        float pore = 1.0 - smoothstep(0.04, 0.2, length(c.xyz));
        col *= 1.0 - pore*0.25;
        // bone knobs at drumstick tips
        vec3 t1 = ${v3(DRUM_BASE[0].clone().addScaledVector(DRUM_DIR[0], DRUM_LEN * 0.78))};
        vec3 t2 = ${v3(DRUM_BASE[1].clone().addScaledVector(DRUM_DIR[1], DRUM_LEN * 0.78))};
        float knob = 1.0 - smoothstep(0.06, 0.12, min(length(p-t1), length(p-t2)));
        col = mix(col, vec3(0.92,0.84,0.66), knob);
        rough = 0.35 + 0.25*n2 + knob*0.3;
        h = fbm(p*14.0)*0.006 + n2*0.003 - pore*0.002;
        emit = 0.08;
      `,
    });
  },
  inner(mode, extent) {
    return makeProcMaterial({
      key: 'tk-in',
      helpers,
      mode,
      extent,
      bump: 1.4,
      physical: { clearcoat: 0.35, clearcoatRoughness: 0.35, sheen: 0.4, sheenColor: new THREE.Color(1, 0.95, 0.85) },
      surf: /* glsl */ `
        vec2 s = tkSdf(p);
        float d = s.x;
        // white meat fibres running along the body
        float fib = vnoise(p*vec3(5.0, 70.0, 70.0) + fbm(p*4.0)*3.0);
        float fib2 = vnoise(p*vec3(12.0, 160.0, 160.0));
        float fibres = fib*0.65 + fib2*0.35;
        vec3 white = vec3(0.95,0.89,0.78);
        vec3 dark = vec3(0.78,0.58,0.44);
        col = mix(white, dark, s.y);
        col *= 0.86 + 0.2*fibres;
        // muscle separations
        vec4 m = voro(p*5.0);
        float sep = 1.0 - smoothstep(0.0, 0.06, abs(length(m.xyz) - 0.5));
        col = mix(col, col*0.9, sep*0.35);
        rough = 0.5 - fibres*0.15; emit = 0.15;
        h = fibres*0.003 - sep*0.002;
        // fat layer under the skin
        float fat = smoothstep(-0.06, -0.035, d);
        col = mix(col, vec3(0.98,0.85,0.55), fat*0.6);
        // roasted skin rim
        float skin = smoothstep(-0.03, -0.015, d);
        col = mix(col, vec3(0.62,0.3,0.07), skin);
        rough = mix(rough, 0.35, skin);
      `,
    });
  },
};
