import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { rnd } from '../core/math';
import { scene } from '../engine/renderer';
import { currentRoom, groundUnder } from '../world/interiors';
import { cam } from './camera';
import { spawnBurst } from './effects';
import { nearestEnemy, enemies, type Enemy } from './enemies';
import { player, playerAction } from './player';
import { critChance, state } from './state';
import { currentWeapon, weaponDamage } from './weapons';

export function rollHit(base: number, spread = 0.15): { dmg: number; crit: boolean } {
  const crit = Math.random() < critChance();
  let dmg = Math.max(1, Math.round(base * rnd(1 - spread, 1 + spread)));
  if (crit) dmg = Math.round(dmg * 1.8);
  return { dmg, crit };
}

/** Direction to shoot or cast in: where the camera looks, bent toward an enemy roughly ahead. */
export function aimFrom(start: THREE.Vector3, range: number): THREE.Vector3 {
  const dir = new THREE.Vector3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  const target = nearestEnemy(range, dir, 0.8);
  if (target) dir.copy(target.chest(new THREE.Vector3()).sub(start).normalize());
  player.facing = Math.atan2(dir.x, dir.z);
  return dir;
}

export function startAttack(): void {
  if (state.indoors && !currentRoom()?.combat) return; // no fighting in shops and inns
  if (player.dead || state.dialog || state.paused || player.attackT >= 0 || player.castT >= 0) return;
  const { kind } = currentWeapon();
  player.attackT = 0; player.attackHit = false;
  player.attackDur = kind.time; player.attackHitAt = kind.hitAt;
  player.combo = (player.combo + 1) % kind.anims.length;
  playerAction(kind.anims[player.combo], kind.time + 0.15);
  if (kind.ranged) {
    aimFrom(player.pos.clone().setY(player.pos.y + 1.5), 35);
  } else {
    SFX.swing();
    const t = nearestEnemy(kind.reach + 2);
    if (t) player.facing = Math.atan2(t.pos.x - player.pos.x, t.pos.z - player.pos.z);
  }
}

/** Called by the player at the moment the blow lands or the shot leaves. */
export function resolveAttack(): void {
  const { kind } = currentWeapon();
  if (kind.ranged) { shoot(kind.ranged); return; }
  const fx = Math.sin(player.facing), fz = Math.cos(player.facing);
  let hitAny = false;
  for (const e of enemies) {
    if (e.dead) continue;
    const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z, d = Math.hypot(dx, dz);
    if (d > kind.reach + e.def.radius) continue;
    if (d > 0.5 && (dx * fx + dz * fz) / d < kind.arc) continue; // must be in front
    const { dmg, crit } = rollHit(weaponDamage());
    e.takeDamage(dmg, crit);
    hitAny = true;
    if (crit) SFX.crit(); else SFX.hit();
  }
  if (hitAny) state.shake = Math.max(state.shake, 0.08);
}

type ShotKind = 'fireball' | 'frost' | 'bolt' | 'spark';
/** Extra effects a shot carries: area damage, slowing. */
export interface ShotFx { radius?: number; slow?: number }
interface Shot { kind: ShotKind; m: THREE.Object3D; vel: THREE.Vector3; life: number; dmg: number; fx: ShotFx }
const shots: Shot[] = [];
const fbGeo = new THREE.IcosahedronGeometry(0.3, 1);
const fbGlowGeo = new THREE.IcosahedronGeometry(0.55, 1);
const fbMat = new THREE.MeshBasicMaterial({ color: 0xfff0a0 });
const fbGlowMat = new THREE.MeshBasicMaterial({ color: 0xff7a20, transparent: true, opacity: 0.55, depthWrite: false });
const boltGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.9, 5).rotateX(Math.PI / 2);
const boltMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2e });
const tipGeo = new THREE.ConeGeometry(0.07, 0.2, 5).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const tipMat = new THREE.MeshStandardMaterial({ color: 0xc8d0d8, metalness: 0.6, roughness: 0.3 });
const sparkGeo = new THREE.OctahedronGeometry(0.2);
const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffb3ff });
const sparkGlowMat = new THREE.MeshBasicMaterial({ color: 0xd04dff, transparent: true, opacity: 0.5, depthWrite: false });
const frostMat = new THREE.MeshBasicMaterial({ color: 0xe6f8ff });
const frostGlowMat = new THREE.MeshBasicMaterial({ color: 0x55c8ff, transparent: true, opacity: 0.5, depthWrite: false });
const frostGeo = new THREE.OctahedronGeometry(0.28).scale(0.7, 0.7, 1.8);
const SHOT_SPEED: Record<ShotKind, number> = { fireball: 30, frost: 38, bolt: 48, spark: 34 };

export function launch(kind: ShotKind, range: number, dmg: number, fx: ShotFx = {}): void {
  const start = player.pos.clone().add(new THREE.Vector3(0, 1.5, 0));
  const dir = aimFrom(start, range);
  start.addScaledVector(dir, 0.9);
  let m: THREE.Object3D;
  if (kind === 'fireball') { m = new THREE.Mesh(fbGeo, fbMat); m.add(new THREE.Mesh(fbGlowGeo, fbGlowMat)); }
  else if (kind === 'bolt') { m = new THREE.Mesh(boltGeo, boltMat); m.add(new THREE.Mesh(tipGeo, tipMat)); }
  else if (kind === 'frost') { m = new THREE.Mesh(frostGeo, frostMat); m.add(new THREE.Mesh(fbGlowGeo, frostGlowMat)); }
  else { m = new THREE.Mesh(sparkGeo, sparkMat); m.add(new THREE.Mesh(fbGlowGeo, sparkGlowMat)); m.scale.setScalar(0.7); }
  m.position.copy(start);
  if (kind === 'bolt' || kind === 'frost') m.lookAt(start.clone().add(dir));
  scene.add(m);
  shots.push({ kind, m, vel: dir.multiplyScalar(SHOT_SPEED[kind]), life: kind === 'bolt' ? 1.2 : 1.6, dmg, fx });
}

function shoot(kind: 'bolt' | 'spark'): void {
  if (kind === 'bolt') SFX.swing(); else SFX.fire();
  launch(kind, 35, weaponDamage());
}

function impact(s: Shot, hit: Enemy | null): void {
  scene.remove(s.m);
  const p = s.m.position;
  if (s.fx.radius) {
    SFX.boom();
    spawnBurst(p, 0xff8a2a, s.fx.radius, 0.35);
    const c = new THREE.Vector3();
    for (const e of enemies) {
      if (e.dead) continue;
      if (e.chest(c).distanceTo(p) < s.fx.radius + e.def.radius) { const r = rollHit(s.dmg, 0.1); e.takeDamage(r.dmg, r.crit); }
    }
    return;
  }
  if (s.kind === 'spark') spawnBurst(p, 0xd04dff, 0.9, 0.2);
  if (s.kind === 'frost') { spawnBurst(p, 0x9fe0ff, 1.2, 0.25); SFX.hit(); }
  if (hit) {
    const r = rollHit(s.dmg);
    hit.takeDamage(r.dmg, r.crit);
    if (s.fx.slow) hit.applyStatus('slow', s.fx.slow);
    if (s.kind !== 'frost') { if (r.crit) SFX.crit(); else SFX.hit(); }
  }
}

export function updateProjectiles(dt: number): void {
  const c = new THREE.Vector3();
  for (let i = shots.length - 1; i >= 0; i--) {
    const s = shots[i], p = s.m.position;
    s.life -= dt;
    p.addScaledVector(s.vel, dt);
    if (s.kind !== 'bolt' && s.kind !== 'frost') { s.m.rotation.x += dt * 8; s.m.rotation.y += dt * 6; }
    let done = s.life <= 0 || p.y < groundUnder(p.x, p.z) + 0.1;
    let hit: Enemy | null = null;
    if (!done) for (const e of enemies) {
      if (!e.dead && e.chest(c).distanceTo(p) < e.def.radius + 0.6 + (e.def.boss ? 0.8 : 0)) { hit = e; done = true; break; }
    }
    if (done) { impact(s, hit); shots.splice(i, 1); }
  }
}
