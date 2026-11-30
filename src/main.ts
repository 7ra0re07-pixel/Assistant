import './style.css';
import * as THREE from 'three';
import { Stage, QUALITY } from './stage';
import { Cleaver, type CutAxis } from './cleaver';
import { FoodBody } from './cutting/foodBody';
import { DicePile } from './cutting/dicePile';
import { Juice } from './juice';
import { ChopAudio } from './audio';
import { ClipRecorder } from './recorder';
import { attachCutFx, attachUniforms, makeCutUniforms } from './materials/procedural';
import { AUTO_TARGETS, axisOf, countsFor, cubesFor, formatCount, makePlan, RunSchedule, type Plan } from './counter';
import { FOODS, getFood, type FoodDef } from './foods';

/** cuts planned when the user taps without starting a run */
const MANUAL_TARGET = 30;
/** instanced cubes kept individually, per quality level */
const DICE_CAPACITY = [3000, 6000, 9000, 14000];
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------------------------------------------------------------- DOM
const app = $('#app');
app.innerHTML = `
  <div id="stage">
    <canvas id="c"></canvas>
    <div class="counter top"><div class="value" id="cuts">0</div><div class="label">COUPES</div></div>
    <div class="counter bottom"><div class="value" id="cubes">0</div><div class="label">CUBES</div></div>
    <div class="controls">
      <div class="row shortcuts">
        <button data-go="69">69</button>
        <button data-go="895">895</button>
        <button data-go="4134">4 134</button>
        <button data-go="10000">10 000</button>
      </div>
      <div class="row tools">
        <button id="auto" title="Auto"><span class="ic">▶</span>Auto</button>
        <button id="reset" title="Reset"><span class="ic">⟲</span>Reset</button>
        <button id="food" title="Changer d'aliment"><span class="ic" id="foodEmoji">🐉</span>Aliment</button>
        <button id="rec" title="Enregistrer une vidéo"><span class="ic">●</span>REC</button>
      </div>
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
const cleaver = new Cleaver(stage.scene);
stage.boardFrame.add(cleaver.frame);
const juice = new Juice(stage.scene);
const audio = new ChopAudio();
const recorder = new ClipRecorder();

const isMobile = matchMedia('(pointer: coarse)').matches;
if (isMobile) $('#hint').textContent = "Tape sur l'aliment pour couper";
const qParam = new URLSearchParams(location.search).get('q');
stage.setQuality(qParam !== null ? Number(qParam) : isMobile ? 1 : 3);
/** ?lockq keeps the quality level fixed (tests, recordings) */
const lockQuality = new URLSearchParams(location.search).has('lockq');

interface FoodState {
  def: FoodDef;
  body: FoodBody;
  pile: DicePile;
  bbox: THREE.Box3; // local bounds
}

let food: FoodState | null = null;
let cuts = 0;
let plan: Plan = makePlan(MANUAL_TARGET);
let run: { schedule: RunSchedule; t: number; auto: boolean } | null = null;
/** auto mode: index in AUTO_TARGETS of the current run, -1 when off */
let autoStep = -1;
let autoPause = 0;
let rate = 0; // chops per second (blur, sound)
let busy = false;
let countersDirty = false;
let pendingManual = 0;
const cutU = makeCutUniforms();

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
  const bb = geometry.boundingBox!.clone();
  const extent = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const lift = -bb.min.y + 0.002;
  const outer = def.outer();
  const inner = def.inner('mesh', extent);
  attachCutFx(outer, inner, cutU);
  attachCutFx(inner, inner, cutU);
  const diceMat = def.inner('dice', extent);
  const pileMat = def.inner('pile', extent) as THREE.MeshPhysicalMaterial;
  pileMat.clearcoat = Math.min(pileMat.clearcoat, 0.25);
  pileMat.sheen = 0;
  attachUniforms(diceMat, cutU);
  attachUniforms(pileMat, cutU);
  cutU.uBoxMin.value.copy(bb.min);
  bb.getSize(cutU.uBoxSize.value);
  const pile = new DicePile(stage.boardFrame, geometry, bb, lift, diceMat, pileMat, DICE_CAPACITY[stage.quality]);
  pile.initBlocked();
  const body = new FoodBody(stage.boardFrame, geometry, [outer, inner], lift, def.buildDecorations?.() ?? []);
  body.onDetach = (o) => pile.drop(o);
  geometry.dispose();
  food = { def, body, pile, bbox: bb };
  cleaver.frame.position.set(0, lift, 0);
  cleaver.floorY = bb.min.y;
  cleaver.depth = bb.max.z - bb.min.z;
  juice.setColor(def.juiceColor);
  $('#foodEmoji').textContent = def.emoji;
  cuts = 0;
  plan = makePlan(MANUAL_TARGET);
  updateUniforms();
  countersDirty = true;
  stage.renderer.compile(stage.scene, stage.camera);
  showLoading(null);
  busy = false;
}

function disposeFood() {
  if (!food) return;
  cleaver.clear();
  pendingManual = 0;
  food.body.dispose();
  food.pile.dispose();
  food = null;
  juice.clear();
}

function updateUniforms() {
  const [a, b] = countsFor(cuts, plan);
  cutU.uCounts.value.set(a, b, 0);
}

// ---------------------------------------------------------------- cutting
/** local position of the plane of the n-th cut (for the blade and the fx) */
function cutPosition(n: number): { axis: CutAxis; pos: number } {
  const axis = axisOf(n, plan);
  const b = food!.bbox;
  const lo = b.min.getComponent(axis), hi = b.max.getComponent(axis);
  const [a, bb, c] = countsFor(n, plan);
  if (axis === 2 && n <= plan.target) {
    // third axis: layers come off from the front
    return { axis, pos: hi - (c * (hi - lo)) / (plan.Z + 1) };
  }
  const cnt = axis === 0 ? a : axis === 1 ? bb : c;
  const k = 1 + Math.floor(Math.random() * Math.max(1, cnt));
  return { axis, pos: lo + ((hi - lo) * k) / (cnt + 1) };
}

/** advance to `target` cuts at once; fx for the last one */
function advanceTo(target: number, fx = true) {
  if (!food || target <= cuts) return;
  const zBefore = Math.min(countsFor(cuts, plan)[2], plan.Z);
  const last = cutPosition(target);
  cuts = target;
  const [a, b, c] = countsFor(cuts, plan);
  updateUniforms();
  // third-axis layers fall apart into cubes
  const cPlanned = Math.min(c, plan.Z);
  if (cPlanned > zBefore) {
    const bb = food.bbox;
    const sz = bb.max.z - bb.min.z;
    const zTop = Math.min(food.body.zCut, bb.max.z);
    const done = cPlanned >= plan.Z;
    // the last cut also lets the back layer fall
    const zNew = done ? bb.min.z - 1e-3 : bb.max.z - (cPlanned * sz) / (plan.Z + 1);
    const layers = (done ? plan.Z + 1 : cPlanned) - zBefore;
    if (zBefore === 0) food.pile.coarse = cubesFor(plan.target, plan, food.def.fillFactor, 1) <= DICE_CAPACITY[stage.quality] * 0.95;
    const cell = Math.cbrt(((bb.max.x - bb.min.x) / (a + 1)) * ((bb.max.y - bb.min.y) / (b + 1)) * (sz / (plan.Z + 1)));
    cutU.uGrain.value = THREE.MathUtils.clamp(cell, 0.005, 0.03);
    food.pile.release(Math.max(zNew, bb.min.z), zTop, [a, b], Math.max(1, layers), cell);
    food.body.cutZ(zNew);
    food.pile.updateBlocked(zNew);
  }
  if (fx) cutFx(last.axis, last.pos);
  countersDirty = true;
}

function cutFx(axis: CutAxis, pos: number) {
  if (!food) return;
  const b = food.bbox;
  const local = new THREE.Vector3(0, b.max.y * 0.6, 0);
  local.setComponent(axis, pos);
  if (axis === 2) local.y = b.max.y * 0.3;
  const p = food.body.group.localToWorld(local);
  const n = AXES[axis === 1 ? 2 : axis].clone().transformDirection(stage.boardFrame.matrixWorld);
  juice.burst(p, n, rate > 8 ? 3 : 10, rate > 8 ? 0.6 : 1);
  stage.kick(rate > 8 ? 0.1 : 0.4);
  audio.chop(food.def.sound, rate);
}

function manualCut() {
  if (!food || busy || run) return;
  audio.ensure();
  hideHint();
  if (pendingManual >= 2) return;
  const n = cuts + 1 + pendingManual;
  const { axis, pos } = cutPosition(n);
  pendingManual++;
  rate = 2.5;
  cleaver.chop(axis, pos, axis === 1 ? 0.5 : 0.38, () => {
    pendingManual--;
    advanceTo(cuts + 1);
  });
}

async function startRun(target: number, isAuto: boolean) {
  if (!food || busy) return;
  audio.ensure();
  hideHint();
  const keepAuto = isAuto ? autoStep : -1;
  stopRun();
  autoStep = keepAuto;
  if (cuts > 0 || pendingManual) await buildFood(food.def);
  plan = makePlan(target);
  updateUniforms();
  run = { schedule: new RunSchedule(plan), t: 0, auto: isAuto };
  autoBtn.classList.toggle('on', isAuto);
  autoBtn.querySelector('.ic')!.textContent = isAuto ? '❚❚' : '▶';
}

function stopRun() {
  run = null;
  autoStep = -1;
  autoBtn.classList.remove('on');
  autoBtn.querySelector('.ic')!.textContent = '▶';
}

// ---------------------------------------------------------------- counters
let shownCuts = '0';
let shownCubes = '0';
function updateCounters() {
  const c = food ? cubesFor(cuts, plan, food.def.fillFactor, food.pile.releasedFraction(food.body.zCut)) : 0;
  shownCuts = formatCount(cuts);
  shownCubes = formatCount(c);
  elCuts.textContent = shownCuts;
  elCubes.textContent = shownCubes;
  elCubes.style.fontSize = shownCubes.length > 11 ? `${(11 * 11) / shownCubes.length}em` : '';
}

// ---------------------------------------------------------------- controls
canvas.addEventListener('pointerdown', (e) => {
  if (!food) return;
  audio.ensure();
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, stage.camera);
  const hit = ray.intersectObjects([food.body.mesh, ...food.pile.meshes], false).length > 0;
  // generous: also accept taps in the central area
  if (hit || (Math.abs(ndc.x) < 0.7 && ndc.y > -0.45 && ndc.y < 0.45)) manualCut();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) manualCut();
  }
});

const autoBtn = $('#auto');
autoBtn.addEventListener('click', () => {
  if (autoStep >= 0) stopRun();
  else {
    autoStep = 0;
    void startRun(AUTO_TARGETS[0], true);
  }
});

$('#reset').addEventListener('click', async () => {
  if (!food || busy) return;
  stopRun();
  await buildFood(food.def);
});

document.querySelectorAll<HTMLButtonElement>('.shortcuts button').forEach((b) =>
  b.addEventListener('click', () => {
    autoStep = -1;
    void startRun(Number(b.dataset.go), false);
  }),
);

const menu = $('#menu');
$('#food').addEventListener('click', () => menu.classList.toggle('hidden'));
menu.addEventListener('click', async (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-food]') as HTMLButtonElement | null;
  if (btn) {
    menu.classList.add('hidden');
    stopRun();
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
  if (perf.cooldown > 0 || busy || lockQuality) return;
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
    if (run) {
      run.t += dt;
      const due = Math.min(plan.target, run.schedule.cutsAt(run.t));
      rate = run.schedule.rateAt(run.t);
      if (due > cuts) {
        const next = cutPosition(cuts + 1);
        if (rate < 5) {
          // slow start: every cut gets its own swing, applied on impact
          if (!cleaver.busy && pendingManual === 0) {
            pendingManual++;
            cleaver.chop(next.axis, next.pos, Math.max(0.22, Math.min(0.4, 1 / Math.max(rate, 1))), () => {
              pendingManual--;
              advanceTo(cuts + 1);
            });
          }
        } else {
          advanceTo(due);
          if (!cleaver.busy) cleaver.chop(next.axis, next.pos, Math.max(0.06, Math.min(0.3, 1.2 / rate)), () => {});
        }
      }
      if (cuts >= plan.target && pendingManual === 0) {
        const step = autoStep;
        stopRun();
        rate = 0;
        // auto: the next, longer run starts after a short look at the heap
        if (step >= 0 && step + 1 < AUTO_TARGETS.length) {
          autoStep = step + 1;
          autoPause = 1.2;
          autoBtn.classList.add('on');
          autoBtn.querySelector('.ic')!.textContent = '❚❚';
        }
      }
    } else {
      rate = Math.max(0, rate - dt * 10);
      if (autoStep >= 0 && (autoPause -= dt) <= 0) void startRun(AUTO_TARGETS[autoStep], true);
    }
    cleaver.speed = rate;
    food.pile.update(dt);
  }
  if (countersDirty) {
    countersDirty = false;
    updateCounters();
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
  await Promise.all([stage.loadEnvironment(), document.fonts?.ready]);
  await buildFood(getFood(localStorageGet('food') ?? FOODS[0].id));
  requestAnimationFrame(frame);
})();
