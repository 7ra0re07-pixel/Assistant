import * as THREE from 'three';
import type { FoodDef } from './types';
import { makeProcMaterial } from '../materials/procedural';
import { radialGeometry, noise3 } from '../geometry';

const RX = 0.78, RY = 0.52, RZ = 0.55;

const helpers = /* glsl */ `
float kwR(vec3 p){ return length(p / vec3(${RX}, ${RY}, ${RZ})); }
// normalised distance from the long (X) axis inside the current section
float kwRa(vec3 p){
  float s = sqrt(max(1.0 - (p.x/${RX})*(p.x/${RX}), 0.02));
  return length(p.yz / vec2(${RY}, ${RZ})) / s;
}
`;

export const kiwi: FoodDef = {
  id: 'kiwi',
  name: 'Kiwi',
  emoji: '🥝',
  juiceColor: 0x8cc63a,
  fillFactor: 0.52,
  sound: { thud: 95, crunch: 0.1, juicy: 0.7, crunchFreq: 2400, soft: 0.6 },
  buildGeometry() {
    return radialGeometry((d) => {
      let r = 1 / Math.sqrt((d.x / RX) ** 2 + (d.y / RY) ** 2 + (d.z / RZ) ** 2);
      r *= 1 - 0.06 * Math.pow(Math.abs(d.x), 8); // blunt ends
      r *= 1 + 0.01 * noise3(d.x * 5, d.y * 5, d.z * 5);
      if (d.y < -0.85) r *= 1 - (-d.y - 0.85) * 0.25;
      return r;
    }, 96, 64);
  },
  outer() {
    return makeProcMaterial({
      key: 'kw-out',
      helpers,
      bump: 1.4,
      physical: { roughness: 0.95, sheen: 1.0, sheenRoughness: 0.6, sheenColor: new THREE.Color(0.75, 0.6, 0.38) },
      surf: /* glsl */ `
        float hair = fbm(p*vec3(160.0,160.0,160.0));
        col = mix(vec3(0.24,0.14,0.06), vec3(0.45,0.31,0.15), fbm(p*9.0));
        col *= 0.75 + 0.45*hair;
        // dark tips at both ends
        col = mix(col, vec3(0.12,0.07,0.03), smoothstep(0.9, 0.99, abs(p.x)/${RX}));
        rough = 0.92;
        h = hair*0.0025 + fbm(p*14.0)*0.002;
      `,
    });
  },
  inner(mode, extent) {
    return makeProcMaterial({
      key: 'kw-in',
      helpers,
      mode,
      extent,
      bump: 1.0,
      physical: { clearcoat: 0.85, clearcoatRoughness: 0.12, sheen: 0.3, sheenColor: new THREE.Color(0.8, 1, 0.6) },
      surf: /* glsl */ `
        float r = kwR(p);
        float ra = kwRa(p);
        float ang = atan(p.z, p.y);
        // radial streaks
        float rays = 0.5 + 0.5*sin(ang*70.0 + fbm(p*10.0)*6.0);
        vec3 inner = vec3(0.30,0.55,0.05);
        vec3 outerC = vec3(0.45,0.68,0.10);
        col = mix(inner, outerC, smoothstep(0.35, 0.95, ra));
        col *= 0.88 + 0.18*rays*smoothstep(0.3,0.5,ra);
        rough = 0.16; emit = 0.6;
        vec4 c = voro(p*60.0);
        h = -smoothstep(0.1,0.4,length(c.xyz))*0.0015;
        // creamy core with rays
        float coreR = 0.2 + 0.03*sin(ang*9.0);
        float core = 1.0 - smoothstep(coreR-0.03, coreR+0.01, ra);
        col = mix(col, vec3(0.93,0.95,0.72)*(0.9+0.1*rays), core); emit = mix(emit, 0.3, core);
        // black seeds ring, seeds elongated radially
        vec3 radial = normalize(vec3(0.0, p.y, p.z) + 1e-4);
        vec3 q = p*vec3(34.0,34.0,34.0);
        vec4 s = voro(q);
        float al = dot(s.xyz, radial);
        float sd = length(s.xyz - radial*al)/0.22 + abs(al)/0.48;
        float band = smoothstep(0.24, 0.3, ra)*(1.0 - smoothstep(0.42, 0.5, ra));
        if(band > 0.3 && s.w > 0.2 && sd < 1.0){
          col = vec3(0.03,0.025,0.01); rough = 0.12; emit = 0.0; h = (1.0-sd)*0.003;
        }
        // thin brown skin
        float skin = smoothstep(0.972, 0.988, r);
        col = mix(col, vec3(0.32,0.2,0.08), skin);
        col = mix(col, vec3(0.6,0.75,0.3), smoothstep(0.93,0.972,r)*(1.0-skin)*0.5);
      `,
    });
  },
};
