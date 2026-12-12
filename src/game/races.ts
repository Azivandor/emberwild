import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { clamp, rnd } from '../core/math';
import { COURSES, ITEMS, PLACES } from '../data';
import type { CourseDef } from '../data/types';
import { scene } from '../engine/renderer';
import { Character } from '../models/characters';
import { $, toast } from '../ui/dom';
import { heightAt } from '../world/terrain';
import { cam } from './camera';
import type { Choice } from './dialog';
import { closeDialog, openDialog } from './dialog';
import { Horse, mine, mounted, myHorse, readyHorse, ride, riderHorse, rollHorse, seatPose } from './horses';
import { player } from './player';
import { writeSave } from './save';
import { addItem, state } from './state';

/**
 * Horse races (courses.json). A stablemaster runs a course: a loop of gates near the stable. You pay a small fee,
 * line up on your own horse beside rival riders, and after a 3-2-1 countdown ride through every gate in order.
 * The next gate glows gold (green when it is the finish) with a beam of light above it. Gold goes to the first
 * three; the first win on a course also gives its rosette. Best times and wins are saved in state.courses.
 */

const GATE_HALF = 4.5, PASS_R = 6.5, COUNTDOWN = 3.5;

interface Gate { x: number; z: number; dx: number; dz: number; group: THREE.Group; banner: THREE.MeshStandardMaterial }
interface Rival { name: string; horse: Horse; char: Character; lane: number; pace: number; phase: number; k: number; done: number }

export const race = {
  on: false,
  /** After you finish (or give up) the rivals ride on for a moment before they are cleared away. */
  over: false,
  id: '',
  /** Seconds since the start; negative during the countdown. */
  t: 0,
  /** Gates passed so far (the start line is not counted until the end of a lap). */
  k: 0,
  total: 0,
  gates: [] as Gate[],
  rivals: [] as Rival[],
  linger: 0,
  lastBeep: 0,
};
const course = (): CourseDef => COURSES.courses[race.id];

// ---- Shared looks ----
const POST_MAT = new THREE.MeshStandardMaterial({ color: 0x6b4a2c, roughness: 0.9 });
const postGeo = new THREE.CylinderGeometry(0.16, 0.2, 4.2, 6);
const bannerGeo = new THREE.BoxGeometry(GATE_HALF * 2, 0.7, 0.08);
const capGeo = new THREE.ConeGeometry(0.32, 0.6, 6);
const beamMat = new THREE.MeshBasicMaterial({ color: 0xffd36a, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending });
const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.9, 40, 10, 1, true), beamMat);
beam.visible = false;
const GOLD = new THREE.Color(0xffc23a), GREEN = new THREE.Color(0x5fe36a), CLOTH = new THREE.Color(0xe8dcc0);

/** Where a gate stands and which way it faces (halfway between the run into it and the run out). */
function gateFrames(pts: [number, number][]): { x: number; z: number; dx: number; dz: number }[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    let ix = p[0] - a[0], iz = p[1] - a[1]; const il = Math.hypot(ix, iz); ix /= il; iz /= il;
    let ox = b[0] - p[0], oz = b[1] - p[1]; const ol = Math.hypot(ox, oz); ox /= ol; oz /= ol;
    let dx = ix + ox, dz = iz + oz; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    return { x: p[0], z: p[1], dx, dz };
  });
}

function buildGates(c: CourseDef): Gate[] {
  return gateFrames(c.points).map((f, i) => {
    const g = new THREE.Group(), banner = new THREE.MeshStandardMaterial({ color: CLOTH, roughness: 0.8, emissive: 0x000000 });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, POST_MAT); post.position.set(side * GATE_HALF, 2.1, 0); post.castShadow = true;
      const cap = new THREE.Mesh(capGeo, banner); cap.position.set(side * GATE_HALF, 4.5, 0);
      g.add(post, cap);
    }
    const cloth = new THREE.Mesh(bannerGeo, banner); cloth.position.y = 3.7; cloth.castShadow = true;
    g.add(cloth);
    if (i === 0) { // the start and finish line: chequered ribbon on the ground
      for (let s = -4; s < 4; s++) {
        const sq = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.6), new THREE.MeshStandardMaterial({ color: (s & 1) ? 0x222222 : 0xf2f2f2 }));
        sq.rotation.x = -Math.PI / 2; sq.position.set(s + 0.5, 0.06, 0);
        g.add(sq);
      }
    }
    // stand the posts on the ground at each side, the middle on the lower of the two
    const px = f.dz, pz = -f.dx;
    const y = Math.min(heightAt(f.x + px * GATE_HALF, f.z + pz * GATE_HALF), heightAt(f.x - px * GATE_HALF, f.z - pz * GATE_HALF), heightAt(f.x, f.z));
    g.position.set(f.x, y, f.z);
    g.rotation.y = Math.atan2(f.dx, f.dz);
    scene.add(g);
    return { ...f, group: g, banner };
  });
}

/** Index of the gate after k passes (the start line is gate 0, passed at the end of each lap). */
const gateAfter = (k: number) => (k + 1) % race.gates.length;

/** How far round the course someone is, in gates (for places). */
function progress(k: number, x: number, z: number): number {
  if (k >= race.total) return race.total + 1;
  const n = race.gates.length, a = race.gates[k % n], b = race.gates[gateAfter(k)];
  const seg = Math.hypot(b.x - a.x, b.z - a.z), d = Math.hypot(b.x - x, b.z - z);
  return k + clamp(1 - d / seg, 0, 1);
}

/** Through the gate: close to it, or just past its line between the posts. */
function through(g: Gate, x: number, z: number, wide: number): boolean {
  const rx = x - g.x, rz = z - g.z;
  if (Math.hypot(rx, rz) < PASS_R) return true;
  const along = rx * g.dx + rz * g.dz, side = rx * g.dz - rz * g.dx;
  return along > 0 && along < 8 && Math.abs(side) < wide;
}

// ---- Starting ----
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const nth = (n: number) => ['1st', '2nd', '3rd'][n - 1] ?? `${n}th`;
const lengthOf = (c: CourseDef) => c.points.reduce((s, p, i) => { const q = c.points[(i + 1) % c.points.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
/** Give up after this long: the course at a walk. */
const timeLimit = (c: CourseDef) => (lengthOf(c) * c.laps) / 5;

function startRace(id: string): void {
  clearRace();
  race.id = id;
  const c = course();
  race.gates = buildGates(c);
  race.k = 0; race.total = c.laps * c.points.length; race.t = -COUNTDOWN; race.lastBeep = 4;
  // line up a few metres behind the start line: you on the inside, rivals beside you
  const s = race.gates[0], first = race.gates[1];
  let fx = first.x - s.x, fz = first.z - s.z; const fl = Math.hypot(fx, fz); fx /= fl; fz /= fl;
  const facing = Math.atan2(fx, fz), px = fz, pz = -fx, back = 4;
  const lanes = [-1.6, 1.6, 4.8, -4.8].slice(0, c.rivals + 1);
  readyHorse(s.x - fx * back + px * lanes[0], s.z - fz * back + pz * lanes[0], facing);
  cam.yaw = facing + Math.PI;
  const paces = [1.04, 0.97, 0.91, 0.86].slice(0, c.rivals).sort(() => Math.random() - 0.5);
  const names = [...COURSES.rivalNames].sort(() => Math.random() - 0.5);
  for (let i = 0; i < c.rivals; i++) {
    const lane = lanes[i + 1], x = s.x - fx * back + px * lane, z = s.z - fz * back + pz * lane;
    const horse = new Horse(rollHorse(), x, z, 'wait', { x, z, r: 0 });
    horse.facing = facing; horse.setSaddle(true);
    const char = new Character(COURSES.rivalModels[Math.floor(Math.random() * COURSES.rivalModels.length)]);
    scene.add(char.root);
    race.rivals.push({ name: names[i], horse, char, lane: lane * 0.5, pace: c.pace * paces[i], phase: rnd(0, 6.28), k: 0, done: 0 });
  }
  scene.add(beam);
  race.on = true; race.over = false;
  ride.hold = true;
  $('racebar').classList.remove('hidden');
  SFX.neigh();
}

/** Remove the gates and rivals. */
function clearRace(): void {
  for (const g of race.gates) g.group.removeFromParent();
  for (const r of race.rivals) { r.horse.dispose(); r.char.root.removeFromParent(); }
  race.gates = []; race.rivals = [];
  beam.removeFromParent();
  race.on = false; race.over = false; ride.hold = false;
  $('racebar').classList.add('hidden');
  $('racecount').classList.add('hidden');
}

/** The race ends for you (finished or not); the rivals ride on for a few seconds. */
function endRace(title: string, text: string): void {
  race.on = false; race.over = true; race.linger = 6; ride.hold = false;
  beam.visible = false;
  for (const g of race.gates) g.group.visible = false;
  $('racebar').classList.add('hidden');
  $('racecount').classList.add('hidden');
  toast(title, text, 6);
}

function finish(): void {
  const c = course(), t = race.t;
  const place = 1 + race.rivals.filter(r => r.done > 0).length;
  const rec = (state.courses[race.id] ??= { best: 0, wins: 0 });
  const lines: string[] = [];
  const prize = c.prizes[place - 1] ?? 0;
  if (prize) { state.gold += prize; lines.push(`+${prize} gold`); }
  if (!rec.best || t < rec.best) { if (rec.best) lines.push('a new best time!'); rec.best = t; }
  if (place === 1) {
    if (!rec.wins) { addItem(c.trophy); lines.push(`you won the ${ITEMS[c.trophy].name}`); }
    rec.wins++;
  }
  writeSave();
  if (place === 1) SFX.level(); else if (prize) SFX.quest(); else SFX.snort();
  endRace(`${nth(place)} place · ${fmt(t)}`, lines.length ? lines.join(' · ') : 'No prize this time. A faster horse, or better gallop timing, might do it.');
}

// ---- Every frame ----
function updateRival(r: Rival, dt: number): void {
  const h = r.horse;
  let want = 0;
  if (race.t > 0) {
    if (r.k < race.total) {
      const g = race.gates[gateAfter(r.k)];
      // aim a little to the side of the gate centre, so riders do not stack up
      const tx = g.x + g.dz * r.lane, tz = g.z - g.dx * r.lane;
      h.turnTo(tx, tz, dt, 5);
      // they gallop in surges and ease off on the bends, like a horse with stamina to spare
      want = r.pace * (1 + 0.12 * Math.sin(race.t * 0.45 + r.phase));
      if (through(g, h.pos.x, h.pos.z, 9)) { r.k++; if (r.k >= race.total) r.done = race.t; }
    } else want = 4; // past the finish: slow to a canter
  }
  h.speed += clamp(want - h.speed, -10 * dt, 7 * dt);
  h.pos.x += Math.sin(h.facing) * h.speed * dt;
  h.pos.z += Math.cos(h.facing) * h.speed * dt;
  h.pos.y = heightAt(h.pos.x, h.pos.z);
  h.animate(dt);
  h.char.root.updateMatrixWorld(true);
  const c = r.char;
  c.root.rotation.set(0, h.facing, 0);
  c.play('ride', { fade: 0.15 });
  c.update(dt);
  seatPose(c, h);
}

export function updateRaces(dt: number): void {
  if (!race.on && !race.over) return;
  race.t += dt;
  for (const r of race.rivals) updateRival(r, dt);
  if (race.over) {
    race.linger -= dt;
    if (race.linger <= 0) clearRace();
    return;
  }
  const c = course(), n = race.gates.length;
  // countdown
  const cd = $('racecount');
  if (race.t < 0) {
    const sec = Math.ceil(-race.t);
    if (sec < race.lastBeep && sec <= 3) { race.lastBeep = sec; SFX.beep(); }
    cd.textContent = sec <= 3 ? String(sec) : 'Get ready';
    cd.classList.remove('hidden');
  } else if (ride.hold) {
    ride.hold = false; SFX.go(); cd.textContent = 'Go!';
  } else if (race.t > 0.9) cd.classList.add('hidden');
  // you
  const me = player.pos;
  if (!mounted() || riderHorse() !== mine) { endRace('Race abandoned', 'You left the saddle. The others ride on without you.'); return; }
  if (race.t > 0 && race.k < race.total && through(race.gates[gateAfter(race.k)], me.x, me.z, 7)) {
    race.k++;
    if (race.k >= race.total) { finish(); return; }
    SFX.pickup();
    if (race.k % n === 0) toast(`Lap ${race.k / n + 1} of ${c.laps}`, '', 1.6);
  }
  const next = race.gates[gateAfter(race.k)];
  if (Math.hypot(next.x - me.x, next.z - me.z) > 260) { endRace('Race abandoned', 'You strayed too far from the course.'); return; }
  if (race.t > timeLimit(c)) { endRace('Out of time', 'The judges have gone home for supper.'); return; }
  // gates: the next one glows, the one after is plain, the rest are faint
  const pulse = 0.6 + 0.4 * Math.sin(race.t * 6);
  race.gates.forEach((g, i) => {
    const isNext = i === gateAfter(race.k), isAfter = i === gateAfter(race.k + 1) && race.k + 1 < race.total;
    g.group.visible = isNext || isAfter || i === 0;
    const finishing = isNext && race.k + 1 >= race.total;
    g.banner.color.copy(isNext ? (finishing ? GREEN : GOLD) : CLOTH);
    g.banner.emissive.copy(isNext ? (finishing ? GREEN : GOLD) : CLOTH).multiplyScalar(isNext ? pulse * 0.8 : 0);
  });
  beam.visible = true;
  beam.position.set(next.x, next.group.position.y + 20, next.z);
  beamMat.color.copy(race.k + 1 >= race.total ? GREEN : GOLD);
  // HUD: time, lap, gate and standings
  const mine2 = progress(race.k, me.x, me.z);
  const all = [{ name: 'You', p: mine2, me: true }, ...race.rivals.map(r => ({ name: r.name, p: r.done ? race.total + 2 - r.done / 1000 : progress(r.k, r.horse.pos.x, r.horse.pos.z), me: false }))]
    .sort((a, b) => b.p - a.p);
  const place = all.findIndex(a => a.me) + 1;
  $('raceTitle').textContent = c.name;
  $('raceTime').textContent = fmt(Math.max(0, race.t));
  const lap = Math.min(c.laps, Math.floor(race.k / n) + 1);
  $('raceInfo').innerHTML = `${c.laps > 1 ? `Lap <b>${lap}/${c.laps}</b> · ` : ''}Gate <b>${(race.k % n) + 1}/${n}</b> · <b>${nth(place)}</b> of ${all.length}`;
  $('raceList').innerHTML = all.map((a, i) => `<div class="${a.me ? 'me' : ''}">${i + 1}. ${a.name}</div>`).join('');
}

/** For the minimap arrow: the next gate. */
export function raceTarget(): { x: number; z: number } | null {
  if (!race.on) return null;
  const g = race.gates[gateAfter(race.k)];
  return { x: g.x, z: g.z };
}

/** New game or a save loaded: no race. */
export function resetRaces(): void { clearRace(); }

// ---- The stablemaster's race menu ----
const nearestStable = (x: number, z: number) => Object.entries(PLACES).filter(([, p]) => p.kind === 'stable')
  .reduce((a, b) => (Math.hypot(a[1].x - x, a[1].z - z) < Math.hypot(b[1].x - x, b[1].z - z) ? a : b))[0];

export function raceMenu(speaker: string, at: { x: number; z: number }, back: () => void): Choice[] {
  const sid = nearestStable(at.x, at.z), out: Choice[] = [];
  const say = (lines: string[]) => openDialog(speaker, lines, undefined, raceMenu(speaker, at, back));
  for (const [id, c] of Object.entries(COURSES.courses)) {
    if (c.stable !== sid) continue;
    const rec = state.courses[id];
    out.push({ label: `Race the ${c.name} (${c.fee} gold)`, act: () => {
      if (race.on) { closeDialog(); return; }
      if (!myHorse()) { SFX.nope(); say(["You'll need a horse of your own. Catch one, or buy one from me, and bring her out."]); return; }
      if (state.indoors) { closeDialog(); return; }
      if (state.gold < c.fee) { SFX.nope(); say([`Entry is ${c.fee} gold. Come back when your purse is heavier.`]); return; }
      state.gold -= c.fee;
      closeDialog();
      startRace(id);
    } });
    out.push({ label: `About the ${c.name}`, act: () => say([
      `The ${c.name}: ${c.laps > 1 ? `${c.laps} laps` : 'one lap'} of ${c.points.length} gates, about ${Math.round((lengthOf(c) * c.laps) / 10) * 10} metres, against ${c.rivals} riders.`,
      `Ride through each gate in order. The next one glows gold, with a beam of light above it; the finish glows green. Gallop with Shift, but mind your horse's breath: a tired horse only trots.`,
      `First wins ${c.prizes[0]} gold, second ${c.prizes[1]}, third ${c.prizes[2]}. Win it once and you take home the ${ITEMS[c.trophy].name} as well.`,
      rec?.best ? `Your best time here: ${fmt(rec.best)}. ${rec.wins ? `Wins: ${rec.wins}.` : 'No wins yet.'}` : "You haven't run it yet.",
    ]) });
  }
  out.push({ label: 'Not now.', act: back });
  return out;
}

/** Test hooks. */
export const raceDebug = { start: startRace, clear: clearRace, through, gateAfter, timeLimit, lengthOf };
