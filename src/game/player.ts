import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { angleLerp, clamp, lerp } from '../core/math';
import { scene } from '../engine/renderer';
import { animateBiped, buildModel, type BipedModel } from '../models/characters';
import { $, flashHit, floatText, toast } from '../ui/dom';
import { resolveCollisions } from '../world/collision';
import { heightAt, WATER } from '../world/terrain';
import { cam, PITCH_MAX, PITCH_MIN } from './camera';
import { resolveAttack } from './combat';
import { keys } from './keys';
import { writeSave } from './save';
import { maxHp, maxMp, state } from './state';

export const SPAWN_POINT = { x: 2, z: 9 };
export const ATTACK_TIME = 0.45;
const ATTACK_HIT_AT = 0.2;

export const player = {
  pos: new THREE.Vector3(SPAWN_POINT.x, 0, SPAWN_POINT.z),
  vy: 0,
  onGround: true,
  facing: Math.PI,
  phase: 0,
  attackT: -1,
  attackHit: false,
  castT: -1,
  fireCd: 0,
  lastHurt: -99,
  dead: false,
  deadT: 0,
  model: null as unknown as BipedModel,
};

export function initPlayer(): void {
  player.model = buildModel('knight') as BipedModel;
  player.pos.y = heightAt(player.pos.x, player.pos.z);
  scene.add(player.model.group);
}

export function hurtPlayer(n: number): void {
  if (player.dead) return;
  state.hp -= n;
  player.lastHurt = state.time;
  SFX.hurt(); flashHit();
  state.shake = Math.max(state.shake, 0.2);
  floatText(player.pos.clone().setY(player.pos.y + 2.4), '-' + n, 'hurt');
  if (state.hp <= 0) killPlayer();
}

function killPlayer(): void {
  state.hp = 0; player.dead = true; player.deadT = 0;
  SFX.die();
  $('death').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}

function respawn(): void {
  player.dead = false;
  $('death').classList.add('hidden');
  const lost = Math.floor(state.gold * 0.1);
  state.gold -= lost;
  state.hp = maxHp(); state.mp = maxMp();
  player.pos.set(SPAWN_POINT.x, heightAt(SPAWN_POINT.x, SPAWN_POINT.z), SPAWN_POINT.z);
  player.vy = 0;
  player.model.body.rotation.set(0, 0, 0);
  if (lost) toast('', 'You lost ' + lost + ' gold.', 2);
  writeSave();
}

const fwd = new THREE.Vector3(), right = new THREE.Vector3();

export function updatePlayer(dt: number): void {
  const m = player.model;
  if (player.dead) {
    player.deadT += dt;
    m.body.rotation.x = -Math.min(1, player.deadT / 0.6) * Math.PI / 2;
    if (player.deadT > 3.5) respawn();
    return;
  }
  fwd.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  right.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
  let ix = 0, iz = 0;
  if (!state.dialog) {
    const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    ix = fwd.x * f + right.x * s; iz = fwd.z * f + right.z * s;
    if (keys.ArrowLeft) cam.yaw += dt * 2;
    if (keys.ArrowRight) cam.yaw -= dt * 2;
    if (keys.ArrowUp) cam.pitch = clamp(cam.pitch - dt, PITCH_MIN, PITCH_MAX);
    if (keys.ArrowDown) cam.pitch = clamp(cam.pitch + dt, PITCH_MIN, PITCH_MAX);
  }
  const il = Math.hypot(ix, iz);
  let speed = keys.ShiftLeft || keys.ShiftRight ? 10 : 6.2;
  if (player.attackT >= 0 || player.castT >= 0) speed *= 0.35;
  if (il > 0) {
    ix /= il; iz /= il;
    if (player.attackT < 0) player.facing = angleLerp(player.facing, Math.atan2(ix, iz), Math.min(1, dt * 12));
    const p = player.pos, nx = p.x + ix * speed * dt, nz = p.z + iz * speed * dt, deep = WATER - 1.0;
    // slide along deep water instead of stopping dead
    if (heightAt(nx, nz) > deep) { p.x = nx; p.z = nz; }
    else if (heightAt(nx, p.z) > deep) p.x = nx;
    else if (heightAt(p.x, nz) > deep) p.z = nz;
    player.phase += dt * speed * 1.6;
  }
  resolveCollisions(player.pos, 0.45);

  // jump and gravity
  const ground = heightAt(player.pos.x, player.pos.z);
  if (keys.Space && player.onGround && !state.dialog) { player.vy = 9; player.onGround = false; }
  player.vy -= 26 * dt;
  player.pos.y += player.vy * dt;
  if (player.pos.y <= ground) { player.pos.y = ground; player.vy = 0; player.onGround = true; }
  else if (player.pos.y - ground > 0.3) player.onGround = false;

  // attack timing
  if (player.attackT >= 0) {
    player.attackT += dt;
    if (!player.attackHit && player.attackT >= ATTACK_HIT_AT) { player.attackHit = true; resolveAttack(); }
    if (player.attackT >= ATTACK_TIME) player.attackT = -1;
  }
  if (player.castT >= 0) { player.castT += dt; if (player.castT > 0.35) player.castT = -1; }
  player.fireCd = Math.max(0, player.fireCd - dt);

  // regeneration: mana always, health after a few seconds out of combat
  state.mp = Math.min(maxMp(), state.mp + dt * (3 + state.level * 0.4));
  if (state.time - player.lastHurt > 6) state.hp = Math.min(maxHp(), state.hp + dt * maxHp() * 0.02);

  // animation
  m.group.position.copy(player.pos);
  m.group.rotation.y = player.facing;
  animateBiped(m, player.phase, il > 0 ? 1 : 0, !player.onGround);
  if (player.attackT >= 0) {
    const t = player.attackT;
    m.armR.rotation.x = t < 0.15 ? lerp(0, -2.8, t / 0.15) : t < 0.28 ? lerp(-2.8, 0.5, (t - 0.15) / 0.13) : lerp(0.5, 0, (t - 0.28) / 0.17);
    m.body.rotation.y = t < 0.15 ? (-0.3 * t) / 0.15 : lerp(-0.3, 0.25, Math.min(1, (t - 0.15) / 0.13));
  } else m.body.rotation.y = 0;
  if (player.castT >= 0) { m.armL.rotation.x = -1.5; m.armR.rotation.x = -1.4; }
}
