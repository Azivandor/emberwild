import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { events } from '../core/events';
import { angleLerp, lerp, rint, rnd } from '../core/math';
import { ENEMIES, PLACES, SPAWNS } from '../data';
import type { EnemyDef } from '../data/types';
import { scene } from '../engine/renderer';
import { buildModel, animateBiped, type CharModel } from '../models/characters';
import { createHealthBar } from '../ui/labels';
import { floatText, toast } from '../ui/dom';
import { resolveCollisions } from '../world/collision';
import { heightAt, WATER } from '../world/terrain';
import { spawnBurst } from './effects';
import { spawnPickup } from './items';
import { hurtPlayer, player } from './player';
import { gainXp } from './progression';
import { writeSave } from './save';
import { state } from './state';

/** Enemies further than this from the player and not busy are frozen to save work. */
const ACTIVE_RANGE = 160;
const SLAM_R = 7;
const SLAM_WINDUP = 1.1;

export const enemies: Enemy[] = [];

const slamRing = new THREE.Mesh(
  new THREE.RingGeometry(SLAM_R - 0.6, SLAM_R, 40),
  new THREE.MeshBasicMaterial({ color: 0xff3a1a, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }),
);
slamRing.rotation.x = -Math.PI / 2;
slamRing.visible = false;
scene.add(slamRing);

const tmp = new THREE.Vector3();

export class Enemy {
  readonly def: EnemyDef;
  readonly home: THREE.Vector3;
  readonly pos: THREE.Vector3;
  readonly model: CharModel;
  readonly bar: HTMLDivElement;
  hp = 0;
  dead = false;
  deadT = 0;
  state: 'idle' | 'chase' | 'return' = 'idle';
  facing = 0;
  phase = 0;
  wanderT = 0;
  wander: { x: number; z: number } | null = null;
  atkT = -1;
  atkHit = false;
  cd = 0;
  pop = 0;
  slamCd = 5;
  slamT = -1;
  slamHit = false;

  constructor(readonly type: string, x: number, z: number, readonly unique?: string) {
    const def = ENEMIES[type];
    if (!def) throw new Error(`Unknown enemy "${type}"`);
    this.def = def;
    this.home = new THREE.Vector3(x, heightAt(x, z), z);
    this.pos = this.home.clone();
    this.model = buildModel(def.model);
    scene.add(this.model.group);
    this.bar = createHealthBar();
    this.reset();
    enemies.push(this);
  }

  reset(): void {
    this.hp = this.def.hp; this.dead = false; this.deadT = 0; this.state = 'idle';
    this.pos.copy(this.home); this.facing = rnd(0, 6.28); this.phase = rnd(0, 6);
    this.wanderT = rnd(0, 4); this.wander = null; this.atkT = -1; this.cd = 0; this.pop = 0;
    this.slamCd = 5; this.slamT = -1; this.slamHit = false;
    const m = this.model;
    m.group.visible = true; m.body.rotation.set(0, 0, 0); m.body.position.set(0, 0, 0);
    m.group.position.copy(this.pos);
  }

  /** Remove from the world for good (used for bosses already killed in a save). */
  despawn(): void { this.dead = true; this.deadT = Infinity; this.hp = 0; this.model.group.visible = false; }

  chest(out = tmp): THREE.Vector3 { return out.set(this.pos.x, this.pos.y + this.def.height * 0.6, this.pos.z); }

  aggro(): void { if (!this.dead && this.state !== 'return') this.state = 'chase'; }

  takeDamage(n: number, crit: boolean): void {
    if (this.dead) return;
    this.hp -= n; this.pop = 0.15;
    floatText(this.chest(new THREE.Vector3()).add(new THREE.Vector3(0, this.def.height * 0.5, 0)), crit ? n + '!' : String(n), crit ? 'crit' : '');
    if (this.state !== 'return') this.state = 'chase';
    if (this.def.callRadius > 0)
      for (const e of enemies) if (e !== this && e.type === this.type && !e.dead && e.pos.distanceTo(this.pos) < this.def.callRadius) e.aggro();
    if (this.hp <= 0) this.die();
  }

  private die(): void {
    const d = this.def;
    this.dead = true; this.deadT = 0; this.hp = 0; this.atkT = -1;
    if (this.slamT >= 0) { this.slamT = -1; slamRing.visible = false; }
    const top = this.chest(new THREE.Vector3()); top.y += 1;
    gainXp(d.xp, top);
    const g = rint(d.gold[0], d.gold[1]);
    if (g > 0) { state.gold += g; setTimeout(() => floatText(top, '+' + g + ' gold', 'gold'), 250); }
    if (d.drop && Math.random() < d.drop.chance) spawnPickup(d.drop.item, this.pos.x + rnd(-0.6, 0.6), this.pos.z + rnd(-0.6, 0.6));
    if (this.unique) state.killedUniques.push(this.unique);
    events.emit('enemyKilled', { enemy: this.type, unique: this.unique });
    writeSave();
  }

  update(dt: number): void {
    const d = this.def, m = this.model;
    if (this.dead) {
      if (this.deadT === Infinity) return;
      this.deadT += dt;
      const k = Math.min(1, this.deadT / 0.5);
      if (m.kind === 'biped') m.body.rotation.x = (-k * Math.PI) / 2;
      else { m.body.rotation.z = (k * Math.PI) / 2; m.body.position.y = -0.45 * k; }
      if (this.deadT > 3) m.group.position.y -= dt * 0.8;
      if (this.deadT > 5) m.group.visible = false;
      if (d.respawn && !this.unique && this.deadT > d.respawn && player.pos.distanceTo(this.home) > 35) this.reset();
      return;
    }
    const dx = player.pos.x - this.pos.x, dz = player.pos.z - this.pos.z, dist = Math.hypot(dx, dz);
    if (this.state === 'idle' && dist > ACTIVE_RANGE) return;
    const pHome = Math.hypot(player.pos.x - this.home.x, player.pos.z - this.home.z);
    if (this.state === 'idle' && !player.dead && dist < d.aggro && pHome < d.leash) this.state = 'chase';
    if (this.state === 'chase' && (player.dead || pHome > d.leash + 8)) {
      this.state = 'return'; this.atkT = -1;
      if (this.slamT >= 0) { this.slamT = -1; slamRing.visible = false; }
    }

    let mx = 0, mz = 0, speed = 0;
    this.cd -= dt;
    if (this.state === 'chase') {
      this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 8));
      if (d.abilities?.includes('slam')) this.updateSlam(dt, dist);
      if (this.atkT < 0 && this.slamT < 0) {
        if (dist > d.range) { mx = dx / dist; mz = dz / dist; speed = d.speed; }
        else if (this.cd <= 0) { this.atkT = 0; this.atkHit = false; }
      }
    } else if (this.state === 'return') {
      const hx = this.home.x - this.pos.x, hz = this.home.z - this.pos.z, hd = Math.hypot(hx, hz);
      this.hp = Math.min(d.hp, this.hp + d.hp * 0.25 * dt);
      if (hd < 1.5) { this.state = 'idle'; this.hp = d.hp; }
      else { mx = hx / hd; mz = hz / hd; speed = d.speed * 1.2; this.facing = angleLerp(this.facing, Math.atan2(hx, hz), Math.min(1, dt * 6)); }
    } else {
      this.wanderT -= dt;
      if (this.wanderT <= 0) {
        this.wanderT = rnd(3, 7);
        const a = rnd(0, 6.28), r = rnd(0, 9);
        this.wander = { x: this.home.x + Math.cos(a) * r, z: this.home.z + Math.sin(a) * r };
      }
      if (this.wander) {
        const wx = this.wander.x - this.pos.x, wz = this.wander.z - this.pos.z, wd = Math.hypot(wx, wz);
        if (wd > 0.6) { mx = wx / wd; mz = wz / wd; speed = d.speed * 0.3; this.facing = angleLerp(this.facing, Math.atan2(wx, wz), Math.min(1, dt * 4)); }
        else this.wander = null;
      }
    }

    // melee attack
    if (this.atkT >= 0) {
      this.atkT += dt;
      if (!this.atkHit && this.atkT >= d.windup) {
        this.atkHit = true;
        if (dist < d.range + 0.9 && !player.dead) hurtPlayer(rint(d.damage[0], d.damage[1]));
      }
      if (this.atkT >= d.windup + 0.35) { this.atkT = -1; this.cd = d.cooldown * rnd(0.8, 1.2); }
    }

    // movement and collisions
    if (speed > 0) {
      const nx = this.pos.x + mx * speed * dt, nz = this.pos.z + mz * speed * dt;
      if (heightAt(nx, nz) > WATER - 0.4) { this.pos.x = nx; this.pos.z = nz; }
      this.phase += (dt * speed * (m.kind === 'quad' ? 2.2 : 1.8)) / (d.boss ? 2 : 1);
    }
    for (const e of enemies) {
      if (e === this || e.dead) continue;
      const ex = this.pos.x - e.pos.x, ez = this.pos.z - e.pos.z, ed = Math.hypot(ex, ez), min = d.radius + e.def.radius;
      if (ed < min && ed > 0.001) { this.pos.x += (ex / ed) * (min - ed) * 0.5; this.pos.z += (ez / ed) * (min - ed) * 0.5; }
    }
    const pr = d.radius + 0.5;
    if (!player.dead && dist < pr && dist > 0.001) { this.pos.x -= (dx / dist) * (pr - dist); this.pos.z -= (dz / dist) * (pr - dist); }
    resolveCollisions(this.pos, d.radius);
    this.pos.y = heightAt(this.pos.x, this.pos.z);

    this.animate(dt, speed > 0 ? 1 : 0);
  }

  private animate(dt: number, moving: number): void {
    const d = this.def, m = this.model;
    m.group.position.copy(this.pos);
    m.group.rotation.y = this.facing;
    if (m.kind === 'biped') {
      animateBiped(m, this.phase, moving, false);
      if (this.atkT >= 0) {
        const t = this.atkT / d.windup;
        m.armR.rotation.x = t < 1 ? lerp(0, -2.6, t) : lerp(-2.6, 0.3, Math.min(1, (this.atkT - d.windup) / 0.15));
      }
      if (this.slamT >= 0) {
        const raised = this.slamT <= SLAM_WINDUP ? -3 * Math.min(1, this.slamT / SLAM_WINDUP) : 0.2;
        m.armR.rotation.x = m.armL.rotation.x = raised;
      }
    } else {
      const s = Math.sin(this.phase) * 0.7 * moving;
      m.legs[0].rotation.x = s; m.legs[3].rotation.x = s; m.legs[1].rotation.x = -s; m.legs[2].rotation.x = -s;
      m.tail.rotation.y = Math.sin(state.time * 8) * 0.4;
      m.body.rotation.x = this.atkT >= 0 ? (this.atkT < d.windup ? 0.15 : -0.25) : 0;
      m.body.position.z = this.atkT >= d.windup ? 0.4 : 0;
    }
    this.pop = Math.max(0, this.pop - dt);
    const sc = 1 + this.pop * 1.2;
    m.body.scale.set(sc, 1 / sc, sc);
  }

  /** Boss ability: telegraphed ground slam. Jumping avoids it. */
  private updateSlam(dt: number, dist: number): void {
    this.slamCd -= dt;
    if (this.slamT < 0 && this.atkT < 0 && this.slamCd <= 0 && dist < 9) {
      this.slamT = 0; this.slamHit = false; slamRing.visible = true;
      toast('', `${this.def.name.split(',')[0]} raises his club! Jump!`, 1.2);
    }
    if (this.slamT < 0) return;
    this.slamT += dt;
    slamRing.position.set(this.pos.x, heightAt(this.pos.x, this.pos.z) + 0.15, this.pos.z);
    slamRing.material.opacity = 0.25 + 0.35 * Math.abs(Math.sin(this.slamT * 12));
    slamRing.scale.setScalar(0.2 + Math.min(1, this.slamT / SLAM_WINDUP) * 0.8);
    if (this.slamT >= SLAM_WINDUP && !this.slamHit) {
      this.slamHit = true;
      SFX.slam(); state.shake = 0.6;
      spawnBurst(this.pos.clone().setY(this.pos.y + 0.3), 0xc9b48a, SLAM_R, 0.5);
      const pd = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
      if (pd < SLAM_R && player.pos.y - heightAt(player.pos.x, player.pos.z) < 0.6) hurtPlayer(rint(26, 34));
    }
    if (this.slamT >= 1.6) { this.slamT = -1; this.slamCd = rnd(6, 8); slamRing.visible = false; }
  }
}

export function spawnEnemies(): void {
  for (const s of SPAWNS) {
    const base = s.place ? PLACES[s.place] : { x: 0, z: 0 };
    const cx = (s.x ?? base.x) + (s.dx ?? 0), cz = (s.z ?? base.z) + (s.dz ?? 0);
    const n = s.count ?? 1, r = s.radius ?? 0;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.3;
      new Enemy(s.enemy, n > 1 ? cx + Math.cos(a) * r : cx, n > 1 ? cz + Math.sin(a) * r : cz, s.unique);
    }
  }
}

/** Nearest living enemy within maxDist, optionally only those in front (dot of direction >= minDot). */
export function nearestEnemy(maxDist: number, dir?: { x: number; z: number }, minDot = -1): Enemy | null {
  let best: Enemy | null = null, bd = maxDist;
  for (const e of enemies) {
    if (e.dead) continue;
    const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z, d = Math.hypot(dx, dz);
    if (d > bd) continue;
    if (dir && (dx * dir.x + dz * dir.z) / (d || 1) < minDot) continue;
    best = e; bd = d;
  }
  return best;
}

export const activeBoss = () => enemies.find(e => e.def.boss && !e.dead && e.state === 'chase') ?? null;
