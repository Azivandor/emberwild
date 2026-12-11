import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { ITEMS, PIECES } from '../data';
import { prop, propSize } from '../engine/assets';
import { box } from '../engine/materials';
import { scene } from '../engine/renderer';
import { day } from '../engine/sky';
import { toast } from '../ui/dom';
import { addCollider, removeCollider, type Collider } from '../world/collision';
import { setBuiltGround } from '../world/interiors';
import { BOUND, WATER, heightAt, nearPlace } from '../world/terrain';
import { cam } from './camera';
import { enemies } from './enemies';
import { player, playerAction } from './player';
import { writeSave } from './save';
import { addItem, itemCount, maxHp, maxMp, removeItem, state } from './state';

/**
 * Building: the player puts pieces (data/building.json) on a 4 m grid that is the same everywhere in the world.
 *   cell:  a whole grid square (floors)          { x: i, z: j }
 *   roof:  a grid square, on top of walls        { x: i, z: j, r: ridge along x (0) or z (1) }
 *   edge:  one side of a square (walls, fences)  { x: i, z: j, r: 0 = the side along x at z = j*4, 1 = along z at x = i*4 }
 *   free:  a 1 m spot (furniture, fires)         { x, z in metres, r: quarter turns }
 * What is built is saved in state.builds; everything is rebuilt from that list after each change.
 * B enters build mode: a see-through ghost of the chosen piece snaps in front of the player.
 */

export interface Built { p: string; x: number; z: number; r: number }

const CELL = 4, WALL_H = 4, MAX_PIECES = 400;
const WALLS = new Set(['wall', 'doorway', 'window']);

interface Live { b: Built; key: string; obj: THREE.Object3D; colliders: Collider[]; fire?: THREE.Object3D; roofBase?: number }
const live: Live[] = [];
/** Floor tops by cell, for walking on and for what stands on floors. */
const floors = new Map<string, number>();
const ck = (i: number, j: number) => `${i},${j}`;

export const slotKey = (b: Built): string => {
  const s = PIECES[b.p].slot;
  return s === 'cell' ? `f:${b.x},${b.z}` : s === 'roof' ? `r:${b.x},${b.z}` : s === 'edge' ? `e:${b.r},${b.x},${b.z}` : `o:${b.x},${b.z}`;
};

// ---- Heights ----
const cellPts = (i: number, j: number): [number, number][] => [[i * CELL, j * CELL], [i * CELL + CELL, j * CELL], [i * CELL, j * CELL + CELL], [i * CELL + CELL, j * CELL + CELL], [i * CELL + CELL / 2, j * CELL + CELL / 2]];
const edgePts = (b: Built): [number, number][] => {
  const x0 = b.x * CELL, z0 = b.z * CELL;
  return b.r === 0 ? [[x0, z0], [x0 + CELL / 2, z0], [x0 + CELL, z0]] : [[x0, z0], [x0, z0 + CELL / 2], [x0, z0 + CELL]];
};
const hi = (pts: [number, number][]) => Math.max(...pts.map(([x, z]) => heightAt(x, z)));
const lo = (pts: [number, number][]) => Math.min(...pts.map(([x, z]) => heightAt(x, z)));
/** The two grid squares either side of an edge. */
const edgeCells = (b: Built): [number, number][] => (b.r === 0 ? [[b.x, b.z - 1], [b.x, b.z]] : [[b.x - 1, b.z], [b.x, b.z]]);
const floorTop = (i: number, j: number) => floors.get(ck(i, j));
const edgeBase = (b: Built): number => {
  const tops = edgeCells(b).map(([i, j]) => floorTop(i, j)).filter((t): t is number => t !== undefined);
  return tops.length ? Math.max(...tops) : hi(edgePts(b)) + 0.05;
};
const cellEdges = (i: number, j: number): Built[] => [
  { p: '', x: i, z: j, r: 0 }, { p: '', x: i, z: j + 1, r: 0 }, { p: '', x: i, z: j, r: 1 }, { p: '', x: i + 1, z: j, r: 1 }];
const wallOn = (e: Built) => live.find(l => l.key === `e:${e.r},${e.x},${e.z}` && WALLS.has(l.b.p));
const roofAt = (i: number, j: number) => live.find(l => l.key === `r:${i},${j}`);
function roofBase(i: number, j: number): number {
  let base = floorTop(i, j) ?? hi(cellPts(i, j));
  for (const e of cellEdges(i, j)) if (wallOn(e)) base = Math.max(base, edgeBase(e));
  base += WALL_H;
  for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = roofAt(i + di, j + dj); if (n?.roofBase !== undefined) base = Math.max(base, n.roofBase); }
  return base;
}
/** Where a 1 m spot stands: on a floor if there is one. */
const freeY = (x: number, z: number) => floorTop(Math.floor(x / CELL), Math.floor(z / CELL)) ?? heightAt(x, z);

/** Height of built floors at (x, z), for walking on (−Infinity where there is none). */
function builtGround(x: number, z: number): number {
  return floors.get(ck(Math.floor(x / CELL), Math.floor(z / CELL))) ?? -Infinity;
}

// ---- Looks ----
const stoneCol = 0x6f6a60, roofCol = 0x8a3f26, gableCol = 0x8a6a48;
const roofMat = new THREE.MeshStandardMaterial({ color: roofCol, roughness: 0.9, flatShading: true });
const gableMat = new THREE.MeshStandardMaterial({ color: gableCol, roughness: 1, side: THREE.DoubleSide });
const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa23a });
const ROOF_PITCH = 0.6, HALF = CELL / 2 + 0.25, RISE = HALF * Math.tan(ROOF_PITCH);
const gableGeo = (() => {
  const s = new THREE.Shape(); s.moveTo(-HALF, 0); s.lineTo(HALF, 0); s.lineTo(0, RISE); s.closePath();
  return new THREE.ShapeGeometry(s).rotateY(Math.PI / 2);
})();

/** A KayKit prop scaled so its longest side is `len` metres, with that side along x. */
function fitted(name: string, len: number): THREE.Object3D {
  const sz = propSize(name), long = Math.max(sz.x, sz.z);
  const o = prop(name, len / long);
  if (sz.z > sz.x) o.rotation.y = Math.PI / 2;
  const g = new THREE.Group(); g.add(o); return g;
}

interface Made { obj: THREE.Object3D; colliders: Collider[]; fire?: THREE.Object3D; roofBase?: number }

function make(b: Built): Made {
  const def = PIECES[b.p], g = new THREE.Group(), colliders: Collider[] = [];
  let fire: THREE.Object3D | undefined, rb: number | undefined;
  if (def.slot === 'cell') {
    const cx = b.x * CELL + CELL / 2, cz = b.z * CELL + CELL / 2, top = floorTop(b.x, b.z) ?? hi(cellPts(b.x, b.z)) + 0.2;
    const tile = prop('floor_wood_large', 1); tile.position.y = -0.02; g.add(tile);
    const h = top - lo(cellPts(b.x, b.z)) + 0.4, foot = box(CELL + 0.1, h, CELL + 0.1, stoneCol);
    foot.position.y = -0.08 - h / 2; g.add(foot);
    g.position.set(cx, top, cz);
  } else if (def.slot === 'edge') {
    const pts = edgePts(b), [mx, mz] = pts[1], base = edgeBase(b);
    const inner = new THREE.Group(); g.add(inner);
    if (WALLS.has(b.p)) {
      const w = prop(b.p === 'doorway' ? 'wall_doorway' : b.p === 'window' ? 'wall_window_closed' : 'wall', 1);
      const door = w.getObjectByName('wall_doorway_door'); if (door) door.rotation.y = -1.35; // swung open, so you walk through an open door
      inner.add(w);
    } else inner.add(fitted('fence_wood_straight', CELL));
    const hasFloor = edgeCells(b).some(([i, j]) => floorTop(i, j) !== undefined);
    if (!hasFloor && WALLS.has(b.p)) {
      const h = base - lo(pts) + 0.4, foot = box(CELL + 0.2, h, 0.9, stoneCol); foot.position.y = -h / 2 + 0.05; inner.add(foot);
    }
    g.position.set(mx, base, mz); g.rotation.y = b.r === 0 ? 0 : Math.PI / 2;
    const wall = WALLS.has(b.p);
    for (let t = -CELL / 2 + 0.25; t <= CELL / 2 - 0.25 + 1e-6; t += 0.5) {
      if (b.p === 'doorway' && Math.abs(t) < 1.0) continue;
      colliders.push({ x: b.r === 0 ? mx + t : mx, z: b.r === 0 ? mz : mz + t, r: wall ? 0.42 : 0.22 });
    }
  } else if (def.slot === 'roof') {
    const cx = b.x * CELL + CELL / 2, cz = b.z * CELL + CELL / 2;
    rb = roofBase(b.x, b.z);
    const w = HALF / Math.cos(ROOF_PITCH) + 0.15;
    for (const s of [-1, 1]) {
      const slope = new THREE.Mesh(new THREE.BoxGeometry(CELL + 0.5, 0.16, w), roofMat);
      slope.position.set(0, RISE / 2 + 0.1, s * HALF / 2); slope.rotation.x = s * ROOF_PITCH; slope.castShadow = true; slope.receiveShadow = true;
      g.add(slope);
      const gable = new THREE.Mesh(gableGeo, gableMat); gable.position.x = s * (CELL / 2 - 0.05); g.add(gable);
    }
    const ridge = box(CELL + 0.6, 0.22, 0.22, 0x5a2a18); ridge.position.y = RISE + 0.18; g.add(ridge);
    g.position.set(cx, rb, cz); g.rotation.y = b.r === 0 ? 0 : Math.PI / 2;
  } else {
    const y = freeY(b.x, b.z);
    g.position.set(b.x, y, b.z); g.rotation.y = b.r * Math.PI / 2;
    if (b.p === 'campfire') {
      for (let i = 0; i < 7; i++) { const s = box(0.35, 0.25, 0.3, 0x77736c), a = (i / 7) * 6.28; s.position.set(Math.cos(a) * 0.75, 0.1, Math.sin(a) * 0.75); s.rotation.y = a; g.add(s); }
      for (let i = 0; i < 3; i++) { const l = box(0.16, 0.16, 1.2, 0x4a3220); l.position.y = 0.15; l.rotation.y = i * 1.05; g.add(l); }
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.1, 6), flameMat); f.position.y = 0.7; g.add(f); fire = f;
      colliders.push({ x: b.x, z: b.z, r: 0.9 });
    } else if (b.p === 'torch') {
      const post = box(0.12, 1.6, 0.12, 0x4a3220); post.position.y = 0.8; g.add(post);
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.45, 6), flameMat); f.position.y = 1.8; g.add(f); fire = f;
      colliders.push({ x: b.x, z: b.z, r: 0.2 });
    } else if (b.p === 'bed') {
      g.add(fitted('bed_decorated', 2.3));
      const along = b.r % 2 === 0;
      for (const t of [-0.6, 0.6]) colliders.push({ x: b.x + (along ? t : 0), z: b.z + (along ? 0 : t), r: 0.5 });
    } else if (b.p === 'workbench') {
      g.add(fitted('table_medium', 2.0));
      const anvil = box(0.5, 0.3, 0.25, 0x3a3a40, { metalness: 0.6, roughness: 0.4 }); anvil.position.set(-0.45, 1.05, 0); g.add(anvil);
      const ore = box(0.3, 0.18, 0.3, 0xb0603a); ore.position.set(0.5, 0.98, 0.1); ore.rotation.y = 0.5; g.add(ore);
      colliders.push({ x: b.x, z: b.z, r: 0.8 });
    }
  }
  g.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { obj: g, colliders, fire, roofBase: rb };
}

// ---- Keeping the world in step with state.builds ----
const order = (b: Built) => ({ cell: 0, edge: 1, roof: 2, free: 3 })[PIECES[b.p].slot];

/** Throw away everything built and build it again from state.builds (after loading, placing or removing). */
export function rebuildAll(): void {
  for (const l of live) { scene.remove(l.obj); for (const c of l.colliders) removeCollider(c); }
  live.length = 0; floors.clear();
  for (const b of state.builds) if (PIECES[b.p]?.slot === 'cell') floors.set(ck(b.x, b.z), hi(cellPts(b.x, b.z)) + 0.2);
  for (const b of [...state.builds].filter(b => PIECES[b.p]).sort((a, c) => order(a) - order(c))) {
    const m = make(b);
    scene.add(m.obj);
    for (const c of m.colliders) addCollider(c);
    live.push({ b, key: slotKey(b), ...m });
  }
}

// ---- Placing and removing ----
const costText = (cost: Record<string, number>) => Object.entries(cost).map(([it, n]) => `${n} ${ITEMS[it].name.toLowerCase()}`).join(', ');
const centre = (b: Built): { x: number; z: number } => {
  const s = PIECES[b.p].slot;
  if (s === 'free') return { x: b.x, z: b.z };
  if (s === 'edge') { const [mx, mz] = edgePts(b)[1]; return { x: mx, z: mz }; }
  return { x: b.x * CELL + CELL / 2, z: b.z * CELL + CELL / 2 };
};

/** Whether a piece can go here, and if not, why. */
export function canPlace(b: Built): { ok: boolean; why: string } {
  const def = PIECES[b.p];
  if (!def) return { ok: false, why: 'Unknown piece.' };
  if (state.indoors) return { ok: false, why: 'You can only build outdoors.' };
  const c = centre(b);
  if (Math.abs(c.x) > BOUND - 4 || Math.abs(c.z) > BOUND - 4) return { ok: false, why: 'Too close to the edge of the world.' };
  if (nearPlace(c.x, c.z, 1.0)) return { ok: false, why: 'Too close to a town or landmark.' };
  const pts = def.slot === 'edge' ? edgePts(b) : def.slot === 'free' ? [[b.x, b.z] as [number, number]] : cellPts(b.x, b.z);
  if (lo(pts) < WATER + 0.3) return { ok: false, why: 'Not in the water.' };
  if (def.slot !== 'free' && hi(pts) - lo(pts) > 3) return { ok: false, why: 'The ground is too steep here.' };
  const key = slotKey(b);
  if (live.some(l => l.key === key)) return { ok: false, why: 'Something is already built here.' };
  if (def.slot === 'roof') {
    const supported = cellEdges(b.x, b.z).some(e => wallOn(e)) || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => roofAt(b.x + di, b.z + dj));
    if (!supported) return { ok: false, why: 'A roof needs a wall or another roof beside it.' };
  }
  if (state.builds.length >= MAX_PIECES) return { ok: false, why: `You have built the most pieces allowed (${MAX_PIECES}).` };
  const short = Object.entries(def.cost).filter(([it, n]) => itemCount(it) < n).map(([it, n]) => [it, n - itemCount(it)] as [string, number]);
  if (short.length) return { ok: false, why: `You need ${costText(Object.fromEntries(short))} more.` };
  return { ok: true, why: '' };
}

export function placePiece(b: Built): boolean {
  const v = canPlace(b);
  if (!v.ok) { SFX.nope(); toast('', v.why, 2); return false; }
  for (const [it, n] of Object.entries(PIECES[b.p].cost)) removeItem(it, n);
  state.builds.push({ ...b });
  rebuildAll();
  SFX.build();
  playerAction('use', 0.5);
  writeSave();
  return true;
}

/** Take down the piece in a slot (for 1 m spots, the nearest one within reach) and give back what it cost. */
export function removePiece(b: Built): boolean {
  const slot = PIECES[b.p]?.slot;
  let idx = -1;
  if (slot === 'free') {
    let bd = 1.6;
    state.builds.forEach((o, k) => { if (PIECES[o.p]?.slot !== 'free') return; const d = Math.hypot(o.x - b.x, o.z - b.z); if (d < bd) { bd = d; idx = k; } });
  } else {
    const key = slotKey(b);
    idx = state.builds.findIndex(o => PIECES[o.p] && slotKey(o) === key);
  }
  if (idx < 0) { SFX.nope(); return false; }
  const [gone] = state.builds.splice(idx, 1);
  for (const [it, n] of Object.entries(PIECES[gone.p].cost)) addItem(it, n);
  rebuildAll();
  SFX.pickup();
  toast('', `Took down the ${PIECES[gone.p].name.toLowerCase()}.`, 1.6);
  writeSave();
  return true;
}

// ---- Beds and workbenches ----
/** A bed or workbench within reach. */
export function usableAt(p: { x: number; z: number }): { kind: 'bed' | 'workbench' | 'campfire'; b: Built } | null {
  if (state.indoors) return null;
  let best: Built | null = null, bd = 2.4;
  for (const b of state.builds) {
    if (b.p !== 'bed' && b.p !== 'workbench' && b.p !== 'campfire') continue;
    const d = Math.hypot(p.x - b.x, p.z - b.z);
    if (d < bd) { bd = d; best = b; }
  }
  return best ? { kind: best.p as 'bed' | 'workbench' | 'campfire', b: best } : null;
}

const inDanger = () => enemies.some(e => !e.dead && e.state === 'chase');

export function sleep(): boolean {
  if (inDanger()) { SFX.nope(); toast('', 'You cannot sleep with enemies nearby.', 2); return false; }
  state.hp = maxHp(); state.mp = maxMp();
  day.t = 0.3;
  SFX.quest();
  toast('Rested', 'You wake at dawn in your own bed.', 2.5);
  writeSave();
  return true;
}

/** Where you wake after a fall: beside your bed, if you have built one. */
export function homePoint(): { x: number; z: number } | null {
  const bed = state.builds.find(b => b.p === 'bed');
  if (!bed) return null;
  const a = bed.r * Math.PI / 2;
  return { x: bed.x + Math.sin(a) * 1.6, z: bed.z + Math.cos(a) * 1.6 };
}

// ---- Build mode ----
export const PIECE_IDS = Object.keys(PIECES);
export const build = { on: false, sel: 0, rot: 0 };
let ghost: THREE.Object3D | null = null, ghostKey = '';
let target: Built | null = null;
let verdict = { ok: false, why: '' };
const ghostOk = new THREE.MeshBasicMaterial({ color: 0x7dff8a, transparent: true, opacity: 0.4, depthWrite: false });
const ghostBad = new THREE.MeshBasicMaterial({ color: 0xff6a5a, transparent: true, opacity: 0.4, depthWrite: false });

export const buildTarget = () => target;

export function toggleBuild(on = !build.on): void {
  if (on && (state.indoors || player.dead || state.dialog)) { SFX.nope(); if (state.indoors) toast('', 'You can only build outdoors.', 2); return; }
  build.on = on;
  if (!on) dropGhost();
  document.getElementById('buildbar')?.classList.toggle('hidden', !on);
  document.getElementById('actions')?.classList.toggle('hidden', on);
  barSig = '';
}

export function selectPiece(n: number): void { if (n >= 0 && n < PIECE_IDS.length) { build.sel = n; barSig = ''; } }
export function rotatePiece(): void { build.rot = (build.rot + 1) % 4; }
export const placeTarget = () => (target ? placePiece(target) : false);
export const removeTarget = () => (target ? removePiece(target) : false);

function dropGhost(): void { if (ghost) scene.remove(ghost); ghost = null; ghostKey = ''; }

/** The slot in front of the player for the chosen piece. */
function aim(): Built {
  const p = PIECE_IDS[build.sel], slot = PIECES[p].slot;
  const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
  const d = slot === 'free' ? 2.5 : slot === 'edge' ? 3 : 4.2;
  const ax = player.pos.x + fx * d, az = player.pos.z + fz * d;
  if (slot === 'free') return { p, x: Math.round(ax), z: Math.round(az), r: build.rot };
  const i = Math.floor(ax / CELL), j = Math.floor(az / CELL);
  if (slot !== 'edge') return { p, x: i, z: j, r: slot === 'roof' ? build.rot % 2 : 0 };
  const lx = ax - i * CELL, lz = az - j * CELL;
  const opts: [number, Built][] = [[lz, { p, x: i, z: j, r: 0 }], [CELL - lz, { p, x: i, z: j + 1, r: 0 }], [lx, { p, x: i, z: j, r: 1 }], [CELL - lx, { p, x: i + 1, z: j, r: 1 }]];
  return opts.sort((a, b) => a[0] - b[0])[0][1];
}

let barSig = '', barT = 0;
function renderBar(): void {
  const have = (it: string) => itemCount(it);
  const sig = `${build.sel}|${verdict.why}|${PIECE_IDS.map(p => Object.keys(PIECES[p].cost).map(have).join()).join()}`;
  if (sig === barSig) return;
  barSig = sig;
  const list = document.getElementById('buildList'); if (!list) return;
  list.replaceChildren(...PIECE_IDS.map((id, k) => {
    const def = PIECES[id], afford = Object.entries(def.cost).every(([it, n]) => have(it) >= n);
    const cell = document.createElement('div');
    cell.className = 'bpiece' + (k === build.sel ? ' sel' : '') + (afford ? '' : ' poor');
    cell.id = 'piece_' + id;
    cell.title = def.desc ?? def.name;
    cell.innerHTML = `<span class="bk">${(k + 1) % 10}</span><span class="bi">${def.icon}</span><span class="bn">${def.name}</span>` +
      `<span class="bc">${Object.entries(def.cost).map(([it, n]) => `${n}${ITEMS[it].icon}`).join(' ')}</span>`;
    cell.onclick = () => selectPiece(k);
    return cell;
  }));
  const def = PIECES[PIECE_IDS[build.sel]];
  document.getElementById('buildHint')!.textContent = verdict.why || def.desc || 'Click to build.';
  document.getElementById('buildMats')!.textContent = `🪵 ${have('timber')} timber · 🧱 ${have('stone')} stone · Click build · R turn · X take down · B done`;
}

// ---- Fires: two lights follow the nearest built fires ----
const lights: THREE.PointLight[] = [];
let lightT = 0;

export function initBuilding(): void {
  setBuiltGround(builtGround);
  for (let k = 0; k < 2; k++) { const l = new THREE.PointLight(0xff9a40, 0, 16, 1.6); scene.add(l); lights.push(l); }
}

export function updateBuilding(dt: number, time: number): void {
  // flames flicker; lights go to the two nearest fires
  const fires = live.filter(l => l.fire);
  for (const l of fires) { const s = 1 + Math.sin(time * 13 + l.b.x) * 0.08 + Math.sin(time * 7.3 + l.b.z) * 0.06; l.fire!.scale.set(s, s * (1 + Math.sin(time * 9) * 0.1), s); }
  lightT -= dt;
  if (lightT <= 0) {
    lightT = 0.4;
    const near = fires.map(l => ({ l, d: Math.hypot(l.b.x - player.pos.x, l.b.z - player.pos.z) })).filter(f => f.d < 45 && !state.indoors).sort((a, b) => a.d - b.d);
    lights.forEach((light, k) => {
      const f = near[k];
      if (!f) { light.intensity = 0; return; }
      f.l.fire!.getWorldPosition(light.position); light.position.y += 0.6;
      light.intensity = f.l.b.p === 'campfire' ? 28 : 12;
    });
  }
  // roofs over the player's head disappear, so you can see inside
  const under = !state.indoors && live.some(l => l.roofBase !== undefined && Math.floor(player.pos.x / CELL) === l.b.x && Math.floor(player.pos.z / CELL) === l.b.z && player.pos.y < l.roofBase);
  for (const l of live) if (l.roofBase !== undefined) l.obj.visible = !(under && Math.hypot(l.b.x * CELL + 2 - player.pos.x, l.b.z * CELL + 2 - player.pos.z) < 14);

  if (!build.on) return;
  if (state.indoors || player.dead) { toggleBuild(false); return; }
  target = aim();
  verdict = canPlace(target);
  const key = `${slotKey(target)}|${target.p}|${target.r}|${verdict.ok}`;
  if (key !== ghostKey) {
    dropGhost();
    ghostKey = key;
    ghost = make(target).obj;
    const mat = verdict.ok ? ghostOk : ghostBad;
    ghost.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = mat; m.castShadow = false; m.receiveShadow = false; } });
    scene.add(ghost);
  }
  barT -= dt;
  if (barT <= 0) { barT = 0.15; renderBar(); }
}
