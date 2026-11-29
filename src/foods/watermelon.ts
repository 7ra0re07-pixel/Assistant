import * as THREE from 'three';
import type { FoodDef } from './types';
import { makeProcMaterial } from '../materials/procedural';
import { radialGeometry, noise3 } from '../geometry';

const R = new THREE.Vector3(1.0, 0.7, 0.72);

const helpers = /* glsl */ `
float wmR(vec3 p){ return length(p / vec3(${R.x}, ${R.y}, ${R.z})); }
`;

export const watermelon: FoodDef = {
  id: 'watermelon',
  name: 'Pastèque',
  emoji: '🍉',
  juiceColor: 0xd8203a,
  fillFactor: 0.52,
  sound: { thud: 70, crunch: 0.45, juicy: 1.0, crunchFreq: 2600, soft: 0.2 },
  buildGeometry() {
    return radialGeometry((d) => {
      const base = 1 / Math.sqrt((d.x / R.x) ** 2 + (d.y / R.y) ** 2 + (d.z / R.z) ** 2);
      let r = base * (1 + 0.012 * noise3(d.x * 3, d.y * 3, d.z * 3));
      if (d.y < -0.75) r *= 1 - (-d.y - 0.75) * 0.25; // resting flat spot
      return r;
    }, 96, 64);
  },
  outer() {
    return makeProcMaterial({
      key: 'wm-out',
      helpers,
      bump: 0.6,
      physical: { clearcoat: 0.45, clearcoatRoughness: 0.35, sheen: 0.2 },
      surf: /* glsl */ `
        float a = atan(p.z, p.y);
        float w = fbm(p*2.5)*2.2 + fbm(p*9.0)*0.5;
        float s = sin(a*8.0 + w*1.6 + p.x*0.6);
        float stripe = smoothstep(-0.15, 0.35, s);
        vec3 dark = vec3(0.025, 0.11, 0.025);
        vec3 light = vec3(0.20, 0.42, 0.10);
        col = mix(light, dark, stripe);
        col *= 0.8 + 0.4*fbm(p*25.0);
        // yellow field spot underneath
        col = mix(col, vec3(0.75,0.6,0.25), smoothstep(-0.45,-0.68,p.y)*0.8*smoothstep(0.3,0.6,fbm(p*4.0)));
        rough = 0.38 + 0.15*fbm(p*30.0);
        h = fbm(p*40.0)*0.004 + vnoise(p*8.0)*0.003;
      `,
    });
  },
  inner(mode, extent) {
    return makeProcMaterial({
      key: 'wm-in',
      helpers,
      mode,
      extent,
      bump: 0.8,
      physical: { clearcoat: 0.6, clearcoatRoughness: 0.2, sheen: 0.3, sheenColor: new THREE.Color(1, 0.6, 0.6) },
      surf: /* glsl */ `
        float r = wmR(p);
        float wob = (fbm(p*6.0)-0.5)*0.02;
        // flesh: red with crystalline cells
        vec4 cell = voro(p*38.0);
        float edge = smoothstep(0.0, 0.35, length(cell.xyz));
        vec3 red = mix(vec3(0.85,0.06,0.10), vec3(0.98,0.18,0.20), cell.w);
        red *= 0.85 + 0.25*fbm(p*5.0);
        vec3 flesh = mix(red*1.15, red*0.9, edge);
        // paler heart in the centre, more white near rind
        flesh = mix(flesh, vec3(1.0,0.55,0.55), smoothstep(0.72,0.86,r+wob)*0.6);
        col = flesh; rough = 0.22 + 0.2*edge; emit = 0.35; h = -edge*0.003;
        // seeds
        vec4 sd = voro(p*7.0);
        vec3 q = sd.xyz; vec3 dir = normalize(vec3(p.x*0.3, p.y, p.z)+1e-4);
        float along = dot(q, dir);
        float d = length(q - dir*along) / 0.07 + abs(along)/0.13;
        float band = smoothstep(0.28,0.38,r)*(1.0-smoothstep(0.66,0.74,r));
        if(sd.w > 0.35 && band > 0.5 && d < 1.0){
          col = mix(vec3(0.02,0.012,0.01), vec3(0.22,0.12,0.06), smoothstep(0.6,1.0,d));
          rough = 0.15; emit = 0.0; h = (1.0-d)*0.004;
        } else if(sd.w > 0.35 && band > 0.5 && d < 1.25){
          col *= 0.75; // seed pocket
        }
        // white-green rind band
        float t1 = smoothstep(0.865, 0.905, r+wob);
        col = mix(col, mix(vec3(0.95,0.93,0.78), vec3(0.72,0.86,0.55), smoothstep(0.9,0.96,r)), t1);
        rough = mix(rough, 0.45, t1); emit *= 1.0-t1;
        // outer dark green skin
        float t2 = smoothstep(0.965, 0.98, r);
        col = mix(col, vec3(0.05,0.2,0.04), t2);
      `,
    });
  },
};
