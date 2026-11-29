import * as THREE from 'three';

/**
 * Procedural "volumetric" food materials.
 *
 * Every food describes its look as GLSL functions of the OBJECT-SPACE position:
 *
 *   void surf(vec3 p, inout vec3 col, inout float rough, inout float h, inout float emit)
 *
 *  - col   : albedo (linear)
 *  - rough : roughness
 *  - h     : height used for procedural bump mapping (world units-ish)
 *  - emit  : fake subsurface / translucency glow (0..1)
 *
 * Because colours are a function of the 3D position inside the food, any face
 * produced by a CSG cut automatically shows a coherent interior (rind, pith,
 * seeds, fibres...). The same function also colours the instanced dice
 * (origin + local position) and the final purée.
 */

export const GLSL_NOISE = /* glsl */ `
float fh13(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
vec3 fh33(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float vnoise(vec3 p){
  vec3 i = floor(p); vec3 f = fract(p); f = f*f*(3.0-2.0*f);
  float a = fh13(i), b = fh13(i+vec3(1,0,0)), c = fh13(i+vec3(0,1,0)), d = fh13(i+vec3(1,1,0));
  float e = fh13(i+vec3(0,0,1)), g = fh13(i+vec3(1,0,1)), k = fh13(i+vec3(0,1,1)), l = fh13(i+vec3(1,1,1));
  return mix(mix(mix(a,b,f.x),mix(c,d,f.x),f.y), mix(mix(e,g,f.x),mix(k,l,f.x),f.y), f.z);
}
float fbm(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s += a*vnoise(p); p = p*2.03 + vec3(1.7,9.2,3.1); a *= 0.5; } return s/0.97; }
float fbm3(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<3;i++){ s += a*vnoise(p); p = p*2.07 + vec3(4.1,2.3,7.7); a *= 0.5; } return s/0.875; }
// Voronoi: xyz = vector from nearest feature point to p, w = cell id hash
vec4 voro(vec3 p){
  vec3 i = floor(p); vec3 f = fract(p);
  float best = 8.0; vec3 bv = vec3(0.0); float id = 0.0;
  for(int z=-1; z<=1; z++) for(int y=-1; y<=1; y++) for(int x=-1; x<=1; x++){
    vec3 g = vec3(float(x),float(y),float(z));
    vec3 o = fh33(i+g);
    vec3 r = f - (g + o);
    float d = dot(r,r);
    if(d < best){ best = d; bv = r; id = fh13(i+g+17.0); }
  }
  return vec4(bv, id);
}
float sat(float x){ return clamp(x, 0.0, 1.0); }
`;

export interface ProcMaterialOptions {
  key: string;
  /** body of `void surf(vec3 p, inout vec3 col, inout float rough, inout float h, inout float emit)` */
  surf: string;
  /** extra GLSL helpers (shape functions...) */
  helpers?: string;
  bump?: number;
  physical?: THREE.MeshPhysicalMaterialParameters;
  /** kept for API compatibility (all foods now render through 'mesh') */
  mode?: 'mesh' | 'dice' | 'mash';
  extent?: THREE.Vector3;
}

/** Uniforms shared by every material of the current food (cut grooves, mince, slump). */
export interface CutUniforms {
  uBoxMin: { value: THREE.Vector3 };
  uBoxSize: { value: THREE.Vector3 };
  /** cuts per axis (x, y, z); grooves are drawn for y and z (x cuts are real geometry) */
  uCounts: { value: THREE.Vector3 };
  /** 0..1 how minced the food is */
  uMince: { value: number };
  /** size of a mince cell, local units */
  uCell: { value: number };
  /** 0..1 how much the minced food slumps on the board */
  uSink: { value: number };
}

export function makeCutUniforms(): CutUniforms {
  return {
    uBoxMin: { value: new THREE.Vector3() },
    uBoxSize: { value: new THREE.Vector3(1, 1, 1) },
    uCounts: { value: new THREE.Vector3() },
    uMince: { value: 0 },
    uCell: { value: 0.05 },
    uSink: { value: 0 },
  };
}

/**
 * Make `mat` show cut grooves and the progressive mince. `inner` provides the
 * interior colour function (the grooves and minced bits reveal the inside).
 */
export function attachCutFx(mat: THREE.Material, inner: THREE.Material, uniforms: CutUniforms) {
  mat.userData.cutfx = { inner, uniforms };
  mat.needsUpdate = true;
}

const CUTFX_VERTEX = /* glsl */ `
  {
    vec3 bp = (position - uBoxMin) / uBoxSize;
    float mV = clamp(uMince * 1.35 - bp.x * 0.35, 0.0, 1.0);
    transformed += normal * (vnoise(position * 28.0) - 0.5) * 0.03 * mV;
    float hy = clamp(bp.y, 0.0, 1.0);
    transformed.y = uBoxMin.y + (transformed.y - uBoxMin.y) * (1.0 - uSink * 0.22);
    vec3 c = uBoxMin + uBoxSize * 0.5;
    transformed.xz = c.xz + (transformed.xz - c.xz) * (1.0 + uSink * 0.1 * (1.0 - hy));
  }
`;

const CUTFX_FRAGMENT = /* glsl */ `
  {
    vec3 bp = vFoodPos - uBoxMin;
    // --- grooves left by the cleaver on the Y and Z axes
    float line = 0.0;
    for (int j = 1; j < 3; j++) {
      float c = uCounts[j];
      if (c < 0.5) continue;
      float sp = uBoxSize[j] / (c + 1.0);
      float t = bp[j] / sp;
      float f = fract(t);
      float dist = min(f, 1.0 - f) * sp;
      float aa = fwidth(vFoodPos[j]) + 1e-5;
      float w = 0.0011;
      float l = 1.0 - smoothstep(w, w + aa * 1.5, dist);
      l *= step(0.5, t) * step(t, c + 0.5);
      // grooves fade when they get denser than a pixel (mince takes over)
      l *= clamp(sp / (aa * 3.0), 0.0, 1.0);
      line = max(line, l);
    }
    line *= 1.0 - uMince;
    if (line > 0.001) {
      vec3 ic = vec3(1.0); float ir = 0.5, ih = 0.0, ie = 0.0;
      surfIn(vFoodPos, ic, ir, ih, ie);
      fCol = mix(fCol, mix(fCol * 0.28, ic * 0.5, 0.35), line);
      fRough = mix(fRough, 0.7, line);
      fH -= line * 0.0008;
    }
    // --- mince: the surface turns into tiny chopped bits of the interior
    float m = clamp(uMince * 1.35 - (bp.x / uBoxSize.x) * 0.35, 0.0, 1.0);
    if (m > 0.001) {
      vec4 v = voro(vFoodPos / uCell);
      vec3 cell = vFoodPos - v.xyz * uCell;
      if (v.w < m * 1.08 - 0.04) {
        // each bit of mince shows the interior of a random point inside the food
        vec3 cid = floor(cell / uCell);
        vec3 ctr = uBoxMin + uBoxSize * 0.5;
        vec3 sp = ctr + (fh33(cid + 5.0) - 0.5) * uBoxSize * vec3(0.55, 0.5, 0.55);
        vec3 ic = vec3(1.0); float ir = 0.5, ih = 0.0, ie = 0.0;
        surfIn(sp, ic, ir, ih, ie);
        float edge = smoothstep(0.25, 0.6, length(v.xyz));
        ic *= 0.97 + 0.1 * fh13(cid + 9.0);
        fCol = ic * (1.0 - edge * 0.12);
        fRough = 0.42 + edge * 0.15;
        fH = (1.0 - edge) * uCell * 0.25;
        fEmit = ie * 0.6;
      }
    }
  }
`;

export function makeProcMaterial(o: ProcMaterialOptions): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    roughness: 0.5,
    metalness: 0,
    ...o.physical,
  });
  const bump = o.bump ?? 1;
  mat.userData.surf = o.surf;
  mat.userData.helpers = o.helpers ?? '';
  mat.customProgramCacheKey = () => `food-${o.key}-${mat.userData.cutfx ? 'fx' : 'plain'}`;
  mat.onBeforeCompile = (shader) => {
    const fx = mat.userData.cutfx as { inner: THREE.Material; uniforms: CutUniforms } | undefined;
    const innerSurf: string = fx ? fx.inner.userData.surf ?? o.surf : o.surf;
    const innerHelpers: string = fx ? fx.inner.userData.helpers ?? '' : '';
    const uniDecl = fx
      ? 'uniform vec3 uBoxMin; uniform vec3 uBoxSize; uniform vec3 uCounts; uniform float uMince; uniform float uCell; uniform float uSink;'
      : '';
    if (fx) Object.assign(shader.uniforms, fx.uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vFoodPos;
         ${fx ? uniDecl + GLSL_NOISE : ''}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vFoodPos = position;
         ${fx ? CUTFX_VERTEX : ''}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vFoodPos;
         ${uniDecl}
         ${GLSL_NOISE}
         ${o.helpers ?? ''}
         ${fx && innerHelpers !== (o.helpers ?? '') ? innerHelpers : ''}
         void surf(vec3 p, inout vec3 col, inout float rough, inout float h, inout float emit){
           ${o.surf}
         }
         ${fx ? `void surfIn(vec3 p, inout vec3 col, inout float rough, inout float h, inout float emit){ ${innerSurf} }` : ''}
         vec3 perturbFood(vec3 surf_pos, vec3 surf_norm, float hgt, float fd){
           vec3 dpx = dFdx(surf_pos); vec3 dpy = dFdy(surf_pos);
           float lx = max(length(dpx), 1e-6); float ly = max(length(dpy), 1e-6);
           vec2 dH = vec2(dFdx(hgt)/lx, dFdy(hgt)/ly) * ${bump.toFixed(4)};
           dH = clamp(dH, vec2(-3.0), vec2(3.0));
           vec3 sx = dpx / lx; vec3 sy = dpy / ly;
           vec3 R1 = cross(sy, surf_norm); vec3 R2 = cross(surf_norm, sx);
           float det = dot(sx, R1) * fd;
           vec3 grad = sign(det) * (dH.x * R1 + dH.y * R2);
           return normalize(abs(det) * surf_norm - grad);
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 fCol = vec3(1.0); float fRough = roughness; float fH = 0.0; float fEmit = 0.0;
         surf(vFoodPos, fCol, fRough, fH, fEmit);
         ${fx ? CUTFX_FRAGMENT : ''}
         fCol = pow(max(fCol, vec3(0.0)), vec3(2.2)); // colours authored in sRGB
         diffuseColor.rgb *= fCol;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = fRough;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         normal = perturbFood(-vViewPosition, normal, fH, faceDirection);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         totalEmissiveRadiance += fCol * fEmit * 0.35;`,
      );
  };
  return mat;
}

/** Simple canvas texture helper */
export function canvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  srgb = true,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
