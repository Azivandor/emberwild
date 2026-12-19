import { clearPoison } from './poison';
import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { angleLerp, clamp } from '../core/math';
import { scene } from '../engine/renderer';
import { Character, type Anim } from '../models/characters';
import { $, flashHit, floatText, toast } from '../ui/dom';
import { resolveCollisions } from '../world/collision';
import { heightAt, WATER } from '../world/terrain';
import { clampToRoom, groundAt, mapPos } from '../world/interiors';
import { updateChunks } from '../world/chunks';
import { cam, PITCH_MAX, PITCH_MIN } from './camera';
import { resolveAttack } from './combat';
import { keys } from './keys';
import { writeSave } from './save';
import { homePoint } from './building';
import { CLASSES, PLACES, RACES } from '../data';
import { dressCharacter } from './equipment';
import { damageTaken, maxHp, maxMp, state } from './state';
import { coldSpeed } from './cold';
import { riderHorse, rideStep, taming } from './horses';
import { snowball } from './snowball';

export const SPAWN_POINT = { x: 2, z: 9 };

export const player = {
  pos: new THREE.Vector3(SPAWN_POINT.x, 0, SPAWN_POINT.z),
  vy: 0,
  onGround: true,
  facing: Math.PI,
  phase: 0,
  attackT: -1,
  attackHit: false,
  /** Length of the current attack and when its blow lands, from the weapon. */
  attackDur: 0.45,
  attackHitAt: 0.2,
  castT: -1,
  fireCd: 0,
  lastHurt: -99,
  dead: false,
  deadT: 0,
  /** Time left on a one-shot animation (attack, cast, potion) before movement animations take over again. */
  actionT: 0,
  combo: 0,
  char: null as unknown as Character,
};

/** Play a one-shot animation that movement animations should not interrupt. */
export function playerAction(anim: Anim, duration: number): void {
  player.char.play(anim, { duration, restart: true, fade: 0.08 });
  player.actionT = duration;
}

export function initPlayer(): void {
  player.pos.y = heightAt(player.pos.x, player.pos.z);
  rebuildPlayer();
}

/** (Re)build the player's model for the current class, race and equipment. */
export function rebuildPlayer(): void {
  const old = player.char;
  if (old) scene.remove(old.root);
  const c = new Character(CLASSES[state.cls].model);
  dressCharacter(c);
  c.root.position.copy(player.pos);
  c.root.rotation.y = player.facing;
  scene.add(c.root);
  player.char = c;
}

/** Damage the player (armour applies). `venom`: a poison tick (game/poison.ts), quiet and green, no armour. */
export function hurtPlayer(raw: number, venom = false): void {
  if (player.dead) return;
  const n = venom ? Math.max(1, Math.round(raw)) : Math.max(1, Math.round(raw * damageTaken()));
  state.hp -= n;
  floatText(player.pos.clone().setY(player.pos.y + 2.4), '-' + n, venom ? 'venom' : 'hurt');
  if (venom) { if (state.hp <= 0) killPlayer(); return; }
  player.lastHurt = state.time;
  SFX.hurt(); flashHit();
  state.shake = Math.max(state.shake, 0.2);
  if (state.hp <= 0) killPlayer();
}

function killPlayer(): void {
  state.hp = 0; player.dead = true; player.deadT = 0;
  SFX.die();
  player.char.play('death', { fade: 0.1 });
  $('death').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}

function respawn(): void {
  player.dead = false;
  $('death').classList.add('hidden');
  const lost = Math.floor(state.gold * 0.1);
  state.gold -= lost;
  state.hp = maxHp(); state.mp = maxMp();
  clearPoison();
  // wake beside your bed if you built one, else in the nearest town you know (Ashvale's fire, or another town's centre)
  const here = mapPos(player.pos);
  let best = SPAWN_POINT as { x: number; z: number }, bestD = Math.hypot(here.x - best.x, here.z - best.z);
  for (const id of state.discovered) {
    const p = PLACES[id];
    if (!p?.travel || id === 'village') continue;
    const a = { x: p.x + 5, z: p.z + 9 }, d = Math.hypot(here.x - a.x, here.z - a.z);
    if (d < bestD) { best = a; bestD = d; }
  }
  const home = homePoint();
  if (home) best = home;
  state.indoors = null;
  player.pos.set(best.x, groundAt(best.x, best.z), best.z);
  updateChunks(best.x, best.z, 9);
  player.vy = 0;
  player.actionT = 0;
  player.char.play('idle', { restart: true });
  if (lost) toast('', 'You lost ' + lost + ' gold.', 2);
  writeSave();
}

const fwd = new THREE.Vector3(), right = new THREE.Vector3();

/** Mana always comes back; health after a few seconds out of combat. */
function regenerate(dt: number): void {
  state.mp = Math.min(maxMp(), state.mp + dt * (3 + state.level * 0.4) * (1 + (RACES[state.race].manaRegen ?? 0)));
  if (state.time - player.lastHurt > 6) state.hp = Math.min(maxHp(), state.hp + dt * maxHp() * 0.02);
}

export function updatePlayer(dt: number): void {
  const c = player.char;
  if (player.dead) {
    player.deadT += dt;
    c.update(dt);
    if (player.deadT > 3.5) respawn();
    return;
  }
  fwd.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  right.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
  let ix = 0, iz = 0;
  if (!state.dialog && !snowball.on) {
    const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    ix = fwd.x * f + right.x * s; iz = fwd.z * f + right.z * s;
    if (keys.ArrowLeft) cam.yaw += dt * 2;
    if (keys.ArrowRight) cam.yaw -= dt * 2;
    if (keys.ArrowUp) cam.pitch = clamp(cam.pitch - dt, PITCH_MIN, PITCH_MAX);
    if (keys.ArrowDown) cam.pitch = clamp(cam.pitch + dt, PITCH_MIN, PITCH_MAX);
  }
  const il = Math.hypot(ix, iz);
  const sprinting = !!(keys.ShiftLeft || keys.ShiftRight);
  if (riderHorse()) {
    if (taming.on) { ix = 0; iz = 0; }
    rideStep(dt, ix, iz, sprinting, !!keys.Space && !state.dialog);
    regenerate(dt);
    return;
  }
  let speed = (sprinting ? 10 : 6.2) * coldSpeed();
  if (player.attackT >= 0 || player.castT >= 0) speed *= 0.35;
  if (il > 0) {
    ix /= il; iz /= il;
    if (player.attackT < 0) player.facing = angleLerp(player.facing, Math.atan2(ix, iz), Math.min(1, dt * 12));
    const p = player.pos, nx = p.x + ix * speed * dt, nz = p.z + iz * speed * dt, deep = WATER - 1.0;
    // slide along deep water instead of stopping dead
    if (state.indoors || groundAt(nx, nz) > deep) { p.x = nx; p.z = nz; }
    else if (groundAt(nx, p.z) > deep) p.x = nx;
    else if (groundAt(p.x, nz) > deep) p.z = nz;
    player.phase += dt * speed * 1.6;
  }
  resolveCollisions(player.pos, 0.45, !state.indoors);
  clampToRoom(player.pos, 0.9);

  // jump and gravity
  const ground = groundAt(player.pos.x, player.pos.z);
  if (keys.Space && player.onGround && !state.dialog && !snowball.on) { player.vy = 9; player.onGround = false; }
  player.vy -= 26 * dt;
  player.pos.y += player.vy * dt;
  if (player.pos.y <= ground) { player.pos.y = ground; player.vy = 0; player.onGround = true; }
  else if (player.pos.y - ground > 0.3) player.onGround = false;

  // attack timing
  if (player.attackT >= 0) {
    player.attackT += dt;
    if (!player.attackHit && player.attackT >= player.attackHitAt) { player.attackHit = true; resolveAttack(); }
    if (player.attackT >= player.attackDur) player.attackT = -1;
  }
  if (player.castT >= 0) { player.castT += dt; if (player.castT > 0.35) player.castT = -1; }
  player.fireCd = Math.max(0, player.fireCd - dt);

  regenerate(dt);

  // animation
  c.root.position.copy(player.pos);
  c.root.rotation.y = player.facing;
  player.actionT = Math.max(0, player.actionT - dt);
  if (player.actionT <= 0) {
    if (!player.onGround) c.play('jump', { fade: 0.1 });
    else if (il > 0) c.play('run', { duration: sprinting ? 0.55 : 0.75 });
    else c.play('idle', { fade: 0.2 });
  }
  c.update(dt);
}
