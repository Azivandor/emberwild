import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { rnd } from '../core/math';
import { scene } from '../engine/renderer';
import { toast } from '../ui/dom';
import { heightAt } from '../world/terrain';
import { cam } from './camera';
import { spawnBurst } from './effects';
import { nearestEnemy, enemies } from './enemies';
import { ATTACK_TIME, player, playerAction } from './player';
import { state } from './state';

const FIREBALL_COST = 15;
export const FIREBALL_COOLDOWN = 0.8;
const FIREBALL_SPEED = 30;
const FIREBALL_RADIUS = 3.5;

export const meleeDamage = () => 11 + state.level * 3;
const fireDamage = () => 20 + state.level * 5;

export function startAttack(): void {
  if (player.dead || state.dialog || player.attackT >= 0 || player.castT >= 0) return;
  player.attackT = 0; player.attackHit = false;
  player.combo = (player.combo + 1) % 2;
  playerAction(player.combo ? 'attack' : 'attack2', ATTACK_TIME + 0.15);
  SFX.swing();
  const t = nearestEnemy(4.5);
  if (t) player.facing = Math.atan2(t.pos.x - player.pos.x, t.pos.z - player.pos.z);
}

/** Called by the player at the moment the swing connects. */
export function resolveAttack(): void {
  const fx = Math.sin(player.facing), fz = Math.cos(player.facing);
  let hitAny = false;
  for (const e of enemies) {
    if (e.dead) continue;
    const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z, d = Math.hypot(dx, dz);
    if (d > 2.4 + e.def.radius) continue;
    if (d > 0.5 && (dx * fx + dz * fz) / d < 0.2) continue; // must be in front
    const crit = Math.random() < 0.15;
    let dmg = Math.round(meleeDamage() * rnd(0.85, 1.15));
    if (crit) dmg *= 2;
    e.takeDamage(dmg, crit);
    hitAny = true;
    if (crit) SFX.crit(); else SFX.hit();
  }
  if (hitAny) state.shake = Math.max(state.shake, 0.08);
}

interface Fireball { m: THREE.Mesh; vel: THREE.Vector3; life: number }
const fireballs: Fireball[] = [];
const fbGeo = new THREE.IcosahedronGeometry(0.3, 1);
const fbGlowGeo = new THREE.IcosahedronGeometry(0.55, 1);
const fbMat = new THREE.MeshBasicMaterial({ color: 0xfff0a0 });
const fbGlowMat = new THREE.MeshBasicMaterial({ color: 0xff7a20, transparent: true, opacity: 0.55, depthWrite: false });

export function castFireball(): void {
  if (player.dead || state.dialog || player.attackT >= 0 || player.fireCd > 0) return;
  if (state.mp < FIREBALL_COST) { SFX.nope(); toast('', 'Not enough mana.', 1); return; }
  state.mp -= FIREBALL_COST;
  player.fireCd = FIREBALL_COOLDOWN; player.castT = 0;
  playerAction('cast', 0.55);
  SFX.fire();
  let dir = new THREE.Vector3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  const start = player.pos.clone().add(new THREE.Vector3(0, 1.6, 0));
  const target = nearestEnemy(30, dir, 0.8); // gentle auto-aim toward enemies roughly ahead
  if (target) dir = target.chest(new THREE.Vector3()).sub(start).normalize();
  player.facing = Math.atan2(dir.x, dir.z);
  start.addScaledVector(dir, 0.9);
  const m = new THREE.Mesh(fbGeo, fbMat);
  m.add(new THREE.Mesh(fbGlowGeo, fbGlowMat));
  m.position.copy(start);
  scene.add(m);
  fireballs.push({ m, vel: dir.multiplyScalar(FIREBALL_SPEED), life: 1.6 });
}

function explode(fb: Fireball): void {
  scene.remove(fb.m);
  SFX.boom();
  spawnBurst(fb.m.position, 0xff8a2a, FIREBALL_RADIUS, 0.35);
  const c = new THREE.Vector3();
  for (const e of enemies) {
    if (e.dead) continue;
    if (e.chest(c).distanceTo(fb.m.position) < FIREBALL_RADIUS + e.def.radius) {
      const crit = Math.random() < 0.1;
      let dmg = Math.round(fireDamage() * rnd(0.9, 1.1));
      if (crit) dmg *= 2;
      e.takeDamage(dmg, crit);
    }
  }
}

export function updateProjectiles(dt: number): void {
  const c = new THREE.Vector3();
  for (let i = fireballs.length - 1; i >= 0; i--) {
    const fb = fireballs[i], p = fb.m.position;
    fb.life -= dt;
    p.addScaledVector(fb.vel, dt);
    fb.m.rotation.x += dt * 8; fb.m.rotation.y += dt * 6;
    let hit = fb.life <= 0 || p.y < heightAt(p.x, p.z) + 0.1;
    if (!hit) for (const e of enemies) {
      if (!e.dead && e.chest(c).distanceTo(p) < e.def.radius + 0.6 + (e.def.boss ? 0.8 : 0)) { hit = true; break; }
    }
    if (hit) { explode(fb); fireballs.splice(i, 1); }
  }
}
