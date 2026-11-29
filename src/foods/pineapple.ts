import * as THREE from 'three';
import type { FoodDef } from './types';
import { makeProcMaterial } from '../materials/procedural';
import { radialGeometry, mulberry32 } from '../geometry';

const A = 0.55, B = 0.82, N = 3.0;

function superR(d: THREE.Vector3): number {
  const rho = Math.hypot(d.x, d.z);
  return Math.pow(Math.pow(rho / A, N) + Math.pow(Math.abs(d.y) / B, N), -1 / N);
}

const helpers = /* glsl */ `
float paR(vec3 p){
  float rho = length(p.xz);
  return pow(pow(rho/${A.toFixed(3)}, ${N.toFixed(1)}) + pow(abs(p.y)/${B.toFixed(3)}, ${N.toFixed(1)}), 1.0/${N.toFixed(1)});
}
// diamond lattice of fruitlets on the skin
vec3 paScale(vec3 p){
  float ang = atan(p.z, p.x);
  float u = ang/6.2831853*13.0;
  float v = p.y/0.13;
  vec2 st = vec2(u+v, u-v)*0.7071;
  vec2 f = fract(st) - 0.5;
  vec2 id = floor(st);
  float pyr = 1.0 - max(abs(f.x), abs(f.y))*2.0;
  return vec3(pyr, fh13(vec3(id, 3.0)), length(f));
}
`;

export const pineapple: FoodDef = {
  id: 'pineapple',
  name: 'Ananas',
  emoji: '🍍',
  juiceColor: 0xffd23a,
  fillFactor: 0.6,
  sound: { thud: 80, crunch: 0.7, juicy: 0.75, crunchFreq: 2200, soft: 0.1 },
  buildGeometry() {
    return radialGeometry((d) => {
      let r = superR(d);
      // scales relief
      const ang = Math.atan2(d.z, d.x);
      const u = (ang / (Math.PI * 2)) * 13;
      const v = (d.y * r) / 0.13;
      const s = (u + v) * 0.7071, t = (u - v) * 0.7071;
      const fx = s - Math.floor(s) - 0.5, fy = t - Math.floor(t) - 0.5;
      const pyr = 1 - Math.max(Math.abs(fx), Math.abs(fy)) * 2;
      const rhoW = Math.min(1, Math.hypot(d.x, d.z) * 1.4);
      r *= 1 + 0.025 * pyr * rhoW;
      return r;
    }, 104, 76);
  },
  buildDecorations() {
    const group = new THREE.Group();
    const rnd = mulberry32(7);
    const leafMat = new THREE.MeshPhysicalMaterial({
      color: 0x3d6b2a,
      roughness: 0.55,
      clearcoat: 0.3,
      side: THREE.DoubleSide,
    });
    for (let i = 0; i < 26; i++) {
      const len = 0.35 + rnd() * 0.45 * (i < 8 ? 1.2 : 0.8);
      const w = 0.06 + rnd() * 0.03;
      const shape = new THREE.Shape();
      shape.moveTo(-w / 2, 0);
      shape.quadraticCurveTo(-w * 0.6, len * 0.5, 0, len);
      shape.quadraticCurveTo(w * 0.6, len * 0.5, w / 2, 0);
      const g = new THREE.ShapeGeometry(shape, 8);
      // bend leaf outward
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      for (let k = 0; k < p.count; k++) {
        const y = p.getY(k);
        const x = p.getX(k);
        p.setZ(k, (y / len) ** 2 * len * 0.35 + Math.abs(x) * 0.4);
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, leafMat);
      const ang = rnd() * Math.PI * 2;
      const tilt = 0.25 + (1 - i / 26) * 0.1 + rnd() * 0.5;
      m.rotation.set(0, ang, 0, 'YXZ');
      m.rotateX(-tilt);
      m.position.set(0, B - 0.04, 0);
      m.castShadow = true;
      group.add(m);
    }
    return [group];
  },
  outer() {
    return makeProcMaterial({
      key: 'pa-out',
      helpers,
      bump: 1.0,
      physical: { clearcoat: 0.25, clearcoatRoughness: 0.5 },
      surf: /* glsl */ `
        vec3 sc = paScale(p);
        float pyr = sc.x;
        vec3 gold = mix(vec3(0.62,0.40,0.08), vec3(0.78,0.55,0.12), sc.y);
        vec3 green = vec3(0.28,0.30,0.06);
        col = mix(vec3(0.12,0.08,0.02), gold, smoothstep(0.02, 0.25, pyr));
        col = mix(col, green, smoothstep(0.75,0.95,fbm(p*3.0+sc.y))*0.6);
        // central eye with a spiky brown tip
        float eye = 1.0 - smoothstep(0.05, 0.13, sc.z);
        col = mix(col, vec3(0.25,0.14,0.05), eye);
        col *= 0.85 + 0.25*fbm(p*40.0);
        // green-ish near the base & crown
        col = mix(col, vec3(0.35,0.35,0.1), smoothstep(0.65, 0.8, abs(p.y))*0.5);
        rough = 0.55 + 0.3*(1.0-pyr);
        h = pyr*0.004 - eye*0.002 + fbm(p*50.0)*0.0015;
      `,
    });
  },
  inner(mode, extent) {
    return makeProcMaterial({
      key: 'pa-in',
      helpers,
      mode,
      extent,
      bump: 1.2,
      physical: { clearcoat: 0.7, clearcoatRoughness: 0.2, sheen: 0.3, sheenColor: new THREE.Color(1, 0.95, 0.6) },
      surf: /* glsl */ `
        float r = paR(p);
        float rho = length(p.xz);
        float ang = atan(p.z, p.x);
        // radial fibres
        float fib = vnoise(vec3(ang*55.0, rho*6.0, p.y*7.0));
        float fib2 = vnoise(vec3(ang*140.0, rho*14.0, p.y*18.0));
        col = mix(vec3(0.98,0.74,0.12), vec3(1.0,0.86,0.30), fib*0.7+fib2*0.3);
        rough = 0.2 + 0.15*fib2; emit = 0.5; h = (fib*0.6+fib2*0.4)*0.003;
        // core
        float core = 1.0 - smoothstep(0.11, 0.15, rho + (fbm(p*8.0)-0.5)*0.02);
        col = mix(col, vec3(0.99,0.92,0.62)*(0.9+0.1*fib2), core); rough = mix(rough, 0.45, core); emit*=1.0-core*0.5;
        // eye pockets near the rind
        vec3 sc = paScale(p / max(r,0.01));
        float eyes = (1.0 - smoothstep(0.08, 0.18, sc.z)) * smoothstep(0.82, 0.9, r);
        col = mix(col, vec3(0.45,0.28,0.08), eyes);
        float rind = smoothstep(0.92, 0.95, r);
        col = mix(col, mix(vec3(0.75,0.62,0.25), vec3(0.4,0.3,0.1), smoothstep(0.95,1.0,r)), rind);
        rough = mix(rough, 0.6, rind); emit *= 1.0-rind;
      `,
    });
  },
};
