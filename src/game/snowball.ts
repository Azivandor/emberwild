import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { ITEMS, PLACES } from '../data';
import { scene } from '../engine/renderer';
import { $, toast } from '../ui/dom';
import { snowman } from '../world/festive';
import { heightAt } from '../world/terrain';
import { cam } from './camera';
import { keys } from './keys';
import { player, playerAction } from './player';
import { addItem, itemCount, state } from './state';
import { writeSave } from './save';
import { mounted } from './horses';

/**
 * Snowball Toss at the Frostfair (winter festival only). The player stands on the throwing mark; snowmen pop up
 * across the range and sink again. Turn with A/D (or the arrow keys), throw with E, Space, J or the left mouse
 * button; a golden snowman is worth 3. Forty seconds a round. Prizes: Frostfair tokens by score, a little gold,
 * and once, for 20 or more, the champion's ribbon (quest "snowball_champion"). Esc gives up (no prize).
 */
export const ROUND = 40;
const RELOAD = 0.4, SPEED = 21, LIFT = 3.0, G = 9.8, MAX_UP = 3, AIM_MAX = 0.85;
/** Prize tiers: [score needed, tokens]. */
export const PRIZES: [number, number][] = [[22, 3], [15, 2], [8, 1]];
export const RIBBON_SCORE = 20;

export const snowball = { on: false, t: 0, score: 0, best: 0, aim: 0, base: -Math.PI / 2, cool: 0, ready: 0, spawnT: 0, x: 0, z: 0, hits: 0, throws: 0 };

interface Target { g: THREE.Group; star: THREE.Object3D; x: number; z: number; k: number; life: number; up: boolean; gold: boolean }
const targets: Target[] = [];
const balls: { m: THREE.Mesh; v: THREE.Vector3; t: number; live: boolean }[] = [];
let aimLine: THREE.Mesh | null = null;

/** Build the range's targets and snowballs (hidden), if the Frostfair is there. */
export function initSnowball(): void {
  const p = PLACES.frostfair; if (!p) return;
  snowball.x = p.x + 6; snowball.z = p.z - 5;
  const slots: [number, number][] = [[8, -0.55], [8, 0.5], [10.5, 0], [11, -0.75], [11, 0.75], [13.5, -0.35], [13.5, 0.4], [15.5, 0]];
  const goldMat = new THREE.MeshBasicMaterial({ color: 0xffd04a });
  for (const [d, off] of slots) {
    const a = snowball.base + off, x = snowball.x + Math.sin(a) * d, z = snowball.z + Math.cos(a) * d;
    const g = snowman(0.9); g.rotation.y = Math.atan2(snowball.x - x, snowball.z - z); g.visible = false; scene.add(g);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), goldMat); star.position.y = 2.75; star.scale.set(1, 1.3, 0.4); g.add(star);
    targets.push({ g, star, x, z, k: 0, life: 0, up: false, gold: false });
  }
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }));
    m.visible = false; scene.add(m); balls.push({ m, v: new THREE.Vector3(), t: 0, live: false });
  }
  aimLine = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.02, 12).translate(0, 0, 6.5), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
  aimLine.visible = false; scene.add(aimLine);
}

export function startSnowball(): void {
  if (!targets.length) return;
  if (mounted()) { toast('', 'Get off your horse first (H)', 1.6); return; }
  Object.assign(snowball, { on: true, t: ROUND, score: 0, aim: 0, cool: 0, ready: 1.6, spawnT: 0, hits: 0, throws: 0 });
  for (const t of targets) { t.up = false; t.k = 0; t.g.visible = false; }
  state.indoors = null;
  player.pos.set(snowball.x, heightAt(snowball.x, snowball.z), snowball.z);
  aimLine!.visible = true;
  $('snowbar').classList.remove('hidden');
  SFX.quest();
}

/** End the round: prizes (unless given up), hide the targets. */
export function endSnowball(quit = false): void {
  if (!snowball.on) return;
  snowball.on = false;
  for (const t of targets) { t.up = false; t.g.visible = false; }
  for (const b of balls) { b.live = false; b.m.visible = false; }
  aimLine!.visible = false;
  $('snowbar').classList.add('hidden');
  if (quit) { toast('Snowball Toss', 'You gave up the round.', 2); return; }
  const s = snowball.score;
  snowball.best = Math.max(snowball.best, s);
  const tokens = PRIZES.find(([need]) => s >= need)?.[1] ?? 0, gold = s * 2;
  state.gold += gold;
  if (tokens) addItem('frost_token', tokens);
  const parts = [`${s} points`, gold && `+${gold} gold`, tokens && `+${tokens} ${ITEMS.frost_token.name}${tokens > 1 ? 's' : ''}`];
  if (s >= RIBBON_SCORE && !itemCount('champion_ribbon') && state.quests.snowball_champion?.status !== 'done') {
    addItem('champion_ribbon');
    parts.push('+1 ' + ITEMS.champion_ribbon.name);
    ribbonWon?.();
  }
  SFX.quest();
  toast(s >= RIBBON_SCORE ? 'A champion throw!' : 'Round over', parts.filter(Boolean).join(' · '), 3.5);
  writeSave();
}
/** Set by quests.ts: a collect quest may want the ribbon. */
export let ribbonWon: (() => void) | null = null;
export const onRibbon = (f: () => void) => { ribbonWon = f; };

/** Turn the aim (mouse look while a round is on). */
export function aimSnowball(d: number): void {
  if (snowball.on) snowball.aim = Math.max(-AIM_MAX, Math.min(AIM_MAX, snowball.aim + d));
}

export function throwSnowball(): void {
  if (!snowball.on || snowball.ready > 0 || snowball.cool > 0) return;
  const b = balls.find(b => !b.live); if (!b) return;
  snowball.cool = RELOAD; snowball.throws++;
  const a = snowball.base + snowball.aim, dx = Math.sin(a), dz = Math.cos(a);
  b.live = true; b.t = 0; b.m.visible = true;
  b.m.position.set(player.pos.x + dx * 0.6, player.pos.y + 1.6, player.pos.z + dz * 0.6);
  b.v.set(dx * SPEED, LIFT, dz * SPEED);
  playerAction('punch', 0.35);
  SFX.swing();
}

function bar(): void {
  const s = snowball;
  $('snowTime').textContent = s.ready > 0 ? 'Ready…' : `${Math.ceil(s.t)}s`;
  $('snowInfo').innerHTML = `<b>${s.score}</b> points` + (s.best ? ` · best ${s.best}` : '');
}

/** Each frame while a round is on. */
export function updateSnowball(dt: number): void {
  const s = snowball;
  if (!s.on) return;
  // the player stays on the mark and turns to aim; the camera looks down the range behind them
  if (keys.KeyA || keys.ArrowLeft) s.aim = Math.min(AIM_MAX, s.aim + dt * 1.5);
  if (keys.KeyD || keys.ArrowRight) s.aim = Math.max(-AIM_MAX, s.aim - dt * 1.5);
  const face = s.base + s.aim;
  player.pos.set(s.x, heightAt(s.x, s.z), s.z); player.vy = 0;
  player.facing = face;
  cam.yaw = face + Math.PI; cam.pitch = 0.2; cam.dist = 5.5;
  aimLine!.position.set(s.x, player.pos.y + 0.06, s.z); aimLine!.rotation.y = face;
  s.cool -= dt;
  bar();
  if (s.ready > 0) { s.ready -= dt; return; }
  s.t -= dt;
  if (s.t <= 0) { endSnowball(); return; }
  const late = 1 - s.t / ROUND; // 0 at the start, 1 at the end: targets come faster and stay up for less time
  if ((s.spawnT -= dt) <= 0 && targets.filter(t => t.up).length < MAX_UP) {
    const down = targets.filter(t => !t.up && t.k <= 0);
    const t = down[Math.floor(Math.random() * down.length)];
    if (t) { t.up = true; t.life = 2.6 - 1.2 * late; t.gold = Math.random() < 0.15; t.star.visible = t.gold; t.g.visible = true; }
    s.spawnT = 0.8 - 0.35 * late;
  }
  for (const t of targets) {
    if (t.up) { t.k = Math.min(1, t.k + dt * 5); if ((t.life -= dt) <= 0) t.up = false; }
    else if (t.k > 0) { t.k = Math.max(0, t.k - dt * 5); if (t.k <= 0) t.g.visible = false; }
    t.g.position.set(t.x, heightAt(t.x, t.z) - 2.4 * (1 - t.k), t.z);
  }
  for (const b of balls) {
    if (!b.live) continue;
    b.t += dt; b.v.y -= G * dt; b.m.position.addScaledVector(b.v, dt);
    const p = b.m.position;
    for (const t of targets) {
      if (!t.up || t.k < 0.6) continue;
      const ty = t.g.position.y;
      if (Math.hypot(p.x - t.x, p.z - t.z) < 0.75 && p.y > ty && p.y < ty + 2.3) {
        s.score += t.gold ? 3 : 1; s.hits++;
        t.up = false; b.live = false; b.m.visible = false;
        SFX.hit();
        break;
      }
    }
    if (b.live && (b.t > 1.6 || p.y < heightAt(p.x, p.z))) { b.live = false; b.m.visible = false; }
  }
}

/** For tests: pop every target up for a moment. */
export const snowballDebug = { targets, balls };
