import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { events } from '../core/events';
import { angleLerp, rint, rnd } from '../core/math';
import { ENEMIES, PLACES, SPAWNS } from '../data';
import type { EnemyDef } from '../data/types';
import { scene } from '../engine/renderer';
import { Character } from '../models/characters';
import { createHealthBar } from '../ui/labels';
import { floatText, toast } from '../ui/dom';
import { resolveCollisions } from '../world/collision';
import { WATER } from '../world/terrain';
import { clampInRoom, groundUnder, roomAt, roomPos, type Room } from '../world/interiors';
import { spawnBurst } from './effects';
import { rollLoot, spawnPickup } from './items';
import { hurtPlayer, player } from './player';
import { gainXp } from './progression';
import { writeSave } from './save';
import { state } from './state';
import { cold } from './cold';
import { poisonPlayer } from './poison';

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

/** Bolts thrown by casters and archers (the `bolt` ability): they fly straight. Frost bolts also chill; water is just wet. */
interface Bolt { m: THREE.Object3D; vel: THREE.Vector3; t: number; dmg: number; room: Room | null; look: BoltLook; venom?: [number, number] }
type BoltLook = 'frost' | 'arrow' | 'fire' | 'water' | 'venom';
const bolts: Bolt[] = [];
const frostGeo = new THREE.IcosahedronGeometry(0.32, 0), frostMat = new THREE.MeshBasicMaterial({ color: 0xc8f2ff });
const fireGeo = new THREE.IcosahedronGeometry(0.28, 0), fireMat = new THREE.MeshBasicMaterial({ color: 0xffa040 });
const waterMat = new THREE.MeshBasicMaterial({ color: 0x5fe0c4, transparent: true, opacity: 0.85 });
const venomMat = new THREE.MeshBasicMaterial({ color: 0x9aff4a, transparent: true, opacity: 0.9 });
const shaftGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.9, 5).rotateX(Math.PI / 2), shaftMat = new THREE.MeshBasicMaterial({ color: 0x6a4a2a });
const headGeo = new THREE.ConeGeometry(0.06, 0.18, 4).rotateX(Math.PI / 2).translate(0, 0, 0.5), headMat = new THREE.MeshBasicMaterial({ color: 0xcfd4d8 });
const BOLT_SPEED: Record<BoltLook, number> = { frost: 13, fire: 14, arrow: 22, water: 12, venom: 13 };
const BURST: Record<BoltLook, number> = { frost: 0xbfefff, fire: 0xffa040, arrow: 0x9a7a5a, water: 0x6fe8d0, venom: 0x9aff4a };

function boltMesh(look: BoltLook): THREE.Object3D {
  if (look === 'water') return new THREE.Mesh(frostGeo, waterMat);
  if (look === 'venom') return new THREE.Mesh(fireGeo, venomMat);
  if (look !== 'arrow') return new THREE.Mesh(look === 'fire' ? fireGeo : frostGeo, look === 'fire' ? fireMat : frostMat);
  const g = new THREE.Group(); g.add(new THREE.Mesh(shaftGeo, shaftMat), new THREE.Mesh(headGeo, headMat)); return g;
}

function throwBolt(from: Enemy): void {
  const look = from.def.boltLook ?? 'frost';
  const start = from.chest(new THREE.Vector3()), aim = new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
  const m = boltMesh(look); m.position.copy(start); scene.add(m);
  const vel = aim.clone().sub(start).normalize().multiplyScalar(BOLT_SPEED[look]);
  if (look === 'arrow') m.lookAt(aim);
  const d = from.def.bolt ?? [10, 14];
  bolts.push({ m, vel, t: 0, dmg: rint(d[0], d[1]), room: from.room, look, venom: from.def.venom });
  if (look === 'arrow') SFX.swing(); else SFX.cast();
}

/** How many frost bolts are in the air (for tests). */
export const boltsInAir = () => bolts.length;

/** Move frost bolts; called once a frame. */
export function updateBolts(dt: number): void {
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i], p = b.m.position;
    p.addScaledVector(b.vel, dt); b.t += dt;
    if (b.look !== 'arrow') { b.m.rotation.x += dt * 9; b.m.rotation.y += dt * 7; }
    const hit = !player.dead && Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < 0.8 && Math.abs(p.y - (player.pos.y + 1)) < 1.3;
    const gone = b.t > 2.6 || p.y < groundUnder(p.x, p.z) || (b.room && (Math.abs(p.x - b.room.ox) > b.room.w / 2 || Math.abs(p.z - b.room.oz) > b.room.d / 2));
    if (hit) { hurtPlayer(b.dmg); if (b.look === 'frost') cold.level = Math.min(100, cold.level + 10); if (b.venom) poisonPlayer(b.venom[0], b.venom[1]); }
    if (hit || gone) { spawnBurst(p.clone(), BURST[b.look], 1.2, 0.3); scene.remove(b.m); bolts.splice(i, 1); }
  }
}

const iceGeo = new THREE.IcosahedronGeometry(0.5, 0).translate(0, 0.5, 0);
const iceMat = new THREE.MeshStandardMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.5, roughness: 0.1, metalness: 0.1, flatShading: true, depthWrite: false });

export class Enemy {
  readonly def: EnemyDef;
  readonly home: THREE.Vector3;
  readonly pos: THREE.Vector3;
  readonly char: Character;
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
  hitT = 0;
  slamCd = 5;
  slamT = -1;
  slamHit = false;
  /** Status effects, seconds left. */
  slowT = 0;
  freezeT = 0;
  stunT = 0;
  /** Seconds left running away (wild game only). */
  scaredT = 0;
  boltCd = 2;
  blinkCd = 4;
  /** How many of its two summons (at 2/3 and 1/3 health) it has made, and the helpers it called. */
  summoned = 0;
  helpers: Enemy[] = [];
  private ice: THREE.Mesh | null = null;
  /** The dungeon room this enemy lives in, if any: it never leaves it. */
  readonly room: Room | null;

  constructor(readonly type: string, x: number, z: number, readonly unique?: string) {
    const def = ENEMIES[type];
    if (!def) throw new Error(`Unknown enemy "${type}"`);
    this.def = def;
    this.home = new THREE.Vector3(x, groundUnder(x, z), z);
    this.room = roomAt(x, z);
    this.pos = this.home.clone();
    this.char = new Character(def.model);
    scene.add(this.char.root);
    this.bar = createHealthBar();
    this.reset();
    enemies.push(this);
  }

  reset(): void {
    this.hp = this.def.hp; this.dead = false; this.deadT = 0; this.state = 'idle';
    this.pos.copy(this.home); this.facing = rnd(0, 6.28); this.phase = rnd(0, 6);
    this.wanderT = rnd(0, 4); this.wander = null; this.atkT = -1; this.cd = 0; this.pop = 0;
    this.slamCd = 5; this.slamT = -1; this.slamHit = false; this.boltCd = 2; this.blinkCd = 4; this.summoned = 0;
    this.hitT = 0; this.slowT = 0; this.freezeT = 0; this.stunT = 0; this.scaredT = 0;
    if (this.ice) this.ice.visible = false;
    const c = this.char;
    c.root.visible = true;
    c.root.position.copy(this.pos);
    c.root.rotation.y = this.facing;
    c.play('idle', { restart: true });
  }

  /** Remove from the world for good (used for bosses already killed in a save). */
  despawn(): void { this.dead = true; this.deadT = Infinity; this.hp = 0; this.char.root.visible = false; this.showIce(false); }

  chest(out = tmp): THREE.Vector3 { return out.set(this.pos.x, this.pos.y + this.def.height * 0.6, this.pos.z); }

  /** Apply a spell's status effect. Bosses shrug most of it off. */
  applyStatus(kind: 'slow' | 'freeze' | 'stun', t: number): void {
    if (this.dead) return;
    const k = this.def.boss ? 0.35 : 1;
    if (kind === 'slow') this.slowT = Math.max(this.slowT, t);
    else if (kind === 'freeze') { this.freezeT = Math.max(this.freezeT, t * k); this.slowT = Math.max(this.slowT, this.freezeT + 2); }
    else this.stunT = Math.max(this.stunT, t * k);
    if (kind !== 'slow') { this.atkT = -1; if (this.slamT >= 0) { this.slamT = -1; slamRing.visible = false; } }
    this.aggro();
  }

  /** Shove away from a point (thunderclap). */
  push(from: THREE.Vector3, dist: number): void {
    const dx = this.pos.x - from.x, dz = this.pos.z - from.z, d = Math.hypot(dx, dz) || 1;
    const k = this.def.boss ? 0.2 : 1;
    const nx = this.pos.x + (dx / d) * dist * k, nz = this.pos.z + (dz / d) * dist * k;
    if (groundUnder(nx, nz) > WATER - 0.4) { this.pos.x = nx; this.pos.z = nz; }
  }

  private showIce(on: boolean): void {
    if (on && !this.ice) {
      this.ice = new THREE.Mesh(iceGeo, iceMat);
      scene.add(this.ice);
    }
    if (!this.ice) return;
    this.ice.visible = on;
    if (on) {
      this.ice.position.copy(this.pos);
      this.ice.scale.set(this.def.radius * 2.4, this.def.height * 1.05, this.def.radius * 2.4);
    }
  }

  aggro(): void {
    if (this.dead) return;
    if (this.def.passive === 'flee') { this.scare(); return; }
    if (this.state !== 'return') this.state = 'chase';
  }

  /** Wild game: bolt away from the player, and the rest of the group bolts too. */
  scare(): void {
    const first = this.scaredT <= 0;
    this.scaredT = rnd(4, 6); this.state = 'idle'; this.atkT = -1;
    if (first) for (const e of enemies) if (e !== this && e.def.passive && !e.dead && e.scaredT <= 0 && e.pos.distanceTo(this.pos) < 18) e.scare();
  }

  takeDamage(n: number, crit: boolean): void {
    if (this.dead) return;
    this.hp -= n; this.pop = 0.15;
    if (this.atkT < 0 && this.slamT < 0 && this.hp > 0 && !this.def.boss) { this.hitT = this.char.play('hit', { restart: true, fade: 0.05 }) * 0.6; }
    floatText(this.chest(new THREE.Vector3()).add(new THREE.Vector3(0, this.def.height * 0.5, 0)), crit ? n + '!' : String(n), crit ? 'crit' : '');
    if (this.def.passive === 'flee') this.scare();
    else if (this.state !== 'return') this.state = 'chase';
    if (this.def.callRadius > 0)
      for (const e of enemies) if (e !== this && e.type === this.type && !e.dead && e.pos.distanceTo(this.pos) < this.def.callRadius) e.aggro();
    if (this.hp <= 0) this.die();
  }

  private die(): void {
    const d = this.def;
    this.dead = true; this.deadT = 0; this.hp = 0; this.atkT = -1;
    this.char.play('death', { fade: 0.1 }); this.char.squash(0);
    if (this.slamT >= 0) { this.slamT = -1; slamRing.visible = false; }
    const top = this.chest(new THREE.Vector3()); top.y += 1;
    gainXp(d.xp, top);
    const g = rint(d.gold[0], d.gold[1]);
    if (g > 0) { state.gold += g; setTimeout(() => floatText(top, '+' + g + ' gold', 'gold'), 250); }
    if (d.loot) rollLoot(d.loot).forEach((it, i) => spawnPickup(it, this.pos.x + rnd(-0.8, 0.8) + i * 0.6, this.pos.z + rnd(-0.8, 0.8)));
    if (this.unique) state.killedUniques.push(this.unique);
    for (const h of this.helpers) if (!h.dead) h.takeDamage(h.hp, false); // the spell holding its helpers breaks
    events.emit('enemyKilled', { enemy: this.type, unique: this.unique });
    writeSave();
  }

  update(dt: number): void {
    const d = this.def, c = this.char;
    if (this.dead) {
      if (this.deadT === Infinity) return;
      if (this.deadT === 0) this.showIce(false);
      this.deadT += dt;
      if (this.deadT < 3.5) c.update(dt);
      if (this.deadT > 3) c.root.position.y -= dt * 0.8;
      if (this.deadT > 5) c.root.visible = false;
      if (d.respawn && !this.unique && this.deadT > d.respawn && player.pos.distanceTo(this.home) > 35 && state.indoors !== this.room?.id) this.reset();
      return;
    }
    const dx = player.pos.x - this.pos.x, dz = player.pos.z - this.pos.z, dist = Math.hypot(dx, dz);
    if (this.state === 'idle' && dist > ACTIVE_RANGE) return;

    // frozen or stunned: stand still; the animation stops while frozen
    this.slowT = Math.max(0, this.slowT - dt);
    this.showIce(this.freezeT > 0);
    if (this.freezeT > 0 || this.stunT > 0) {
      this.freezeT = Math.max(0, this.freezeT - dt); this.stunT = Math.max(0, this.stunT - dt);
      resolveCollisions(this.pos, d.radius, !this.room);
      this.pos.y = groundUnder(this.pos.x, this.pos.z);
      c.root.position.copy(this.pos);
      if (this.freezeT <= 0) { c.play('hit'); c.update(dt * 0.5); }
      this.pop = Math.max(0, this.pop - dt); c.squash(this.pop * 1.2);
      return;
    }
    const slow = this.slowT > 0 ? 0.5 : 1;
    const pHome = Math.hypot(player.pos.x - this.home.x, player.pos.z - this.home.z);
    if (d.passive) {
      // wild game never starts a fight; deer bolt when you get close
      if (d.passive === 'flee' && this.state === 'idle' && this.scaredT <= 0 && !player.dead && dist < d.aggro) this.scare();
    } else if (this.state === 'idle' && !player.dead && dist < d.aggro && pHome < d.leash) this.state = 'chase';
    if (this.state === 'chase' && (player.dead || pHome > d.leash + 8)) {
      this.state = 'return'; this.atkT = -1;
      if (this.slamT >= 0) { this.slamT = -1; slamRing.visible = false; }
    }

    let mx = 0, mz = 0, speed = 0;
    this.cd -= dt;
    if (this.state === 'chase') {
      this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 8));
      if (d.abilities?.includes('slam')) this.updateSlam(dt, dist);
      if (d.abilities) this.updateSpells(dt, dist);
      if (this.atkT < 0 && this.slamT < 0) {
        if (d.kite && dist > d.range + 1 && dist < d.kite + 2) { /* in casting range: hold ground */ }
        else if (d.kite && dist < d.kite - 3 && dist > d.range + 1) { mx = -dx / dist; mz = -dz / dist; speed = d.speed * 0.6; }
        else if (dist > d.range) { mx = dx / dist; mz = dz / dist; speed = d.speed; }
        else if (this.cd <= 0) {
          this.atkT = 0; this.atkHit = false;
          this.char.play(Math.random() < 0.5 ? 'attack' : 'attack2', { duration: d.windup + 0.45, restart: true, fade: 0.08 });
        }
      }
    } else if (this.state === 'return') {
      const hx = this.home.x - this.pos.x, hz = this.home.z - this.pos.z, hd = Math.hypot(hx, hz);
      this.hp = Math.min(d.hp, this.hp + d.hp * 0.25 * dt);
      if (hd < 1.5) { this.state = 'idle'; this.hp = d.hp; }
      else { mx = hx / hd; mz = hz / hd; speed = d.speed * 1.2; this.facing = angleLerp(this.facing, Math.atan2(hx, hz), Math.min(1, dt * 6)); }
    } else if (this.scaredT > 0) {
      // running away from the player, bending away from water and staying within reach of home
      this.scaredT -= dt;
      let ax = -dx / (dist || 1), az = -dz / (dist || 1);
      const hx = this.home.x - this.pos.x, hz = this.home.z - this.pos.z, hd = Math.hypot(hx, hz);
      if (hd > d.leash) { ax += (hx / hd) * 1.5; az += (hz / hd) * 1.5; }
      const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
      if (groundUnder(this.pos.x + ax * 3, this.pos.z + az * 3) < WATER + 0.2) { const t = ax; ax = -az; az = t; }
      mx = ax; mz = az; speed = d.speed;
      this.facing = angleLerp(this.facing, Math.atan2(ax, az), Math.min(1, dt * 6));
      if (this.scaredT <= 0) this.wanderT = 0;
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
      this.atkT += dt * slow;
      if (!this.atkHit && this.atkT >= d.windup) {
        this.atkHit = true;
        if (dist < d.range + 0.9 && !player.dead) { hurtPlayer(rint(d.damage[0], d.damage[1])); if (d.venom && !d.abilities?.includes('bolt')) poisonPlayer(d.venom[0], d.venom[1]); }
      }
      if (this.atkT >= d.windup + 0.35) { this.atkT = -1; this.cd = d.cooldown * rnd(0.8, 1.2); }
    }

    // movement and collisions
    speed *= slow;
    if (speed > 0) {
      const nx = this.pos.x + mx * speed * dt, nz = this.pos.z + mz * speed * dt;
      if (groundUnder(nx, nz) > WATER - 0.4) { this.pos.x = nx; this.pos.z = nz; }
    }
    for (const e of enemies) {
      if (e === this || e.dead) continue;
      const ex = this.pos.x - e.pos.x, ez = this.pos.z - e.pos.z, ed = Math.hypot(ex, ez), min = d.radius + e.def.radius;
      if (ed < min && ed > 0.001) { this.pos.x += (ex / ed) * (min - ed) * 0.5; this.pos.z += (ez / ed) * (min - ed) * 0.5; }
    }
    const pr = d.radius + 0.5;
    if (!player.dead && dist < pr && dist > 0.001) { this.pos.x -= (dx / dist) * (pr - dist); this.pos.z -= (dz / dist) * (pr - dist); }
    resolveCollisions(this.pos, d.radius, !this.room);
    if (this.room) clampInRoom(this.pos, this.room, d.radius + 0.4);
    this.pos.y = groundUnder(this.pos.x, this.pos.z);

    this.animate(dt * slow, speed);
  }

  private animate(dt: number, speed: number): void {
    const c = this.char;
    c.root.position.copy(this.pos);
    c.root.rotation.y = this.facing;
    this.hitT = Math.max(0, this.hitT - dt);
    const busy = this.atkT >= 0 || this.slamT >= 0 || this.hitT > 0;
    if (!busy) {
      if (speed > this.def.speed * 0.5) c.play('run', { duration: Math.max(0.35, 0.75 * (this.def.speed / speed) * (this.def.boss ? 1.6 : 1)) });
      else if (speed > 0) c.play('walk');
      else c.play('idle', { fade: 0.25 });
    }
    this.pop = Math.max(0, this.pop - dt);
    c.squash(this.pop * 1.2);
    c.update(dt);
  }

  /** Casters: frost bolts from range, a blink away when crowded, helpers called at 2/3 and 1/3 health. */
  private updateSpells(dt: number, dist: number): void {
    const d = this.def, ab = d.abilities!;
    const free = this.atkT < 0 && this.slamT < 0 && !player.dead;
    if (ab.includes('bolt')) {
      this.boltCd -= dt;
      if (free && this.boltCd <= 0 && dist > d.range + 0.5 && dist < 22) {
        const shoot = d.boltLook === 'arrow' && this.char.has('shoot1h') ? 'shoot1h' : 'attack';
        this.char.play(shoot, { duration: 0.6, restart: true, fade: 0.08 }); this.hitT = 0.5;
        throwBolt(this); this.boltCd = rnd(2.4, 3.6);
      }
    }
    if (ab.includes('blink')) {
      this.blinkCd -= dt;
      if (free && this.blinkCd <= 0 && dist < 3.2) {
        // a flash of frost, and she is ten metres away
        let a = Math.atan2(this.pos.x - player.pos.x, this.pos.z - player.pos.z) + rnd(-0.8, 0.8), nx = 0, nz = 0;
        for (let k = 0; k < 6; k++, a += 1.05) {
          nx = player.pos.x + Math.sin(a) * 10; nz = player.pos.z + Math.cos(a) * 10;
          const p = { x: nx, z: nz }; if (this.room) clampInRoom(p, this.room, d.radius + 1); nx = p.x; nz = p.z;
          if (Math.hypot(nx - player.pos.x, nz - player.pos.z) > 6) break;
        }
        spawnBurst(this.chest(new THREE.Vector3()), 0xbfefff, 2, 0.4);
        this.pos.x = nx; this.pos.z = nz; this.pos.y = groundUnder(nx, nz);
        spawnBurst(this.chest(new THREE.Vector3()), 0xbfefff, 2, 0.4);
        this.blinkCd = rnd(7, 10); this.boltCd = Math.min(this.boltCd, 0.6);
      }
    }
    if (ab.includes('summon') && d.summon && this.summoned < 2 && this.hp < d.hp * (this.summoned ? 1 / 3 : 2 / 3)) {
      this.summoned++;
      toast('', `${d.name.split(',')[0]} calls for help!`, 1.6);
      for (let k = 0; k < d.summon.count; k++) {
        const a = (k / d.summon.count) * Math.PI * 2 + rnd(0, 1), p = { x: this.pos.x + Math.cos(a) * 4, z: this.pos.z + Math.sin(a) * 4 };
        if (this.room) clampInRoom(p, this.room, 1.5);
        const h = new Enemy(d.summon.enemy, p.x, p.z);
        h.state = 'chase'; this.helpers.push(h);
        spawnBurst(h.chest(new THREE.Vector3()), 0xbfefff, 1.6, 0.4);
      }
    }
  }

  /** Boss ability: telegraphed ground slam. Jumping avoids it. */
  private updateSlam(dt: number, dist: number): void {
    this.slamCd -= dt;
    if (this.slamT < 0 && this.atkT < 0 && this.slamCd <= 0 && dist < 9) {
      this.slamT = 0; this.slamHit = false; slamRing.visible = true;
      this.char.play('slam', { duration: SLAM_WINDUP + 0.4, restart: true });
      toast('', this.def.slamText ?? `${this.def.name.split(',')[0]} is about to strike the ground! Jump!`, 1.2);
    }
    if (this.slamT < 0) return;
    this.slamT += dt;
    slamRing.position.set(this.pos.x, groundUnder(this.pos.x, this.pos.z) + 0.15, this.pos.z);
    slamRing.material.opacity = 0.25 + 0.35 * Math.abs(Math.sin(this.slamT * 12));
    slamRing.scale.setScalar(0.2 + Math.min(1, this.slamT / SLAM_WINDUP) * 0.8);
    if (this.slamT >= SLAM_WINDUP && !this.slamHit) {
      this.slamHit = true;
      SFX.slam(); state.shake = 0.6;
      spawnBurst(this.pos.clone().setY(this.pos.y + 0.3), 0xc9b48a, SLAM_R, 0.5);
      const pd = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
      if (pd < SLAM_R && player.pos.y - groundUnder(player.pos.x, player.pos.z) < 0.6) hurtPlayer(rint(26, 34));
    }
    if (this.slamT >= 1.6) { this.slamT = -1; this.slamCd = rnd(6, 8); slamRing.visible = false; }
  }
}

export function spawnEnemies(): void {
  for (const s of SPAWNS) {
    // in a room, x and z are relative to the room's centre
    const base = s.room ? roomPos(s.room, 0, 0) : s.place ? PLACES[s.place] : { x: 0, z: 0 };
    const cx = (s.room ? base.x + (s.x ?? 0) : s.x ?? base.x) + (s.dx ?? 0), cz = (s.room ? base.z + (s.z ?? 0) : s.z ?? base.z) + (s.dz ?? 0);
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
