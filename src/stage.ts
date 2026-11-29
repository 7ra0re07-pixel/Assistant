import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const BOARD = { w: 3.4, d: 2.6, h: 0.14 };
/** the board and the food sit at a 3/4 angle, like in the videos */
export const BOARD_YAW = 0.38;

export interface QualityLevel {
  name: string;
  dpr: number;
  ao: boolean;
  dof: boolean;
  shadow: number;
}

export const QUALITY: QualityLevel[] = [
  { name: 'Basse', dpr: 0.75, ao: false, dof: false, shadow: 512 },
  { name: 'Moyenne', dpr: 1.0, ao: false, dof: false, shadow: 1024 },
  { name: 'Haute', dpr: 1.5, ao: true, dof: false, shadow: 1024 },
  { name: 'Ultra', dpr: 2.0, ao: true, dof: true, shadow: 2048 },
];

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  key: THREE.DirectionalLight;
  private renderPass: RenderPass;
  private ao: GTAOPass;
  private bokeh: BokehPass;
  private output: OutputPass;
  camBase = new THREE.Vector3(0.15, 3.4, 5.6);
  camTarget = new THREE.Vector3(0, 0.5, 0);
  /** board-aligned frame: y = 0 on the board top */
  boardFrame = new THREE.Group();
  shake = 0;
  quality = 2;
  width = 1;
  height = 1;

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera(36, 9 / 16, 0.1, 50);
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camTarget);

    this.scene.background = new THREE.Color(0x8a8b8d);

    // lights: soft key + fill, HDRI does the rest
    this.key = new THREE.DirectionalLight(0xfff3e6, 2.2);
    this.key.position.set(-2.2, 5.5, 3.2);
    this.key.castShadow = true;
    const sc = this.key.shadow.camera;
    sc.left = -2.4; sc.right = 2.4; sc.top = 2.4; sc.bottom = -2.4; sc.near = 1; sc.far = 14;
    this.key.shadow.radius = 6;
    this.key.shadow.blurSamples = 16;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.scene.add(this.key);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
    fill.position.set(3, 2, 2);
    this.scene.add(fill);

    this.buildSet();

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.ao = new GTAOPass(this.scene, this.camera, 512, 512);
    this.ao.blendIntensity = 0.7;
    this.ao.updateGtaoMaterial({ radius: 0.18, distanceExponent: 1.5, thickness: 1.0, scale: 1.0 });
    this.bokeh = new BokehPass(this.scene, this.camera, { focus: 6.3, aperture: 0.0012, maxblur: 0.006 });
    this.output = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.ao);
    this.composer.addPass(this.bokeh);
    this.composer.addPass(this.output);
  }

  async loadEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    try {
      const base = import.meta.env.BASE_URL + 'hdri/brown_photostudio_02_1k.hdr';
      // some static hosts refuse the .hdr type: a binary-safe copy is tried as a fallback
      const hdr = await new HDRLoader().loadAsync(base).catch(() => new HDRLoader().loadAsync(base + '.wasm'));
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      this.scene.environment = pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
    } catch (e) {
      console.warn('HDRI failed, falling back to RoomEnvironment', e);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    }
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();
  }

  private buildSet() {
    const tl = new THREE.TextureLoader();
    const load = (url: string, srgb: boolean, rep: [number, number]) => {
      const t = tl.load(url);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rep[0], rep[1]);
      t.anisotropy = 8;
      return t;
    };

    // light wood cutting board (Poly Haven ash veneer)
    const woodMat = new THREE.MeshPhysicalMaterial({
      map: load(import.meta.env.BASE_URL + 'textures/ash_veneer_diff_1k.jpg', true, [1.2, 1]),
      normalMap: load(import.meta.env.BASE_URL + 'textures/ash_veneer_nor_gl_1k.jpg', false, [1.2, 1]),
      roughnessMap: load(import.meta.env.BASE_URL + 'textures/ash_veneer_rough_1k.jpg', false, [1.2, 1]),
      roughness: 0.85,
      color: new THREE.Color(1.08, 1.0, 0.9),
      clearcoat: 0.08,
      clearcoatRoughness: 0.6,
    });
    woodMat.normalScale.set(0.6, 0.6);
    const board = new THREE.Mesh(new RoundedBoxGeometry(BOARD.w, BOARD.h, BOARD.d, 4, 0.05), woodMat);
    board.position.y = -BOARD.h / 2;
    board.receiveShadow = true;
    board.castShadow = true;
    this.boardFrame.rotation.y = BOARD_YAW;
    this.boardFrame.add(board);
    this.scene.add(this.boardFrame);

    // counter top under the board
    const counter = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 10),
      new THREE.MeshStandardMaterial({ color: 0x2c2926, roughness: 0.6 }),
    );
    counter.rotation.x = -Math.PI / 2;
    counter.position.y = -BOARD.h;
    counter.receiveShadow = true;
    this.scene.add(counter);

    // grey wall (Poly Haven concrete wall 004)
    const wallMat = new THREE.MeshStandardMaterial({
      map: load(import.meta.env.BASE_URL + 'textures/concrete_wall_004_diff_1k.jpg', true, [2.5, 2.5]),
      normalMap: load(import.meta.env.BASE_URL + 'textures/concrete_wall_004_nor_gl_1k.jpg', false, [2.5, 2.5]),
      roughnessMap: load(import.meta.env.BASE_URL + 'textures/concrete_wall_004_rough_1k.jpg', false, [2.5, 2.5]),
      color: new THREE.Color(0.62, 0.63, 0.65),
    });
    wallMat.normalScale.set(0.4, 0.4);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), wallMat);
    wall.position.set(0, 3.2, -2.2);
    wall.receiveShadow = true;
    this.scene.add(wall);
  }

  setQuality(level: number) {
    this.quality = THREE.MathUtils.clamp(level, 0, QUALITY.length - 1);
    const q = QUALITY[this.quality];
    this.ao.enabled = q.ao;
    this.bokeh.enabled = q.dof;
    if (this.key.shadow.mapSize.x !== q.shadow) {
      this.key.shadow.mapSize.set(q.shadow, q.shadow);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
    this.resize(this.width, this.height);
  }

  get qualityLevel(): QualityLevel {
    return QUALITY[this.quality];
  }

  resize(w: number, h: number) {
    this.width = w;
    this.height = h;
    const dpr = Math.min(window.devicePixelRatio || 1, QUALITY[this.quality].dpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    // keep the food framed whatever the aspect
    this.camera.fov = w / h < 0.6 ? 42 : 30;
    this.camera.updateProjectionMatrix();
  }

  render(dt: number) {
    // camera shake (decays)
    this.shake = Math.max(0, this.shake - dt * 4);
    const s = this.shake * this.shake * 0.05;
    const t = performance.now() * 0.05;
    this.camera.position.set(
      this.camBase.x + Math.sin(t * 1.3) * s,
      this.camBase.y + Math.sin(t * 1.7 + 1) * s,
      this.camBase.z,
    );
    this.camera.lookAt(this.camTarget.x + Math.sin(t * 2.1) * s * 0.3, this.camTarget.y, this.camTarget.z);
    if (QUALITY[this.quality].ao || QUALITY[this.quality].dof) this.composer.render(dt);
    else {
      // no post-process: render directly (tone mapping handled by renderer)
      this.renderer.render(this.scene, this.camera);
    }
  }

  kick(amount: number) {
    this.shake = Math.min(1, this.shake + amount);
  }
}
