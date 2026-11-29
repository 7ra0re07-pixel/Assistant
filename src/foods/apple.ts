import * as THREE from 'three';
import type { FoodDef } from './types';
import { makeProcMaterial } from '../materials/procedural';
import { radialGeometry, noise3 } from '../geometry';

function appleRadius(d: THREE.Vector3): number {
  const y = d.y;
  const phi = Math.atan2(d.z, d.x);
  let r = 0.7;
  r *= 1 + 0.07 * y - 0.05 * y * y; // wider shoulders
  r *= 1 - 0.32 * Math.pow(THREE.MathUtils.smoothstep(y, 0.8, 1.0), 1.3); // stem cavity
  r *= 1 - 0.22 * THREE.MathUtils.smoothstep(-y, 0.86, 1.0); // calyx
  r *= 1 + 0.025 * Math.cos(5 * phi) * Math.max(0, -y); // 5 lobes at the bottom
  r *= 1 + 0.006 * noise3(d.x * 5, d.y * 5, d.z * 5);
  return r;
}

const helpers = /* glsl */ `
float apR(vec3 p){
  vec3 d = normalize(p + 1e-5);
  float y = d.y; float phi = atan(d.z, d.x);
  float r = 0.7;
  r *= 1.0 + 0.07*y - 0.05*y*y;
  r *= 1.0 - 0.32*pow(smoothstep(0.8, 1.0, y), 1.3);
  r *= 1.0 - 0.22*smoothstep(0.86, 1.0, -y);
  r *= 1.0 + 0.025*cos(5.0*phi)*max(0.0, -y);
  return length(p) / r;
}
`;

export const apple: FoodDef = {
  id: 'apple',
  name: 'Pomme',
  emoji: '🍎',
  juiceColor: 0xf3e6b0,
  fillFactor: 0.5,
  sound: { thud: 110, crunch: 1.0, juicy: 0.35, crunchFreq: 3800, soft: 0.0 },
  buildGeometry: () => radialGeometry(appleRadius, 96, 64),
  buildDecorations() {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.36, 0),
      new THREE.Vector3(0.01, 0.48, 0),
      new THREE.Vector3(0.05, 0.6, 0.01),
    ]);
    const g = new THREE.TubeGeometry(curve, 12, 0.022, 8, false);
    const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color: 0x4a3018, roughness: 0.75 }));
    return [m];
  },
  outer() {
    return makeProcMaterial({
      key: 'ap-out',
      helpers,
      bump: 0.5,
      physical: { clearcoat: 0.9, clearcoatRoughness: 0.18 },
      surf: /* glsl */ `
        vec3 d = normalize(p);
        float phi = atan(d.z, d.x);
        float streak = fbm(vec3(phi*7.0, d.y*1.5, 0.0) + fbm(p*3.0));
        vec3 red = vec3(0.42,0.02,0.02);
        vec3 bright = vec3(0.75,0.06,0.04);
        vec3 yel = vec3(0.75,0.55,0.12);
        col = mix(red, bright, smoothstep(0.35, 0.7, streak));
        col = mix(col, yel, smoothstep(0.62, 0.85, fbm(p*1.6 + 4.0))*0.65);
        // russet in stem cavity
        col = mix(col, vec3(0.45,0.38,0.12), smoothstep(0.88, 0.97, d.y));
        vec4 c = voro(p*28.0);
        float len = 1.0 - smoothstep(0.03, 0.12, length(c.xyz));
        col = mix(col, vec3(0.9,0.75,0.45), len*step(0.4, c.w)*0.8);
        rough = 0.28 + len*0.3;
        h = fbm(p*30.0)*0.0015;
      `,
    });
  },
  inner(mode, extent) {
    return makeProcMaterial({
      key: 'ap-in',
      helpers,
      mode,
      extent,
      bump: 0.7,
      physical: { clearcoat: 0.4, clearcoatRoughness: 0.3, sheen: 0.3, sheenColor: new THREE.Color(1, 1, 0.85) },
      surf: /* glsl */ `
        float r = apR(p);
        float rho = length(p.xz);
        float phi = atan(p.z, p.x);
        // cream flesh with fine cellular texture
        vec4 cl = voro(p*70.0);
        float ce = smoothstep(0.1, 0.45, length(cl.xyz));
        col = vec3(0.96,0.90,0.70) * (0.92 + 0.1*fbm(p*8.0));
        col *= 1.0 - ce*0.06;
        rough = 0.32 + ce*0.2; emit = 0.25; h = -ce*0.0012;
        // vascular ring (core line)
        float ring = 0.27*(1.0 + 0.12*cos(5.0*phi));
        float ringL = 1.0 - smoothstep(0.0, 0.01, abs(rho - ring));
        float yr = 1.0 - smoothstep(0.25, 0.42, abs(p.y - 0.02));
        col = mix(col, vec3(0.86,0.86,0.6), ringL*yr*0.8);
        // core: slightly greener, fibrous
        float inCore = (1.0 - smoothstep(ring-0.02, ring, rho))*yr;
        col = mix(col, vec3(0.93,0.92,0.72), inCore*0.5);
        // 5 carpels + seeds
        float sec = 6.2831853/5.0;
        float k = floor(phi/sec + 0.5);
        float dphi = phi - k*sec;
        float u = rho - 0.13; float v = rho*dphi; float w = p.y - 0.03;
        float carpel = length(vec3(u/0.075, v/0.04, w/0.12));
        if(carpel < 1.0){ col = mix(vec3(0.97,0.95,0.82), col, smoothstep(0.75,1.0,carpel)); rough = 0.2; emit = 0.1; }
        float seed = length(vec3(u/0.04, v/0.022, (w+0.01)/0.07));
        if(seed < 1.0){
          col = mix(vec3(0.20,0.09,0.03), vec3(0.42,0.22,0.08), seed);
          rough = 0.18; emit = 0.0; h = (1.0-seed)*0.003;
        }
        // red skin rim
        float skin = smoothstep(0.972, 0.99, r);
        col = mix(col, vec3(0.55,0.04,0.03), skin);
        col = mix(col, vec3(0.97,0.85,0.6), smoothstep(0.95,0.972,r)*(1.0-skin)*0.3);
      `,
    });
  },
};
