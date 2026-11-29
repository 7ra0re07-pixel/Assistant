import type * as THREE from 'three';
import type { ProcMode } from '../materials/procedural';

/** Parameters of the per-food ASMR chop sound (synthesised with Web Audio). */
export interface SoundProfile {
  /** fundamental of the cleaver/board thud, Hz */
  thud: number;
  /** 0..1 amount of crispy crackles (apple, pineapple, roasted skin) */
  crunch: number;
  /** 0..1 amount of wet squelch (watermelon, orange) */
  juicy: number;
  /** centre frequency of the crunch grains, Hz */
  crunchFreq: number;
  /** 0..1 dull, soft flesh body (turkey, kiwi) */
  soft: number;
}

/**
 * One food = one config file. To add a new food, create a file exporting a
 * FoodDef and register it in `foods/index.ts`.
 */
export interface FoodDef {
  id: string;
  name: string;
  emoji: string;
  /** Watertight geometry, centred on the origin (position + normal attributes). */
  buildGeometry(): THREE.BufferGeometry;
  /** Optional non-cuttable decorations (stem, crown...) in food-local coordinates. */
  buildDecorations?(): THREE.Object3D[];
  /** Skin / rind material (applied to original surface). */
  outer(): THREE.Material;
  /**
   * Interior material factory. `mode` = 'mesh' for the cut faces, 'dice' for
   * the instanced cubes, 'pile' for the heap of fine bits.
   */
  inner(mode: ProcMode, extent: THREE.Vector3): THREE.Material;
  /** Colour of the juice droplets (sRGB hex). */
  juiceColor: number;
  /** Proportion of the bounding box really filled by the food. */
  fillFactor: number;
  sound: SoundProfile;
  /** Rest rotation around Y applied on the board, radians. */
  yaw?: number;
}
