import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { angleLerp, clamp, rnd } from '../core/math';
import { HORSES, MODELS, PLACES } from '../data';
import type { CoatDef } from '../data/types';
import { scene } from '../engine/renderer';
import { Character } from '../models/characters';
import { $, toast } from '../ui/dom';
import { resolveCollisions } from '../world/collision';
import { mapPos, outdoorGround } from '../world/interiors';
import { PADDOCK } from '../world/structures';
import { heightAt, WATER } from '../world/terrain';
import { cam, camExtra } from './camera';
import type { Choice } from './dialog';
import { openDialog } from './dialog';
import { keys } from './keys';
import { player } from './player';
import { writeSave } from './save';
import { state, type HorseRec } from './state';

/**
 * Horses. Wild herds graze in the open country (horses.json). Walk up to one and press E to climb on: it bucks,
 * and you hold on by pressing E while the marker is in the green, three times. A tamed horse is yours while you
 * play, but only a stablemaster keeps it for good. H mounts and dismounts, or whistles your horse over.
 * Each horse has a coat (colours for each part of the model) and 1–5 stars of speed, stamina and jump.
 */

// ---- Rolling a horse ----
let nextId = 1;

function pickWeighted<T>(items: T[], weight: (t: T) => number): T {
  let r = Math.random() * items.reduce((s, t) => s + weight(t), 0);
  for (const t of items) { r -= weight(t); if (r <= 0) return t; }
  return items[items.length - 1];
}
/** 1–5 stars; luck rolls again and keeps the best. */
function rollStars(luck: number, min = 1, max = 5): number {
  let best = 1;
  for (let i = 0; i <= luck; i++) best = Math.max(best, pickWeighted([1, 2, 3, 4, 5], s => HORSES.starWeights[s - 1]));
  return clamp(best, min, max);
}
const WILD_COATS = Object.keys(HORSES.coats).filter(c => !HORSES.coats[c].herdOnly);
export function rollHorse(coats = WILD_COATS, maxStars = 5): HorseRec {
  const coat = pickWeighted(coats, c => HORSES.coats[c].weight), def = HORSES.coats[coat];
  const r = (): number => rollStars(def.luck ?? 0, def.minStars ?? 1, maxStars);
  return {
    id: `h${Date.now().toString(36)}${(nextId++).toString(36)}`, name: '', coat,
    speed: r(), stamina: r(), jump: r(), temper: Math.ceil(Math.random() * 5), stable: null,
  };
}
const pickName = () => HORSES.names[Math.floor(Math.random() * HORSES.names.length)];

/** How a horse's stars turn into movement. */
export const gallopSpeed = (h: HorseRec) => 11 + h.speed * 1.6;
export const maxStamina = (h: HorseRec) => 4 + h.stamina * 2.5;
export const jumpSpeed = (h: HorseRec) => 8.5 + h.jump * 0.8;
const TROT = 8.5;
export const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);
const TEMPERS = ['calm', 'steady', 'spirited', 'fiery', 'wild'];
export const temperName = (t: number) => TEMPERS[t - 1];
export function horseSummary(h: HorseRec): string {
  return `${HORSES.coats[h.coat].name} · Speed ${stars(h.speed)} · Stamina ${stars(h.stamina)} · Jump ${stars(h.jump)}`;
}

// ---- Horse in the world ----
const PART: Record<string, keyof CoatDef> = { Main: 'main', Main_Dark: 'dark', Main_Light: 'light', Hair: 'hair', Muzzle: 'muzzle', Hooves: 'hooves' };

/** Give this horse its own copies of the materials, coloured for its coat. */
function paint(model: THREE.Object3D, coat: CoatDef): void {
  model.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const recolour = (src: THREE.Material) => {
      const key = PART[src.name];
      if (!key) return src;
      const mat = (src as THREE.MeshStandardMaterial).clone();
      mat.color.set(coat[key] as string);
      if (key === 'hair' && coat.glow) { mat.emissive = new THREE.Color(coat.glow); mat.emissiveIntensity = 1.4; }
      return mat;
    };
    m.material = Array.isArray(m.material) ? m.material.map(recolour) : recolour(m.material);
  });
}

type Mode = 'wild' | 'flee' | 'wait' | 'come' | 'paddock' | 'ridden' | 'tame';

const SADDLE_LEATHER = new THREE.MeshStandardMaterial({ color: 0x5a3320, roughness: 0.8 });
const SADDLE_BLANKET = new THREE.MeshStandardMaterial({ color: 0x8a2f2a, roughness: 0.9 });

export class Horse {
  readonly char: Character;
  readonly pos = new THREE.Vector3();
  facing = rnd(0, Math.PI * 2);
  speed = 0;
  vy = 0;
  onGround = true;
  mode: Mode;
  target: { x: number; z: number } | null = null;
  /** Timer for the current idea (grazing, fleeing). */
  t = rnd(0, 4);
  grazing = false;
  /** While coming when called: the closest it has got to you. */
  closest = Infinity;
  stamina: number;
  tired = false;
  /** Will not let you near again until this time (after throwing you). */
  shyUntil = 0;
  /** Where it lives: herd centre or paddock. */
  home: { x: number; z: number; r: number };
  fleeFrom = { x: 0, z: 0 };
  /** Where the rider sits, on the horse's back bone. */
  readonly seat = new THREE.Object3D();
  saddle: THREE.Group | null = null;

  constructor(readonly rec: HorseRec, x: number, z: number, mode: Mode, home: { x: number; z: number; r: number }) {
    this.char = new Character('horse');
    paint(this.char.model, HORSES.coats[rec.coat]);
    this.mode = mode;
    this.home = home;
    this.stamina = maxStamina(rec);
    this.pos.set(x, heightAt(x, z), z);
    this.char.root.position.copy(this.pos);
    this.char.root.rotation.y = this.facing;
    // seat and saddle sit in the middle of the back, placed in the horse's own space and then attached to the spine bone so they move with it
    const model = this.char.model, bone = model.getObjectByName('Body') ?? model, k = MODELS.horse.scale;
    this.char.update(0); // stand in the idle pose first: the seat was measured on it
    this.char.root.updateMatrixWorld(true);
    this.seat.position.set(0, SEAT_Y * k, SEAT_Z * k);
    this.char.root.add(this.seat);
    bone.attach(this.seat);
    scene.add(this.char.root);
  }

  /** Show or hide the saddle (owned horses wear one). */
  setSaddle(on: boolean): void {
    if (on === !!this.saddle) return;
    if (!on) { this.saddle!.removeFromParent(); this.saddle = null; return; }
    const s = new THREE.Group();
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.05, 0.85), SADDLE_BLANKET); blanket.position.y = -0.04;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.62), SADDLE_LEATHER);
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.12), SADDLE_LEATHER); front.position.set(0, 0.1, 0.32);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.1), SADDLE_LEATHER); back.position.set(0, 0.08, -0.33);
    for (const side of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.6, 0.06), SADDLE_LEATHER); strap.position.set(side * 0.3, -0.3, 0.12);
      const stirrup = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.015, 4, 8), new THREE.MeshStandardMaterial({ color: 0x9aa2aa, metalness: 0.6, roughness: 0.4 }));
      stirrup.position.set(side * 0.33, -0.6, 0.12); stirrup.rotation.y = Math.PI / 2;
      s.add(strap, stirrup);
    }
    s.add(blanket, seat, front, back);
    s.traverse(o => { o.castShadow = true; });
    // the seat keeps the horse's own metres and axes (see the constructor), so the saddle is built in those
    s.position.y = -SADDLE_BELOW;
    this.seat.add(s);
    this.saddle = s;
  }

  dispose(): void { this.char.root.removeFromParent(); }

  /** Move along the ground towards its facing at its speed, sliding along deep water and around obstacles. */
  step(dt: number, wantSpeed: number, accel = 8): void {
    this.speed += clamp(wantSpeed - this.speed, -accel * 1.6 * dt, accel * dt);
    if (this.speed > 0.01) {
      // in small steps, so a galloping horse cannot skip through a fence between two frames
      const total = this.speed * dt, n = Math.ceil(total / 0.35), d = total / n, deep = WATER - 0.9, p = this.pos;
      for (let i = 0; i < n; i++) {
        const nx = p.x + Math.sin(this.facing) * d, nz = p.z + Math.cos(this.facing) * d;
        if (outdoorGround(nx, nz) > deep) { p.x = nx; p.z = nz; }
        else if (outdoorGround(nx, p.z) > deep) p.x = nx;
        else if (outdoorGround(p.x, nz) > deep) p.z = nz;
        else { this.speed *= 0.5; break; }
        resolveCollisions(p, 0.8, true);
      }
    }
    const ground = outdoorGround(this.pos.x, this.pos.z);
    this.vy -= 26 * dt;
    this.pos.y += this.vy * dt;
    if (this.pos.y <= ground) { this.pos.y = ground; this.vy = 0; this.onGround = true; }
    else if (this.pos.y - ground > 0.4) this.onGround = false;
  }

  animate(dt: number): void {
    const c = this.char;
    if (!this.onGround) c.play('jump', { fade: 0.15 });
    else if (this.speed > 5) c.play('run', { duration: clamp(9 / this.speed, 0.45, 1.1), fade: 0.25 });
    else if (this.speed > 0.4) c.play('walk', { duration: clamp(2.6 / this.speed, 0.8, 2.2), fade: 0.25 });
    else c.play(this.grazing ? 'graze' : 'idle', { fade: 0.4 });
    c.root.position.copy(this.pos);
    c.root.rotation.y = this.facing;
    c.update(dt);
  }

  turnTo(x: number, z: number, dt: number, rate = 4): void {
    this.facing = angleLerp(this.facing, Math.atan2(x - this.pos.x, z - this.pos.z), Math.min(1, dt * rate));
  }
}

/**
 * The middle of the horse's back, in the model's own units (times its scale gives metres): the lowest point of the
 * back, between withers and rump. The saddle sits a little below the seat; the rider's hips a little above it.
 */
const SEAT_Y = 3.45, SEAT_Z = 0, SADDLE_BELOW = 0.03, HIPS_ABOVE = 0.1;
/** Directions of the rider's thighs and shins (x is outwards, y up, z forwards), so the legs hang down both sides. */
const THIGH = new THREE.Vector3(0.9, -0.45, 0.2).normalize(), SHIN = new THREE.Vector3(0.22, -0.97, 0.1).normalize();
const legA = new THREE.Vector3(), legB = new THREE.Vector3(), legDir = new THREE.Vector3(), qRoot = new THREE.Quaternion(), qParent = new THREE.Quaternion(), qTurn = new THREE.Quaternion();

/** Turn a bone (in its current pose) so the segment from it to its child points along dir (in the rider's own space). */
function aimBone(bone: THREE.Object3D, child: THREE.Object3D, dir: THREE.Vector3, side: number): void {
  bone.getWorldPosition(legA); child.getWorldPosition(legB);
  legB.sub(legA).normalize();
  legDir.set(dir.x * side, dir.y, dir.z).applyQuaternion(qRoot);
  qTurn.setFromUnitVectors(legB, legDir);
  // world turn -> the bone's local space: q_local' = parent⁻¹ · turn · parent · q_local
  bone.parent!.getWorldQuaternion(qParent);
  bone.quaternion.premultiply(qParent.clone().invert().multiply(qTurn).multiply(qParent));
  bone.updateMatrixWorld(true);
}

/** Sit the rider astride: hips on the seat, one leg down each side of the horse. */
export function seatPose(c: Character, h: Horse): void {
  const m = c.model, hips = m.getObjectByName('hips');
  h.seat.getWorldPosition(c.root.position);
  c.root.updateMatrixWorld(true);
  if (hips) {
    hips.getWorldPosition(legA);
    c.root.position.x += c.root.position.x - legA.x;
    c.root.position.z += c.root.position.z - legA.z;
    c.root.position.y += c.root.position.y + HIPS_ABOVE - legA.y;
    c.root.updateMatrixWorld(true);
  }
  c.root.getWorldQuaternion(qRoot);
  for (const [s, side] of [['l', 1], ['r', -1]] as const) {
    const up = m.getObjectByName('upperleg' + s), low = m.getObjectByName('lowerleg' + s), foot = m.getObjectByName('foot' + s);
    if (!up || !low || !foot) continue;
    aimBone(up, low, THIGH, side);
    aimBone(low, foot, SHIN, side);
  }
}

// ---- Herds ----
interface Herd { x: number; z: number; n: number; coats?: string[]; recs: HorseRec[]; horses: Horse[]; spawned: boolean }
const herds: Herd[] = HORSES.herds.map(h => ({ ...h, recs: [], horses: [], spawned: false }));
const SPAWN_AT = 170, DESPAWN_AT = 230;

function dryNear(x: number, z: number, r: number): { x: number; z: number } {
  for (let i = 0; i < 20; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.random() * r, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    if (heightAt(px, pz) > WATER + 0.3) return { x: px, z: pz };
  }
  return { x, z };
}

function updateHerdSpawns(): void {
  const me = mapPos(player.pos);
  for (const h of herds) {
    const d = Math.hypot(me.x - h.x, me.z - h.z);
    if (!h.spawned && d < SPAWN_AT) {
      while (h.recs.length < h.n) h.recs.push(rollHorse(h.coats));
      h.horses = h.recs.map(rec => { const s = dryNear(h.x, h.z, 12); return new Horse(rec, s.x, s.z, 'wild', { x: h.x, z: h.z, r: 18 }); });
      h.spawned = true;
    } else if (h.spawned && d > DESPAWN_AT) {
      for (const hz of h.horses) hz.dispose();
      h.horses = []; h.spawned = false;
    }
  }
}

function spook(herd: Herd | undefined, from: { x: number; z: number }): void {
  for (const h of herd?.horses ?? []) {
    if (h.mode !== 'wild' && h.mode !== 'flee') continue;
    if (h.mode === 'wild') SFX.snort();
    h.mode = 'flee'; h.t = rnd(3, 5); h.fleeFrom = { x: from.x, z: from.z }; h.grazing = false;
  }
}

function updateWild(h: Horse, herd: Herd, dt: number): void {
  const dx = player.pos.x - h.pos.x, dz = player.pos.z - h.pos.z, d = Math.hypot(dx, dz);
  const sprinting = !!(keys.ShiftLeft || keys.ShiftRight);
  const rushing = !state.indoors && !player.dead && ((rider && rider.speed > 10) || (!rider && sprinting && d < 9));
  if (h.mode === 'wild' && d < 12 && rushing) spook(herd, player.pos);
  if (h.mode === 'flee') {
    h.t -= dt;
    h.turnTo(h.pos.x * 2 - h.fleeFrom.x, h.pos.z * 2 - h.fleeFrom.z, dt, 5);
    h.step(dt, 13, 10);
    if (h.t <= 0) { h.mode = 'wild'; h.target = null; h.t = rnd(1, 3); }
    return;
  }
  wander(h, dt, 1.8);
}

/** Amble about home: walk to a spot, then stand and graze a while. */
function wander(h: Horse, dt: number, walk: number, inBox?: (x: number, z: number) => boolean): void {
  if (h.target) {
    const tx = h.target.x - h.pos.x, tz = h.target.z - h.pos.z;
    h.turnTo(h.target.x, h.target.z, dt, 3);
    h.step(dt, walk, 3);
    if (Math.hypot(tx, tz) < 1 || (inBox && !inBox(h.pos.x, h.pos.z))) { h.target = null; h.t = rnd(3, 9); h.grazing = Math.random() < 0.7; }
    return;
  }
  h.step(dt, 0, 4);
  h.t -= dt;
  if (h.t > 0) return;
  // drift back towards home if it has wandered (after fleeing), else pick a nearby spot
  const far = Math.hypot(h.pos.x - h.home.x, h.pos.z - h.home.z) > h.home.r;
  const a = Math.random() * Math.PI * 2, r = Math.random() * h.home.r * 0.8;
  const t = far ? { x: h.home.x + Math.cos(a) * 4, z: h.home.z + Math.sin(a) * 4 } : { x: h.home.x + Math.cos(a) * r, z: h.home.z + Math.sin(a) * r };
  if (heightAt(t.x, t.z) < WATER + 0.2) { h.t = 1; return; }
  h.target = t; h.grazing = false;
}

// ---- Your horse ----
/** The horse out with you (tamed or taken from a stable), the one you are sitting on, and a tamed horse not yet stabled. */
export let mine: Horse | null = null;
let rider: Horse | null = null;
let stray: HorseRec | null = null;
/** Kept horses grazing in their stable's paddock. */
let paddocked: Horse[] = [];

export const mounted = () => !!rider && !taming.on;
/** Set by a race during its countdown: the horse stands still whatever you press. */
export const ride = { hold: false };
export const riderHorse = () => rider;
/** The record of the horse out with you, if any. */
export function myHorse(): HorseRec | null {
  return stray ?? state.horses.find(h => h.id === state.horse) ?? null;
}
export const keptHorse = (id: string) => state.horses.find(h => h.id === id);

/** Rebuild the paddocks from the save: every kept horse that is not out with you grazes at its stable. */
export function syncPaddocks(): void {
  for (const h of paddocked) h.dispose();
  paddocked = [];
  for (const rec of state.horses) {
    if (rec.id === state.horse || !rec.stable || !PLACES[rec.stable]) continue;
    const p = PLACES[rec.stable], cx = p.x + PADDOCK.dx, cz = p.z + PADDOCK.dz;
    const h = new Horse(rec, cx + rnd(-3, 3), cz + rnd(-3, 3), 'paddock', { x: cx, z: cz, r: PADDOCK.half - 1.5 });
    h.setSaddle(false);
    paddocked.push(h);
  }
}

/** New game or a save loaded: no horse in the world yet; kept horses go to their paddocks. */
export function resetHorses(): void {
  if (rider) leaveSaddle();
  mine?.dispose(); mine = null; stray = null; rider = null;
  taming.on = false; $('tamebar').classList.add('hidden');
  camExtra.dist = 0; camExtra.height = 0;
  syncPaddocks();
}

/** Spawn the horse out with you (if it is not in the world already) somewhere behind you, out of sight. */
function bringOut(rec: HorseRec, near: boolean): Horse {
  if (mine && mine.rec.id === rec.id) return mine;
  mine?.dispose();
  const back = cam.yaw, d = near ? 3 : 28;
  let x = player.pos.x + Math.sin(back) * d, z = player.pos.z + Math.cos(back) * d;
  if (heightAt(x, z) < WATER + 0.2) { x = player.pos.x + 2; z = player.pos.z; }
  mine = new Horse(rec, x, z, 'wait', { x, z, r: 6 });
  mine.setSaddle(true);
  return mine;
}

function seatRider(h: Horse): void {
  rider = h;
  player.actionT = 0;
  player.vy = 0;
}

/** Get off: stand beside the horse. */
function leaveSaddle(throwOff = false): void {
  const h = rider;
  rider = null;
  if (!h) return;
  const side = h.facing + Math.PI / 2, d = 1.6;
  player.pos.set(h.pos.x + Math.sin(side) * d, h.pos.y, h.pos.z + Math.cos(side) * d);
  resolveCollisions(player.pos, 0.45, true);
  player.pos.y = Math.max(player.pos.y, outdoorGround(player.pos.x, player.pos.z));
  player.vy = throwOff ? 7 : 0;
  player.onGround = !throwOff;
  player.char.root.rotation.set(0, h.facing, 0);
  player.char.play(throwOff ? 'hit' : 'idle', { restart: true });
  if (throwOff) player.actionT = 0.6;
}

export function mount(): void {
  if (!mine || rider || player.dead || state.indoors) return;
  seatRider(mine);
  mine.mode = 'ridden';
  SFX.snort();
}

export function dismount(): void {
  if (!rider || taming.on) return;
  const h = rider;
  leaveSaddle();
  h.mode = 'wait'; h.target = null;
}

/** H: get on or off, or whistle your horse over. */
export function horseKey(): void {
  if (player.dead || state.dialog || taming.on) return;
  if (rider) { dismount(); return; }
  if (state.indoors) { toast('', 'Your horse waits outside.', 2); return; }
  const rec = myHorse();
  if (!rec) {
    toast('No horse', state.horses.length ? 'Your horses are at the stables. Take one out there.' : 'Tame a wild horse (E), or buy one at a stable.', 3);
    return;
  }
  if (mine && mine.pos.distanceTo(player.pos) < 3.5) { mount(); return; }
  SFX.whistle();
  const h = bringOut(rec, false);
  if (h.pos.distanceTo(player.pos) > 90) {
    // too far to hear: it turns up from behind you instead
    const x = player.pos.x + Math.sin(cam.yaw) * 28, z = player.pos.z + Math.cos(cam.yaw) * 28;
    if (heightAt(x, z) > WATER + 0.2) h.pos.set(x, heightAt(x, z), z); else h.pos.copy(player.pos);
  }
  h.mode = 'come'; h.grazing = false; h.t = 3; h.closest = Infinity;
}

/** Put the horse out with you at (x, z) facing a direction, with you in the saddle and full stamina (a race start). */
export function readyHorse(x: number, z: number, facing: number): boolean {
  const rec = myHorse();
  if (!rec || player.dead || state.indoors) return false;
  if (taming.on) return false;
  const h = bringOut(rec, true);
  if (rider && rider !== h) leaveSaddle();
  const y = heightAt(x, z);
  h.pos.set(x, y, z); h.facing = facing; h.speed = 0; h.vy = 0;
  h.stamina = maxStamina(rec); h.tired = false;
  player.pos.set(x, y, z);
  if (!rider) mount();
  return true;
}

/** Your horse standing close by, ready to ride. */
export function horseNear(): Horse | null {
  return mine && !rider && !state.indoors && mine.mode !== 'come' && mine.pos.distanceTo(player.pos) < 3.5 ? mine : null;
}

/** Called by the player each frame while riding (or being bucked about while taming). */
export function rideStep(dt: number, ix: number, iz: number, sprint: boolean, jump: boolean): void {
  const h = rider!;
  // teleported (fast travel, respawn): bring the horse along
  if (Math.hypot(h.pos.x - player.pos.x, h.pos.z - player.pos.z) > 6) { h.pos.copy(player.pos); h.speed = 0; }
  if (taming.on) {
    h.step(dt, 0, 10);
    h.grazing = false;
  } else {
    if (ride.hold) { ix = 0; iz = 0; jump = false; }
    const moving = Math.hypot(ix, iz) > 0;
    if (moving) h.facing = angleLerp(h.facing, Math.atan2(ix, iz), Math.min(1, dt * 4.5));
    const gallop = moving && sprint && !h.tired;
    h.step(dt, !moving ? 0 : gallop ? gallopSpeed(h.rec) : TROT, gallop ? 9 : 7);
    const max = maxStamina(h.rec);
    if (gallop && h.speed > TROT + 0.5) { h.stamina -= dt; if (h.stamina <= 0) { h.stamina = 0; h.tired = true; SFX.snort(); } }
    else { h.stamina = Math.min(max, h.stamina + (dt * max) / 8); if (h.tired && h.stamina > max * 0.35) h.tired = false; }
    if (jump && h.onGround) { h.vy = jumpSpeed(h.rec); h.onGround = false; }
  }
  player.pos.copy(h.pos);
  player.facing = h.facing;
  player.onGround = true;
  h.animate(dt);
  // bucking while you hold on
  if (taming.on) {
    const k = Math.sin(state.time * 7) * (0.18 + taming.hits * 0.05);
    h.char.root.rotation.x = k;
    h.char.root.rotation.z = Math.sin(state.time * 4.3) * 0.08;
    if (h.onGround && Math.random() < dt * 1.5) { h.vy = 3; h.onGround = false; }
  } else { h.char.root.rotation.x = 0; h.char.root.rotation.z = 0; }
  h.char.root.updateMatrixWorld(true);
  const c = player.char;
  c.root.rotation.set(h.char.root.rotation.x, h.facing, h.char.root.rotation.z, 'YXZ');
  c.play('ride', { fade: 0.15 });
  c.update(dt);
  seatPose(c, h);
}

// ---- Taming ----
export const taming = { on: false, horse: null as Horse | null, hits: 0, marker: 0, dir: 1, zoneAt: 0, zone: 0.3, speed: 1, herd: null as Herd | null };

/** A wild horse close enough to climb on. */
export function wildNear(): Horse | null {
  if (rider || state.indoors || player.dead) return null;
  let best: Horse | null = null, bd = 3.2;
  for (const herd of herds) for (const h of herd.horses) {
    if (h.mode !== 'wild') continue;
    const d = h.pos.distanceTo(player.pos);
    if (d < bd) { best = h; bd = d; }
  }
  return best;
}

function newZone(): void {
  const t = taming.horse!.rec.temper;
  taming.zone = Math.max(0.1, 0.34 - t * 0.035 - taming.hits * 0.03);
  taming.zoneAt = rnd(0.05, 0.95 - taming.zone);
  taming.speed = 0.75 + t * 0.18 + taming.hits * 0.15;
  const z = $('tameZone');
  z.style.left = taming.zoneAt * 100 + '%'; z.style.width = taming.zone * 100 + '%';
  $('tamePips').textContent = '●'.repeat(taming.hits) + '○'.repeat(3 - taming.hits);
}

export function startTaming(h: Horse): void {
  if (state.time < h.shyUntil) { toast('', 'It shies away from you. Give it time.', 2); SFX.snort(); return; }
  const herd = herds.find(hd => hd.horses.includes(h)) ?? null;
  Object.assign(taming, { on: true, horse: h, hits: 0, marker: 0, dir: 1, herd });
  h.mode = 'tame'; h.target = null; h.grazing = false;
  seatRider(h);
  SFX.neigh();
  $('tamebar').classList.remove('hidden');
  $('tameTitle').textContent = `Hold on! (${temperName(h.rec.temper)})`;
  newZone();
}

/** E or click while taming. */
export function tameAction(): void {
  if (!taming.on) return;
  const h = taming.horse!;
  if (taming.marker >= taming.zoneAt && taming.marker <= taming.zoneAt + taming.zone) {
    taming.hits++;
    SFX.hit();
    if (taming.hits >= 3) { tamed(h); return; }
    newZone();
  } else {
    // thrown off: it bolts with its herd and will not trust you for a while
    endTaming();
    leaveSaddle(true);
    h.shyUntil = state.time + 25;
    h.mode = 'wild';
    h.char.root.rotation.set(0, h.facing, 0);
    spook(taming.herd ?? undefined, player.pos);
    SFX.neigh();
    toast('Thrown off!', 'The horse bolts. Try another, or come back later.', 2.6);
  }
}

function endTaming(): void {
  taming.on = false;
  $('tamebar').classList.add('hidden');
}

function tamed(h: Horse): void {
  endTaming();
  const herd = taming.herd;
  if (herd) { herd.horses = herd.horses.filter(x => x !== h); herd.recs = herd.recs.filter(r => r !== h.rec); }
  // a tamed horse you had not stabled goes back to the wild; a kept horse that was out goes home
  if (mine && mine !== h) { mine.dispose(); if (stray) toast('', `${stray.name} wanders back to the wild.`, 2.4); }
  if (state.horse) { state.horse = null; syncPaddocks(); }
  h.rec.name = pickName();
  stray = h.rec;
  mine = h; h.mode = 'ridden'; h.setSaddle(true);
  h.char.root.rotation.set(0, h.facing, 0);
  SFX.quest();
  toast(`You tamed ${h.rec.name}!`, horseSummary(h.rec), 4.5);
  setTimeout(() => toast('Keep your horse', `Take ${h.rec.name} to a stable to keep for good.`, 3.5), 4600);
}

// ---- Stables ----
const nearestStable = (x: number, z: number) => Object.entries(PLACES).filter(([, p]) => p.kind === 'stable')
  .reduce((a, b) => (Math.hypot(a[1].x - x, a[1].z - z) < Math.hypot(b[1].x - x, b[1].z - z) ? a : b))[0];

/** The stablemaster's choices: keep the horse you came with, take one out, buy one, let one go. */
export function stableMenu(speaker: string, at: { x: number; z: number }, back: () => void): Choice[] {
  const sid = nearestStable(at.x, at.z), here = PLACES[sid].name, out: Choice[] = [];
  const say = (lines: string[]) => openDialog(speaker, lines, undefined, stableMenu(speaker, at, back));
  const rec = myHorse();
  if (rec && stray === rec) {
    out.push({ label: `Keep ${rec.name} here`, act: () => {
      if (state.horses.length >= HORSES.maxKept) { SFX.nope(); say([`I've only got room for ${HORSES.maxKept} of yours. Let one go first.`]); return; }
      rec.stable = sid; state.horses.push(rec); stray = null; state.horse = rec.id;
      SFX.quest(); writeSave();
      say([`${rec.name}, is it? A fine ${HORSES.coats[rec.coat].name.toLowerCase()}. She's yours for good now, and her stall is here at ${here}.`, `${horseSummary(rec)}. Temper: ${temperName(rec.temper)}.`]);
    } });
  } else if (rec) {
    out.push({ label: `Put ${rec.name} in the paddock`, act: () => {
      if (rider) dismount();
      rec.stable = sid; state.horse = null;
      mine?.dispose(); mine = null;
      syncPaddocks(); writeSave();
      say([`I'll look after ${rec.name}. Come and fetch her whenever you like.`]);
    } });
  }
  for (const h of state.horses) {
    if (h.id === state.horse) continue;
    const fetched = h.stable !== sid, where = fetched ? ` (from ${PLACES[h.stable ?? '']?.name ?? 'elsewhere'})` : '';
    out.push({ label: `Ride ${h.name}${where}`, act: () => {
      if (stray) { toast('', `${stray.name} wanders back to the wild.`, 2.4); stray = null; }
      if (rider) leaveSaddle();
      mine?.dispose(); mine = null;
      state.horse = h.id; h.stable = sid;
      syncPaddocks();
      bringOut(h, true);
      writeSave();
      say([!fetched ? `Here's ${h.name}, saddled and ready. Press H to climb on.` : `I sent for ${h.name}. Here she is, saddled and ready. Press H to climb on.`]);
    } });
  }
  if (state.horses.length) out.push({ label: 'How are my horses?', act: () => say(state.horses.map(h =>
    `${h.name}: ${horseSummary(h)}. Temper: ${temperName(h.temper)}. ${h.id === state.horse ? 'Out with you.' : `At ${PLACES[h.stable ?? '']?.name ?? 'the stables'}.`}`)) });
  out.push({ label: `Buy a horse (${HORSES.price} gold)`, act: () => {
    if (state.horses.length >= HORSES.maxKept) { SFX.nope(); say([`You've ${HORSES.maxKept} horses already. Let one go first.`]); return; }
    if (state.gold < HORSES.price) { SFX.nope(); say([`${HORSES.price} gold, friend. Or catch one yourself: they're free, if you can hold on.`]); return; }
    state.gold -= HORSES.price;
    const h = rollHorse(HORSES.bought, 3);
    h.name = pickName(); h.stable = sid; state.horses.push(h);
    SFX.quest(); writeSave(); syncPaddocks();
    say([`That one's ${h.name}. ${horseSummary(h)}.`, 'Steady and honest. She grazes in the paddock until you ask for her.']);
  } });
  const keep = state.horses.filter(h => h.id !== state.horse);
  if (keep.length) out.push({ label: 'Let a horse go', act: () => openDialog(speaker, ['Which one? She will go back to the wild herds.'], undefined, [
    ...keep.map(h => ({ label: `${h.name} (${HORSES.coats[h.coat].name})`, act: () => {
      state.horses = state.horses.filter(x => x !== h); syncPaddocks(); writeSave();
      say([`Off she goes. Fare well, ${h.name}.`]);
    } })),
    { label: 'Never mind.', act: () => say(['Right you are.']) },
  ]) });
  out.push({ label: 'That is all.', act: back });
  return out;
}

// ---- Every frame ----
let spawnTimer = 0, hoofT = 0;
export function updateHorses(dt: number): void {
  spawnTimer -= dt;
  if (spawnTimer <= 0) { spawnTimer = 1; updateHerdSpawns(); }
  for (const herd of herds) for (const h of herd.horses) {
    if (h === rider) continue;
    updateWild(h, herd, dt);
    h.animate(dt);
  }
  for (const h of paddocked) {
    const cx = h.home.x, cz = h.home.z, r = h.home.r;
    wander(h, dt, 1.4, (x, z) => Math.abs(x - cx) < r + 0.5 && Math.abs(z - cz) < r + 0.5);
    h.pos.x = clamp(h.pos.x, cx - r - 0.5, cx + r + 0.5); h.pos.z = clamp(h.pos.z, cz - r - 0.5, cz + r + 0.5);
    h.animate(dt);
  }
  if (mine && mine !== rider) {
    const h = mine, d = h.pos.distanceTo(player.pos);
    if (h.mode === 'come') {
      h.turnTo(player.pos.x, player.pos.z, dt, 6);
      h.step(dt, d > 12 ? 14 : d > 3 ? 5 : 0, 10);
      // not getting any closer (a fence or rocks in the way): it finds its own way round and turns up beside you
      if (d < h.closest - 0.5) { h.closest = d; h.t = 3; }
      h.t -= dt;
      if (h.t < 0 && !state.indoors) {
        const x = player.pos.x - Math.sin(player.facing) * 2.5, z = player.pos.z - Math.cos(player.facing) * 2.5;
        h.pos.set(x, heightAt(x, z), z); h.speed = 0; h.t = 3; h.closest = Infinity;
      }
      if (d < 3.2) { h.mode = 'wait'; h.t = rnd(4, 8); SFX.snort(); }
    } else {
      h.home = { x: h.pos.x, z: h.pos.z, r: 3 };
      h.step(dt, 0, 6);
      h.t -= dt;
      if (h.t <= 0) { h.t = rnd(4, 10); h.grazing = !h.grazing; }
    }
    h.animate(dt);
  }
  // riding: camera eases back; death and doors get you off
  if (rider && player.dead) {
    const h = rider;
    if (taming.on) endTaming();
    rider = null;
    player.char.root.rotation.set(0, h.facing, 0);
    h.mode = h === mine ? 'wait' : 'wild';
    h.char.root.rotation.set(0, h.facing, 0);
  }
  const k = Math.min(1, dt * 3);
  camExtra.dist += ((mounted() ? 3 : 0) - camExtra.dist) * k;
  camExtra.height += ((rider ? 1.1 : 0) - camExtra.height) * k;
  if (taming.on) {
    taming.marker += taming.dir * taming.speed * dt;
    if (taming.marker >= 1) { taming.marker = 1; taming.dir = -1; } else if (taming.marker <= 0) { taming.marker = 0; taming.dir = 1; }
    $('tameMark').style.left = taming.marker * 100 + '%';
  }
  // hoofbeats while galloping
  if (mounted() && rider!.onGround && rider!.speed > 3) {
    hoofT -= dt * rider!.speed;
    if (hoofT <= 0) { hoofT = 3.2; SFX.hoof(); }
  }
  // HUD: stamina while riding
  const bar = $('horsebar');
  bar.classList.toggle('hidden', !mounted());
  if (mounted()) {
    const h = rider!;
    $('horseName').textContent = h.rec.name;
    const f = $('horseFill');
    f.style.width = (h.stamina / maxStamina(h.rec)) * 100 + '%';
    f.classList.toggle('tired', h.tired);
  }
}

/** Test hooks. */
export const horseDebug = {
  herds, get stray() { return stray; }, get paddocked() { return paddocked; },
  /** A standing horse of a given coat (for screenshots). */
  show(coat: string, x: number, z: number, facing: number, saddle = false): Horse {
    const rec = { ...rollHorse([coat]), name: coat };
    const h = new Horse(rec, x, z, 'wait', { x, z, r: 0 });
    h.facing = facing; h.setSaddle(saddle); h.animate(0);
    return h;
  },
};
