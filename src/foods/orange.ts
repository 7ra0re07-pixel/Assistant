import * as THREE from 'three';
import type { FoodDef } from './types';
import { makeProcMaterial } from '../materials/procedural';
import { radialGeometry, noise3 } from '../geometry';

const RAD = 0.72;
const SQ = 0.93; // slight vertical squash

const helpers = /* glsl */ `
float orR(vec3 p){ return length(p / vec3(${RAD}, ${RAD * SQ}, ${RAD})); }
`;

export const orange: FoodDef = {
  id: 'orange',
  name: 'Orange',
  emoji: '🍊',
  juiceColor: 0xff8a10,
  fillFactor: 0.52,
  sound: { thud: 90, crunch: 0.15, juicy: 0.9, crunchFreq: 3200, soft: 0.3 },
  buildGeometry() {
    return radialGeometry((d) => {
      let r = RAD / Math.sqrt(d.x * d.x + (d.y / SQ) ** 2 + d.z * d.z);
      r *= 1 + 0.008 * noise3(d.x * 4, d.y * 4, d.z * 4);
      if (d.y < -0.85) r *= 1 - (-d.y - 0.85) * 0.25;
      return r;
    }, 96, 64);
  },
  buildDecorations() {
    // tiny stem scar
    const g = new THREE.CylinderGeometry(0.035, 0.05, 0.03, 12);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x5d6b1a, roughness: 0.8 }));
    m.position.set(0, RAD * SQ - 0.005, 0);
    return [m];
  },
  outer() {
    return makeProcMaterial({
      key: 'or-out',
      helpers,
      bump: 1.2,
      physical: { clearcoat: 0.55, clearcoatRoughness: 0.3 },
      surf: /* glsl */ `
        vec4 c = voro(p*55.0);
        float pore = 1.0 - smoothstep(0.05, 0.3, length(c.xyz));
        col = mix(vec3(1.0,0.36,0.02), vec3(0.95,0.48,0.05), fbm(p*6.0));
        col *= 0.92 + 0.12*fbm(p*30.0);
        col *= 1.0 - pore*0.18;
        rough = 0.42 + pore*0.2;
        h = -pore*0.004 + fbm(p*20.0)*0.002;
      `,
    });
  },
  inner(mode, extent) {
    return makeProcMaterial({
      key: 'or-in',
      helpers,
      mode,
      extent,
      bump: 1.0,
      physical: { clearcoat: 0.8, clearcoatRoughness: 0.15, sheen: 0.4, sheenColor: new THREE.Color(1, 0.7, 0.3) },
      surf: /* glsl */ `
        float r = orR(p);
        float rho = length(p.xz) / ${RAD.toFixed(3)};
        float ang = atan(p.z, p.x);
        float N = 11.0;
        float sa = ang * N / 6.2831853 + fbm(p*3.0)*0.25;
        float fs = fract(sa) - 0.5;
        float segId = floor(sa);
        // membrane between segments: width grows with radius
        float mem = 1.0 - smoothstep(0.0, 0.012/max(rho,0.05)*N*0.25, abs(fs)*rho);
        // juice vesicles elongated radially
        vec3 radial = normalize(vec3(p.x, 0.0, p.z) + 1e-4);
        vec3 q = p*45.0; q -= radial*dot(q, radial)*0.65;
        vec4 v = voro(q + segId*3.1);
        float ve = smoothstep(0.1, 0.45, length(v.xyz));
        vec3 flesh = mix(vec3(1.0,0.50,0.03), vec3(1.0,0.66,0.12), v.w);
        flesh = mix(flesh*1.1, flesh*0.78, ve);
        col = flesh; rough = 0.15 + ve*0.15; emit = 0.55; h = -ve*0.0025;
        col = mix(col, vec3(1.0,0.86,0.62), mem*0.85); emit *= 1.0 - mem*0.6;
        // core pith
        float core = 1.0 - smoothstep(0.06, 0.1, rho + (fbm(p*12.0)-0.5)*0.03);
        col = mix(col, vec3(0.98,0.93,0.78), core); rough = mix(rough, 0.6, core);
        // white albedo layer
        float pith = smoothstep(0.82, 0.85, r + (fbm(p*10.0)-0.5)*0.015);
        col = mix(col, vec3(0.99,0.93,0.76)*(0.9+0.1*fbm(p*40.0)), pith);
        rough = mix(rough, 0.7, pith); emit *= 1.0-pith;
        // zest
        float zest = smoothstep(0.945, 0.96, r);
        col = mix(col, vec3(1.0,0.42,0.03), zest);
      `,
    });
  },
};
