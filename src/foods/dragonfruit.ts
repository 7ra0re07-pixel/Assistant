import * as THREE from 'three';
import type { FoodDef } from './types';
import { makeProcMaterial } from '../materials/procedural';
import { radialGeometry, noise3 } from '../geometry';

const RX = 1.0, RY = 0.6, RZ = 0.64;
const ROW = 0.34; // bract rows along the fruit
const PER_RING = 5;

/** taper toward the stem end (+X) */
function taper(x: number) {
  return 1 - 0.35 * THREE.MathUtils.smoothstep(x, 0.35, 1.0);
}

/** bract (scale) field: x = lift 0..1 inside a bract, y = tip factor */
function bract(x: number, y: number, z: number): [number, number] {
  const theta = Math.atan2(z, y);
  const xn = (x + 2) / ROW;
  const row = Math.floor(xn);
  const u = (theta / (Math.PI * 2)) * PER_RING - (row % 2) * 0.5;
  const across = u - Math.round(u);
  const along = xn - row - 0.5; // -0.5 base → +0.5 tip (toward the stem)
  const w = 0.42 * (0.5 - along);
  if (Math.abs(across) > w || x > 0.92 || x < -0.85) return [0, 0];
  const edge = 1 - Math.abs(across) / Math.max(w, 1e-3);
  return [Math.min(1, edge * 3) * (along + 0.5), along + 0.5];
}

const helpers = /* glsl */ `
float dfR(vec3 p){
  float t = 1.0 - 0.35*smoothstep(0.35, 1.0, p.x);
  return length(p / vec3(${RX}, ${RY} * t, ${RZ} * t));
}
// x: inside-bract lift, y: along (0 base .. 1 tip), z: edge distance
vec3 dfBract(vec3 p){
  float theta = atan(p.z, p.y);
  float xn = (p.x + 2.0) / ${ROW.toFixed(3)};
  float row = floor(xn);
  float u = theta / 6.2831853 * ${PER_RING.toFixed(1)} - mod(row, 2.0) * 0.5;
  float across = u - floor(u + 0.5);
  float along = xn - row - 0.5;
  float w = 0.42 * (0.5 - along);
  float inside = step(abs(across), w) * step(p.x, 0.92) * step(-0.85, p.x);
  float edge = 1.0 - abs(across) / max(w, 1e-3);
  return vec3(inside * min(1.0, edge * 3.0) * (along + 0.5), along + 0.5, inside * edge);
}
`;

export const dragonfruit: FoodDef = {
  id: 'dragonfruit',
  name: 'Fruit du dragon',
  emoji: '🐉',
  juiceColor: 0xf4e4ec,
  fillFactor: 0.388, // measured on the reference video (1 000 cuts → ≈ 14 486 000 cubes)
  sound: { thud: 85, crunch: 0.3, juicy: 0.65, crunchFreq: 2800, soft: 0.45 },
  buildGeometry() {
    return radialGeometry((d) => {
      // ellipsoid radius along d, with taper
      let r = 1 / Math.sqrt((d.x / RX) ** 2 + (d.y / RY) ** 2 + (d.z / RZ) ** 2);
      const px = d.x * r;
      const t = taper(px);
      r = 1 / Math.sqrt((d.x / RX) ** 2 + (d.y / (RY * t)) ** 2 + (d.z / (RZ * t)) ** 2);
      const p = d.clone().multiplyScalar(r);
      const [lift] = bract(p.x, p.y, p.z);
      r *= 1 + 0.075 * lift + 0.01 * noise3(p.x * 6, p.y * 6, p.z * 6);
      if (d.y < -0.8) r *= 1 - (-d.y - 0.8) * 0.3;
      return r;
    }, 160, 110);
  },
  buildDecorations() {
    // short green stem at the tip
    const g = new THREE.CylinderGeometry(0.05, 0.11, 0.22, 16);
    g.rotateZ(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color: 0x6f9a2a, roughness: 0.6, clearcoat: 0.3 }));
    m.position.set(RX * 0.98 + 0.06, 0, 0);
    return [m];
  },
  outer() {
    return makeProcMaterial({
      key: 'df-out',
      helpers,
      bump: 0.8,
      physical: { clearcoat: 0.6, clearcoatRoughness: 0.25, sheen: 0.3, sheenColor: new THREE.Color(1, 0.6, 0.8) },
      surf: /* glsl */ `
        vec3 b = dfBract(p);
        vec3 pink = mix(vec3(0.86,0.06,0.42), vec3(0.98,0.24,0.58), fbm(p*4.0));
        pink *= 0.9 + 0.15*fbm(p*25.0);
        col = pink;
        rough = 0.32;
        if (b.z > 0.0) {
          // bract: pink at the base, lime green toward the tip
          vec3 green = mix(vec3(0.55,0.78,0.12), vec3(0.85,0.9,0.25), b.y);
          col = mix(pink * 1.05, green, smoothstep(0.35, 0.75, b.y));
          col *= 0.85 + 0.15 * smoothstep(0.0, 0.25, b.z);
          rough = 0.38;
        }
        // stem end turns green
        col = mix(col, vec3(0.45,0.65,0.15), smoothstep(0.85, 1.0, p.x) * 0.8);
        h = b.x * 0.01 + fbm(p*40.0)*0.001;
      `,
    });
  },
  inner(mode, extent) {
    return makeProcMaterial({
      key: 'df-in',
      helpers,
      mode,
      extent,
      bump: 1.0,
      physical: { clearcoat: 0.7, clearcoatRoughness: 0.18, sheen: 0.3, sheenColor: new THREE.Color(1, 1, 1) },
      surf: /* glsl */ `
        float r = dfR(p);
        vec4 c = voro(p*70.0);
        float ce = smoothstep(0.1, 0.5, length(c.xyz));
        col = vec3(0.97,0.96,0.93) * (0.93 + 0.08*fbm(p*9.0));
        col *= 1.0 - ce * 0.05;
        rough = 0.22 + ce * 0.15; emit = 0.35; h = -ce * 0.001;
        // tiny black seeds everywhere in the flesh
        vec4 s = voro(p*42.0);
        float sd = length(s.xyz * vec3(1.0, 1.0, 1.0));
        if (s.w > 0.25 && sd < 0.16 && r < 0.93) {
          col = vec3(0.03,0.025,0.02); rough = 0.15; emit = 0.0; h = 0.0015;
        }
        // pinkish layer under the skin and magenta skin
        col = mix(col, vec3(0.98,0.8,0.88), smoothstep(0.9, 0.95, r) * 0.6);
        float skin = smoothstep(0.95, 0.965, r);
        col = mix(col, vec3(0.88,0.1,0.45), skin);
        rough = mix(rough, 0.35, skin); emit *= 1.0 - skin;
      `,
    });
  },
};
