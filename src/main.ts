import './style.css';
import * as THREE from 'three';
import { Stage, QUALITY } from './stage';
import { Physics } from './physics';
import { Cleaver, type CutAxis } from './cleaver';
import { CsgFood } from './cutting/csgFood';
import { DiceFood } from './cutting/diceFood';
import { Juice } from './juice';
import { ChopAudio } from './audio';
import { ClipRecorder } from './recorder';
import { AXIS_ORDER, countsFor, cubesFor, formatCount, vdc } from './counter';
import { FOODS, getFood, type FoodDef } from './foods';

const CSG_LIMIT = 200;
/** CSG budget: pieces grow as (a+1)(b+1)(c+1), so switch to instancing early on slow devices */
const MAX_PIECES = [120, 220, 380, 520];
const AUTO_MAX = 10000;
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------------------------------------------------------------- DOM
const app = $('#app');
app.innerHTML = `
  <div id="stage">
    <canvas id="c"></canvas>
    <div class="counter top"><div class="label">COUPES</div><div class="value" id="cuts">0</div></div>
    <div class="counter bottom"><div class="value" id="cubes">0</div><div class="label">CUBES</div></div>
    <div class="shortcuts">
      <button data-go="69">69</button>
      <button data-go="895">895</button>
      <button data-go="4134">4 134</button>
      <button data-go="10000">10 000</button>
    </div>
    <div class="tools">
      <button id="auto" title="Auto">▶<span>Auto</span></button>
      <button id="reset" title="Reset">⟲<span>Reset</span></button>
      <button id="food" title="Changer d'aliment"><b id="foodEmoji">🍗</b><span>Aliment</span></button>
      <button id="rec" title="Enregistrer">●<span>REC</span></button>
    </div>
    <div class="hint" id="hint">Tape sur l'aliment ou appuie sur Espace</div>
    <div class="quality" id="quality"></div>
    <div class="rec-badge" id="recBadge">● REC <span id="recTime">0:00</span></div>
    <div class="menu hidden" id="menu">
      <div class="menu-card">
        <h2>Choisis un aliment</h2>
        <div class="grid">${FOODS.map((f) => `<button data-food="${f.id}"><span>${f.emoji}</span>${f.name}</button>`).join('')}</div>
      </div>
    </div>
    <div class="loading" id="loading"><div class="spinner"></div><div id="loadingText">Chargement…</div></div>
  </div>`;

const canvas = $<HTMLCanvasElement>('#c');
const stageEl = $('#stage');
const elCuts = $('#cuts');
const elCubes = $('#cubes');
const elLoading = $('#loading');
const elLoadingText = $('#loadingText');

// ---------------------------------------------------------------- core
const stage = new Stage(canvas);
const physics = new Physics();
const cleaver = new Cleaver(stage.scene);
const juice = new Juice(stage.scene);
const audio = new ChopAudio();
const recorder = new ClipRecorder();

const isMobile = matchMedia('(pointer: coarse)').matches;
const qParam = new URLSearchParams(location.search).get('q');
stage.setQuality(qParam !== null ? Number(qParam) : isMobile ? 1 : 3);

interface FoodState {
  def: FoodDef;
  geometry: THREE.BufferGeometry;
  outer: THREE.Material;
  inner: THREE.Material;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  restMatrix: THREE.Matrix4;
  extent: THREE.Vector3;
  volume: number;
  bounds: THREE.Box3; // world bounds at rest
  csg: CsgFood | null;
  dice: DiceFood | null;
}

let food: FoodState | null = null;
let cuts = 0;
let mode: 'csg' | 'dice' = 'csg';
let ffTarget = 0; // fast-forward target (shortcuts)
let auto = { on: false, t: 0, due: 0 };
let rate = 0; // chops per second (for blur / sound)
let lastCutTime = 0;
let busy = false;

function showLoading(text: string | null) {
  elLoading.classList.toggle('hidden', text === null);
  if (text) elLoadingText.textContent = text;
}

async function buildFood(def: FoodDef) {
  busy = true;
  showLoading(`Préparation : ${def.name}…`);
  await new Promise((r) => setTimeout(r, 30));
  disposeFood();
  const geometry = def.buildGeometry();
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  const extent = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const restQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), def.yaw ?? 0);
  const restPos = new THREE.Vector3(0, -bb.min.y + 0.002, 0);
  const restMatrix = new THREE.Matrix4().compose(restPos, restQuat, new THREE.Vector3(1, 1, 1));
  const outer = def.outer();
  const inner = def.inner('mesh', extent);
  const decorations = def.buildDecorations?.() ?? [];
  const csg = new CsgFood(stage.scene, physics, geometry.clone(), outer, inner, restPos, restQuat, decorations);
  const bounds = new THREE.Box3().copy(bb).applyMatrix4(restMatrix);
  food = {
    def, geometry, outer, inner, restPos, restQuat, restMatrix, extent,
    volume: extent.x * extent.y * extent.z * 8 * def.fillFactor,
    bounds, csg, dice: null,
  };
  juice.setColor(def.juiceColor);
  $('#foodEmoji').textContent = def.emoji;
  // compile shaders before showing
  stage.renderer.compile(stage.scene, stage.camera);
  cuts = 0;
  mode = 'csg';
  updateCounters();
  showLoading(null);
  busy = false;
}

function disposeFood() {
  if (!food) return;
  cleaver.clear();
  food.csg?.dispose();
  food.dice?.dispose();
  food.geometry.dispose();
  food = null;
  juice.clear();
}

function enterDiceMode() {
  if (!food || mode === 'dice') return;
  showLoading('Hachage…');
  food.csg?.dispose();
  food.csg = null;
  const cap = QUALITY[stage.quality].dice;
  const diceMat = food.def.inner('dice', food.extent);
  const mashMat = food.def.inner('mash', food.extent);
  food.dice = new DiceFood(stage.scene, food.geometry, food.restMatrix, cap, diceMat, mashMat, food.extent, food.volume);
  mode = 'dice';
  stage.renderer.compile(stage.scene, stage.camera);
  showLoading(null);
}

// ---------------------------------------------------------------- cutting
function nextCut(): { axis: CutAxis; pos: number } {
  const n = cuts + 1;
  const axis = AXIS_ORDER[(n - 1) % 3];
  const k = countsFor(n)[axis];
  const b = food!.bounds;
  const lo = b.min.getComponent(axis), hi = b.max.getComponent(axis);
  const margin = axis === 1 ? 0.1 : 0.06;
  const u = margin + (1 - 2 * margin) * vdc(k);
  const pos = lo + (hi - lo) * u + (Math.random() - 0.5) * 0.01;
  return { axis, pos };
}

/** apply one cut immediately (geometry + counters + fx) */
function applyCut(axis: CutAxis, pos: number, fx = true) {
  if (!food) return;
  cuts++;
  let impact: THREE.Vector3 | null = null;
  if (mode === 'csg' && (cuts > CSG_LIMIT || (food.csg && (food.csg.pieces.length > MAX_PIECES[stage.quality]))))
    enterDiceMode();
  if (mode === 'csg' && food.csg) {
    impact = food.csg.cut(axis, pos, rate > 6 ? 0.06 : 0.14);
  } else if (food.dice) {
    food.dice.setCuts(cuts, countsFor(cuts), cubesFor(cuts, food.def.fillFactor));
    food.dice.chop(axis === 0 ? pos : 0, rate > 10 ? 0.4 : 1);
  }
  if (fx) {
    const p = impact ?? new THREE.Vector3(axis === 0 ? pos : 0, 0.25, axis === 2 ? pos : 0);
    const n = axis === 1 ? AXES[0] : AXES[axis];
    juice.burst(p, n, rate > 8 ? 3 : impact ? 16 : 8, rate > 8 ? 0.6 : 1);
    stage.kick(rate > 8 ? 0.12 : 0.45);
    audio.chop(food.def.sound, rate);
  }
  lastCutTime = performance.now();
  updateCounters();
}

function manualCut() {
  if (!food || busy || cuts >= AUTO_MAX * 10) return;
  audio.ensure();
  hideHint();
  if (auto.on || ffTarget) return;
  if (cleaverQueue >= 3) return;
  const { axis, pos } = nextCut();
  // reserve the cut position now so the cleaver lands where the cut happens
  cleaverQueue++;
  const dur = 0.36;
  rate = 1 / dur;
  cleaver.chop(axis, pos, dur, () => {
    cleaverQueue--;
    applyCut(axis, pos);
  });
}
let cleaverQueue = 0;

// ---------------------------------------------------------------- counters
let shownCuts = '0';
let shownCubes = '0';
function updateCounters() {
  const c = food ? cubesFor(cuts, food.def.fillFactor) : 0;
  shownCuts = formatCount(cuts);
  shownCubes = formatCount(c, c > 100000);
  elCuts.textContent = shownCuts;
  elCubes.textContent = shownCubes;
  elCubes.style.fontSize = shownCubes.length > 11 ? `${17 * 11 / shownCubes.length}em` : '';
  elCuts.classList.remove('pop');
  void elCuts.offsetWidth;
  elCuts.classList.add('pop');
}

// ---------------------------------------------------------------- controls
canvas.addEventListener('pointerdown', (e) => {
  if (!food) return;
  audio.ensure();
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, stage.camera);
  const targets: THREE.Object3D[] = food.csg ? food.csg.meshes : food.dice ? [food.dice.mesh, food.dice.mash] : [];
  const hit = ray.intersectObjects(targets, true).length > 0;
  // generous: also accept taps in the central area
  if (hit || (Math.abs(ndc.x) < 0.6 && ndc.y > -0.6 && ndc.y < 0.4)) manualCut();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) manualCut();
  }
});

const autoBtn = $('#auto');
autoBtn.addEventListener('click', () => {
  audio.ensure();
  hideHint();
  if (auto.on) stopAuto();
  else {
    if (cuts >= AUTO_MAX) return;
    ffTarget = 0;
    // resume the exponential curve from the current count
    auto = { on: true, t: Math.log(cuts / 6.66 + 1) / Math.log(1.35), due: 0 };
    autoBtn.classList.add('on');
    autoBtn.firstChild!.textContent = '❚❚';
  }
});
function stopAuto() {
  auto.on = false;
  autoBtn.classList.remove('on');
  autoBtn.firstChild!.textContent = '▶';
}

$('#reset').addEventListener('click', async () => {
  if (!food || busy) return;
  stopAuto();
  ffTarget = 0;
  await buildFood(food.def);
});

document.querySelectorAll<HTMLButtonElement>('.shortcuts button').forEach((b) =>
  b.addEventListener('click', async () => {
    if (!food || busy) return;
    audio.ensure();
    hideHint();
    stopAuto();
    const target = Number(b.dataset.go);
    if (target < cuts) {
      ffTarget = 0;
      await buildFood(food.def);
    }
    if (target > CSG_LIMIT) {
      // jump straight to the instanced representation
      cleaver.clear();
      enterDiceMode();
      cuts = target - 1;
      const { axis, pos } = nextCut();
      applyCut(axis, pos);
      food!.dice?.snap();
      cleaver.chop(axis, pos, 0.25, () => {});
    } else ffTarget = target;
  }),
);

const menu = $('#menu');
$('#food').addEventListener('click', () => menu.classList.toggle('hidden'));
menu.addEventListener('click', async (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-food]') as HTMLButtonElement | null;
  if (btn) {
    menu.classList.add('hidden');
    stopAuto();
    ffTarget = 0;
    await buildFood(getFood(btn.dataset.food!));
    localStorageSet('food', btn.dataset.food!);
  } else if (e.target === menu) menu.classList.add('hidden');
});

const recBtn = $('#rec');
const recBadge = $('#recBadge');
if (!ClipRecorder.supported()) recBtn.style.display = 'none';
recBtn.addEventListener('click', () => {
  audio.ensure();
  if (recorder.recording) {
    recorder.stop();
    recBtn.classList.remove('on');
    recBadge.classList.remove('on');
  } else {
    recorder.start(audio.recordDest?.stream ?? null);
    recBtn.classList.add('on');
    recBadge.classList.add('on');
  }
});

let hintHidden = false;
function hideHint() {
  if (hintHidden) return;
  hintHidden = true;
  $('#hint').classList.add('hidden');
}

function localStorageSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}
function localStorageGet(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- layout
function layout() {
  const vw = window.innerWidth, vh = window.innerHeight;
  let w = Math.min(vw, (vh * 9) / 16);
  let h = (w * 16) / 9;
  if (h > vh) {
    h = vh;
    w = (h * 9) / 16;
  }
  stageEl.style.width = `${w}px`;
  stageEl.style.height = `${h}px`;
  stageEl.style.fontSize = `${w / 100}px`;
  stage.resize(w, h);
}
window.addEventListener('resize', layout);

// ---------------------------------------------------------------- auto quality
const perf = { frames: 0, time: 0, good: 0, cooldown: 2, ceiling: stage.quality };
function autoQuality(dt: number) {
  perf.frames++;
  perf.time += dt;
  perf.cooldown -= dt;
  if (perf.time < 1.5) return;
  const fps = perf.frames / perf.time;
  perf.frames = 0;
  perf.time = 0;
  if (perf.cooldown > 0 || busy || ffTarget) return;
  if (fps < 48 && stage.quality > 0) {
    perf.ceiling = stage.quality - 1; // don't climb back to a level that failed
    stage.setQuality(stage.quality - 1);
    perf.cooldown = 3;
    perf.good = 0;
  } else if (fps > 58.5 && stage.quality < perf.ceiling) {
    if (++perf.good >= 3) {
      stage.setQuality(stage.quality + 1);
      perf.good = 0;
      perf.cooldown = 3;
    }
  } else perf.good = 0;
  $('#quality').textContent = `Qualité ${QUALITY[stage.quality].name} · ${Math.round(fps)} fps`;
}

// ---------------------------------------------------------------- loop
let prev = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - prev) / 1000);
  prev = now;

  if (food && !busy) {
    // fast-forward (shortcut to 69...)
    if (ffTarget > cuts) {
      const t0 = performance.now();
      rate = 30;
      let last: { axis: CutAxis; pos: number } | null = null;
      do {
        last = nextCut();
        applyCut(last.axis, last.pos, cuts % 3 === 0);
      } while (ffTarget > cuts && performance.now() - t0 < 10);
      if (!cleaver.busy) cleaver.chop(last.axis, last.pos, 0.08, () => {});
      if (cuts >= ffTarget) {
        ffTarget = 0;
        rate = 0;
      }
    }
    // auto: exponential acceleration up to 10 000
    if (auto.on) {
      auto.t += dt;
      rate = 2 * Math.pow(1.35, auto.t);
      auto.due += rate * dt;
      if (rate < 5) {
        if (!cleaver.busy && auto.due >= 1) {
          auto.due -= 1;
          const { axis, pos } = nextCut();
          cleaverQueue++;
          cleaver.chop(axis, pos, Math.min(0.36, 1 / rate), () => {
            cleaverQueue--;
            applyCut(axis, pos);
          });
        }
      } else {
        const t0 = performance.now();
        let n = 0;
        let last: { axis: CutAxis; pos: number } | null = null;
        while (auto.due >= 1 && cuts < AUTO_MAX) {
          last = nextCut();
          applyCut(last.axis, last.pos, n === 0);
          auto.due -= 1;
          n++;
          if (mode === 'csg' && performance.now() - t0 > 9) {
            auto.due = Math.min(auto.due, 2);
            break;
          }
        }
        if (last && !cleaver.busy) cleaver.chop(last.axis, last.pos, Math.max(0.05, Math.min(0.3, 1 / rate)), () => {});
      }
      if (cuts >= AUTO_MAX) stopAuto();
    } else if (!ffTarget && performance.now() - lastCutTime > 600) rate = Math.max(0, rate - dt * 20);

    cleaver.speed = auto.on ? rate : ffTarget ? 20 : 0;
    physics.update(dt);
    food.csg?.sync();
    food.dice?.update(dt);
  }
  cleaver.update(dt);
  juice.update(dt);
  stage.render(dt);
  recorder.frame(canvas, shownCuts, shownCubes);
  if (recorder.recording) {
    const s = Math.floor((performance.now() - recorder.startedAt) / 1000);
    $('#recTime').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  autoQuality(dt);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- boot
(async () => {
  layout();
  showLoading('Chargement du studio…');
  await Promise.all([physics.init(), stage.loadEnvironment(), document.fonts?.ready]);
  await buildFood(getFood(localStorageGet('food') ?? 'turkey'));
  requestAnimationFrame(frame);
})();
