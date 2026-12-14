import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { FISHING, ITEMS } from '../data';
import { scene } from '../engine/renderer';
import { day } from '../engine/sky';
import { $, floatText, toast } from '../ui/dom';
import { gloomAt, heightAt, riverDist, WATER } from '../world/terrain';
import { ICE_HOLES } from '../world/structures';
import { spawnBurst } from './effects';
import { keys } from './keys';
import { player, playerAction } from './player';
import { itemFound } from './quests';
import { writeSave } from './save';
import { addItem, itemCount, state } from './state';

/**
 * Fishing. With a rod in the bag, face a lake from its shore and press E to cast. The float bobs until a fish
 * bites (it dips and splashes): press E in time to hook it, then press E again while the sliding marker is in
 * the green zone of the reel bar to land it. Moving, attacking or getting hurt reels the line in.
 * Which fish bite depends on deep water, night, the Gloomwood and the river (fishing.json).
 */
type Phase = 'cast' | 'wait' | 'bite' | 'reel';

export const fishing = {
  on: false,
  phase: 'cast' as Phase,
  /** Time in the current phase, and how long the wait for a bite lasts. */
  t: 0,
  wait: 0,
  /** The fish on the line once it bites. */
  fish: null as string | null,
  /** Reel bar: marker position (0–1) and direction; green zone start and width. */
  marker: 0,
  dir: 1,
  zoneAt: 0,
  zone: 0.3,
  from: new THREE.Vector3(),
  bob: new THREE.Vector3(),
  hurtAt: 0,
};

const MIN_DEPTH = 0.5;

/** Where the float would land if the player cast now, or null if there is no water in front (or no rod). */
export function fishSpot(p: THREE.Vector3, facing: number): THREE.Vector3 | null {
  if (state.indoors || itemCount('fishing_rod') <= 0 || player.dead) return null;
  if (heightAt(p.x, p.z) < WATER - 0.8) return null; // wading too deep
  const sx = Math.sin(facing), sz = Math.cos(facing);
  for (let d = 2.5; d <= 7.5; d += 1) {
    const x = p.x + sx * d, z = p.z + sz * d;
    if (heightAt(x, z) < WATER - MIN_DEPTH) return new THREE.Vector3(x, WATER, z);
  }
  // a hole in the ice, close by and in front
  for (const h of ICE_HOLES) {
    const dx = h.x - p.x, dz = h.z - p.z, d = Math.hypot(dx, dz);
    if (d > 0.9 && d < 4 && (dx * sx + dz * sz) / d > 0.5) return new THREE.Vector3(h.x, h.y, h.z);
  }
  return null;
}

// ---- The rod, line and float ----
const rod = new THREE.Group();
{
  const cork = new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.9 });
  const wood = new THREE.MeshStandardMaterial({ color: 0xc89a5c, roughness: 0.7 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa2aa, roughness: 0.4, metalness: 0.6 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.32, 8), cork);
  handle.position.y = 0.06;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.022, 1.7, 6), wood);
  pole.position.y = 0.22 + 0.85;
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 10), metal);
  reel.rotation.z = Math.PI / 2; reel.position.set(0.045, 0.18, 0);
  rod.add(handle, pole, reel);
  rod.traverse(o => { o.castShadow = true; });
}
const rodTip = new THREE.Object3D();
rodTip.position.y = 1.92;
rod.add(rodTip);

const LINE_PTS = 16;
const lineGeo = new THREE.BufferGeometry();
lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_PTS * 3), 3));
const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xf2f2e8, transparent: true, opacity: 0.8 }));
line.frustumCulled = false;

const float = new THREE.Group();
{
  const red = new THREE.MeshStandardMaterial({ color: 0xd8342a, roughness: 0.5 });
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f0e6, roughness: 0.5 });
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), red);
  const bottom = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), white);
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 5), red);
  stick.position.y = 0.12;
  float.add(top, bottom, stick);
}
const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.26, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
ring.rotation.x = -Math.PI / 2;

const handPos = new THREE.Vector3(), tipPos = new THREE.Vector3(), tmp = new THREE.Vector3();
const qYaw = new THREE.Quaternion(), qTilt = new THREE.Quaternion(), qHand = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(1, 0, 0);

/** Point the rod out over the water, whatever the hand is doing: tilt 0 is straight up, positive leans it forward. */
function aimRod(tilt: number): void {
  const hand = rod.parent;
  if (!hand) return;
  qYaw.setFromAxisAngle(UP, player.facing);
  qTilt.setFromAxisAngle(SIDE, tilt);
  hand.getWorldQuaternion(qHand);
  rod.quaternion.copy(qHand.invert()).multiply(qYaw).multiply(qTilt);
}

/** Put the rod in the right hand (hiding the weapon there) or take it away again. */
function holdRod(on: boolean): void {
  const hand = player.char.model.getObjectByName('handslotr');
  if (!hand) return;
  for (const o of hand.children) if (o !== rod) o.visible = !on;
  if (on) {
    hand.add(rod);
    hand.getWorldScale(tmp);
    rod.scale.setScalar(1 / tmp.x);
    scene.add(line, float, ring);
  } else {
    rod.removeFromParent();
    line.removeFromParent(); float.removeFromParent(); ring.removeFromParent();
  }
}

function drawLine(slack: number): void {
  rodTip.getWorldPosition(tipPos);
  const a = lineGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < LINE_PTS; i++) {
    const k = i / (LINE_PTS - 1);
    tmp.lerpVectors(tipPos, float.position, k);
    tmp.y -= Math.sin(k * Math.PI) * slack;
    a.setXYZ(i, tmp.x, tmp.y, tmp.z);
  }
  a.needsUpdate = true;
}

// ---- Starting and stopping ----
export function startFishing(): boolean {
  const spot = fishSpot(player.pos, player.facing);
  if (!spot || fishing.on) return false;
  Object.assign(fishing, { on: true, phase: 'cast', t: 0, fish: null, hurtAt: player.lastHurt });
  fishing.from.copy(player.pos);
  fishing.bob.copy(spot);
  holdRod(true);
  playerAction('attack', 0.6);
  SFX.cast();
  return true;
}

export function stopFishing(msg = ''): void {
  if (!fishing.on) return;
  fishing.on = false;
  holdRod(false);
  $('fishbar').classList.add('hidden');
  if (msg) toast('', msg, 1.8);
}

function newWait(): void {
  const [a, b] = FISHING.wait;
  fishing.phase = 'wait'; fishing.t = 0;
  fishing.wait = a + Math.random() * (b - a);
}

/** Which fish bites here and now. */
export function pickFish(at: THREE.Vector3): string {
  const ice = ICE_HOLES.some(h => Math.hypot(h.x - at.x, h.z - at.z) < 0.5);
  const deep = WATER - heightAt(at.x, at.z) > 2.5, night = day.night > 0.5, gloom = gloomAt(at.x, at.z) > 0.4, river = riverDist(at.x, at.z) < 12;
  const ok = Object.entries(FISHING.fish).filter(([, f]) => !!f.ice === ice && (!f.deep || deep) && (!f.night || night) && (!f.gloom || gloom) && (!f.river || river));
  let w = Math.random() * ok.reduce((s, [, f]) => s + f.weight, 0);
  for (const [id, f] of ok) { w -= f.weight; if (w <= 0) return id; }
  return ok[0][0];
}

/** E (or a click) while fishing: hook a biting fish, or try to land a hooked one. */
export function fishAction(): void {
  if (!fishing.on) return;
  if (fishing.phase === 'bite') {
    const f = FISHING.fish[fishing.fish!];
    Object.assign(fishing, { phase: 'reel', t: 0, marker: 0, dir: 1, zone: f.zone, zoneAt: 0.15 + Math.random() * (0.85 - f.zone - 0.15) });
    const z = $('fishZone');
    z.style.left = fishing.zoneAt * 100 + '%'; z.style.width = fishing.zone * 100 + '%';
    $('fishbar').classList.remove('hidden');
    SFX.bite();
  } else if (fishing.phase === 'reel') {
    const inZone = fishing.marker >= fishing.zoneAt && fishing.marker <= fishing.zoneAt + fishing.zone;
    if (inZone) landFish(); else { SFX.nope(); stopFishing('It slipped off the hook.'); }
  } else if (fishing.phase === 'wait') stopFishing();
}

function landFish(): void {
  const id = fishing.fish!, it = ITEMS[id];
  addItem(id);
  itemFound(id);
  SFX.catchFish();
  spawnBurst(float.position.clone(), 0xbfe8ff, 1.2, 0.35);
  floatText(player.pos.clone().setY(player.pos.y + 2.4), `${it.icon} ${it.name}`, 'heal');
  stopFishing(id === 'old_boot' ? 'You caught… an old boot.' : `You caught a ${it.name.toLowerCase()}!`);
  playerAction('cheer', 1.2);
  writeSave();
}

// ---- Every frame ----
export function updateFishing(dt: number, time: number): void {
  if (!fishing.on) return;
  // anything else the player does reels the line in
  const moved = Math.hypot(player.pos.x - fishing.from.x, player.pos.z - fishing.from.z) > 0.3;
  if (player.dead || state.dialog || state.indoors || moved || keys.Space || player.lastHurt !== fishing.hurtAt || player.attackT >= 0) {
    stopFishing(player.lastHurt !== fishing.hurtAt ? 'You drop your line.' : '');
    return;
  }
  fishing.t += dt;
  const b = fishing.bob;
  if (fishing.phase === 'cast') {
    // the float flies out in an arc from the rod tip
    // swing the rod back over the shoulder, then forward
    aimRod(fishing.t < 0.25 ? -0.5 : 1.1);
    rodTip.getWorldPosition(handPos);
    const k = Math.min(1, Math.max(0, (fishing.t - 0.25) / 0.5));
    float.position.lerpVectors(handPos, b, k);
    float.position.y += Math.sin(k * Math.PI) * 2.2;
    drawLine(0.05);
    if (fishing.t > 0.25 && k >= 1) { SFX.splash(); spawnBurst(b.clone(), 0xdff4ff, 0.6, 0.3); newWait(); }
    return;
  }
  let dip = Math.sin(time * 2.2) * 0.025;
  if (fishing.phase === 'wait') {
    // a few nibbles before the real bite
    if (fishing.wait - fishing.t < 1.2) dip += Math.sin(fishing.t * 30) * 0.02;
    if (fishing.t >= fishing.wait) {
      fishing.phase = 'bite'; fishing.t = 0;
      fishing.fish = pickFish(b);
      SFX.splash();
      spawnBurst(b.clone(), 0xdff4ff, 0.9, 0.3);
      floatText(b.clone().setY(b.y + 0.8), '!', 'crit');
    }
  } else if (fishing.phase === 'bite') {
    dip = -0.14 + Math.sin(fishing.t * 24) * 0.05;
    if (fishing.t > FISHING.window) { newWait(); toast('', 'Too slow! Wait for another bite.', 1.4); }
  } else if (fishing.phase === 'reel') {
    // the marker slides back and forth; the bar gives up after a while
    const f = FISHING.fish[fishing.fish!];
    fishing.marker += fishing.dir * dt * f.speed;
    if (fishing.marker > 1) { fishing.marker = 1; fishing.dir = -1; }
    if (fishing.marker < 0) { fishing.marker = 0; fishing.dir = 1; }
    $('fishMark').style.left = fishing.marker * 100 + '%';
    dip = -0.1 + Math.sin(fishing.t * 18) * 0.06;
    if (fishing.t > 6) { SFX.nope(); stopFishing('It got away.'); return; }
  }
  aimRod(fishing.phase === 'wait' ? 1.15 + Math.sin(time * 0.7) * 0.03 : fishing.phase === 'bite' ? 0.8 : 0.55 + Math.sin(fishing.t * 14) * 0.08);
  float.position.set(b.x, b.y + dip, b.z);
  ring.position.set(b.x, b.y + 0.02, b.z);
  const rk = (time * 0.8) % 1;
  ring.scale.setScalar(0.6 + rk * 2.2);
  (ring.material as THREE.MeshBasicMaterial).opacity = (1 - rk) * (fishing.phase === 'wait' ? 0.25 : 0.6);
  drawLine(fishing.phase === 'reel' ? 0.02 : 0.35);
}
