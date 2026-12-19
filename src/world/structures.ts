import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { box, mesh } from '../engine/materials';
import { prop, propSize } from '../engine/assets';
import { scene } from '../engine/renderer';
import { PLACES } from '../data';
import type { PlaceDef } from '../data/types';
import { addCollider } from './collision';
import { BRIDGES, deckY, heightAt } from './terrain';
import { setDoor, updateStolenFire, webMat } from './interiors';
import { state } from '../game/state';
import { eventOn } from '../data/events';
import { buildFrostfair, buildSnowden, festiveAshvale, finishFestive } from './festive';

/** Hand-placed buildings and landmarks. Each place kind in places.json has a builder here. */

interface Flicker { flame: THREE.Object3D; light?: THREE.PointLight; base: number }
/** Blue shrine fires that turn gold once the boss there is dead. */
interface ShrineFire { unique: string; mats: THREE.MeshBasicMaterial[]; lights: THREE.PointLight[]; lit: boolean }
const shrineFires: ShrineFire[] = [];
const flickers: Flicker[] = [];
/** The North Fire in the cold temple: dead ash under ice until the quest "the_north_fire" is done, then a gold flame. */
/**
 * Healing the Gloomwood (quest "heart_of_the_wood"): the Hollow Oak's leaves (hidden until then) come back, its webs and
 * cocoons go, and the ember bowl at the pilgrims' graves burns again. Made at start-up so the shaders are ready.
 */
const healedParts: THREE.Object3D[] = [], witheredParts: THREE.Object3D[] = [];
let graveFire: THREE.Mesh | null = null, woodHealed = false;
/** Whether the healed look (leaves on the Hollow Oak, the grave bowl lit) is showing. */
export const woodShowsHealed = () => woodHealed && healedParts.every(o => o.visible);
let northFire: { x: number; z: number; flame: THREE.Group; light: THREE.PointLight; crust: THREE.Object3D; lit: boolean } | null = null;
/** Morwen's sigil: a ring with seven spokes lying on the ground at (x, y, z), glowing pale blue. */
function sigil(x: number, y: number, z: number, r: number): void {
  const m = new THREE.MeshBasicMaterial({ color: 0x9fe0ff, transparent: true, opacity: 0.8 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.07 * r / 3, 6, 40), m); ring.rotation.x = -Math.PI / 2; ring.position.set(x, y + 0.12, z); scene.add(ring);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2, line = new THREE.Mesh(new THREE.BoxGeometry(0.07 * r / 3, 0.02, r * 0.7), m);
    line.position.set(x + Math.sin(a) * r * 0.65, y + 0.12, z + Math.cos(a) * r * 0.65); line.rotation.y = a; scene.add(line);
  }
}
/** Every campfire and hearth outdoors: standing near one warms you (game/cold.ts). */
export const FIRES: { x: number; z: number }[] = [];
/** Holes cut in the ice of Glassmere: fish through them (game/fishing.ts). y is the ice surface. */
export const ICE_HOLES: { x: number; z: number; y: number }[] = [];
/** The hot spring pools: bathing in one warms and mends you. */
export const SPRING_POOLS: { x: number; z: number; r: number }[] = [];

function campfire(x: number, z: number, withLight: boolean) {
  FIRES.push({ x, z });
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z);
  for (let i = 0; i < 6; i++) {
    const s = box(0.35, 0.25, 0.3, 0x77736c), a = (i / 6) * Math.PI * 2;
    s.position.set(Math.cos(a) * 0.8, 0.1, Math.sin(a) * 0.8); s.rotation.y = a; g.add(s);
  }
  for (let i = 0; i < 3; i++) { const l = box(0.18, 0.18, 1.3, 0x4a3220); l.position.y = 0.15; l.rotation.y = i * 1.05; g.add(l); }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.2, 6), new THREE.MeshBasicMaterial({ color: 0xffa23a }));
  flame.position.y = 0.75; g.add(flame);
  const inner = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.8, 6), new THREE.MeshBasicMaterial({ color: 0xfff0a0 }));
  inner.position.y = 0.6; g.add(inner);
  if (withLight) {
    const light = new THREE.PointLight(0xff9a40, 30, 18, 1.6); light.position.y = 1.5; g.add(light);
    flickers.push({ flame, light, base: 30 });
  } else flickers.push({ flame, base: 0 });
  addCollider({ x, z, r: 1.1 });
  scene.add(g);
}

/**
 * Place a KayKit prop on the ground. rot turns it about the vertical axis; collide adds a round collider
 * sized from the model's footprint (fraction k of its half-width).
 */
function place(name: string, x: number, z: number, rot: number, scale: number, collide = 0.85, sink = 0.1, cam = false): THREE.Object3D {
  const o = prop(name, scale);
  o.position.set(x, heightAt(x, z) - sink, z); o.rotation.y = rot;
  scene.add(o);
  if (collide > 0) {
    const sz = propSize(name), long = Math.max(sz.x, sz.z), short = Math.min(sz.x, sz.z);
    if (long > short * 1.6 && short * scale < 2) {
      // long and thin (fences, walls): a row of small circles along it, so it is solid end to end
      const r = Math.max(0.35, (short / 2) * scale), half = Math.max(0, (long / 2) * scale - r);
      const ax = sz.x >= sz.z ? Math.cos(rot) : Math.sin(rot), az = sz.x >= sz.z ? -Math.sin(rot) : Math.cos(rot);
      for (let t = -half; t <= half + 1e-6; t += r) addCollider({ x: x + ax * t, z: z + az * t, r, cam });
    } else addCollider({ x, z, r: (Math.max(sz.x, sz.z) / 2) * scale * collide, cam });
  }
  return o;
}

/** Rotation that turns a prop's front (+z) towards the point (tx, tz). */
const facing = (x: number, z: number, tx: number, tz: number) => Math.atan2(tx - x, tz - z);

const BUILDING = 8;
/** A building: blocks the camera as well as the player. */
const building = (name: string, x: number, z: number, rot: number, scale = BUILDING) => place(name, x, z, rot, scale, 0.8, 0.1, true);

function pillar(x: number, z: number, h: number, broken: boolean) {
  const y = heightAt(x, z);
  const p = mesh(new THREE.CylinderGeometry(0.75, 0.85, h, 8), 0xb9b2a2); p.position.set(x, y + h / 2, z); scene.add(p);
  if (!broken) { const cap = box(2, 0.5, 2, 0xa59e8e); cap.position.set(x, y + h + 0.25, z); scene.add(cap); }
  const base = box(2, 0.6, 2, 0xa59e8e); base.position.set(x, y + 0.3, z); scene.add(base);
  addCollider({ x, z, r: 1.1, cam: true });
}

/** Shared look for ice: pale blue, glossy, a little see-through. */
let _iceMat: THREE.MeshStandardMaterial | null = null;
const iceMat = () => _iceMat ??= new THREE.MeshStandardMaterial({ color: 0xcdeaf6, emissive: 0x2a4a5a, emissiveIntensity: 0.25, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85, flatShading: true });

/** A clump of rime: jagged ice crystals at (x, z), standing on height y. */
function rime(x: number, z: number, y: number, size: number, rng: () => number) {
  for (let i = 0; i < 4; i++) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.25 * size, (0.6 + rng() * 0.9) * size, 5), iceMat());
    c.position.set(x + (rng() - 0.5) * size, y + 0.3 * size, z + (rng() - 0.5) * size);
    c.rotation.set((rng() - 0.5) * 0.7, rng() * 3, (rng() - 0.5) * 0.7); scene.add(c);
  }
}

/** Steam rising off the hot springs: puffs that rise, grow and fade, over and over. */
interface Steam { x: number; z: number; y: number; t0: number; s: number; m: THREE.Mesh }
const steam: Steam[] = [];
const steamGeo = new THREE.IcosahedronGeometry(0.6, 1);
function puff(): THREE.Mesh {
  const m = new THREE.Mesh(steamGeo, new THREE.MeshBasicMaterial({ color: 0xf4f6f8, transparent: true, opacity: 0.15, depthWrite: false }));
  scene.add(m); return m;
}

function tree(x: number, z: number, s: number, rng: () => number) {
  place(rng() < 0.5 ? 'tree_single_A' : 'tree_single_B', x, z, rng() * 6.28, 6.5 * s, 0.25);
}

/** Roads leave towns at these angles (radians from +x towards +z). */
const EXITS = [Math.PI / 4, -Math.PI / 4, 2.4, -2.4];

/** Helpers for laying out a town around a plaza at (X, Z). */
function townKit(p: PlaceDef, rng: () => number) {
  const X = p.x, Z = p.z;
  const spots: [number, number][] = [];
  /** A building facing the plaza; `room` makes its front door lead into that interior. */
  const house = (name: string, dx: number, dz: number, scale = BUILDING, room?: string) => {
    const x = X + dx, z = Z + dz, rot = facing(x, z, X, Z);
    building(name, x, z, rot, scale);
    spots.push([x, z]);
    if (room) {
      const front = (propSize(name).z / 2) * scale + 1.4;
      setDoor(room, x + Math.sin(rot) * front, z + Math.cos(rot) * front, rot);
    }
  };
  /** Barrels, crates and sacks in front of each building. */
  const clutter = (bits: string[]) => {
    for (const [hx, hz] of spots) {
      const dx = hx - X, dz = hz - Z, dist = Math.hypot(dx, dz);
      for (let k = 0; k < 2; k++) {
        const a = Math.atan2(dz, dx) + (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.25), d = dist - 5 - rng() * 1.5;
        place(bits[Math.floor(rng() * bits.length)], X + Math.cos(a) * d, Z + Math.sin(a) * d, rng() * 6.28, 3.8, 0.6, 0);
      }
    }
  };
  /** Fences and flags along the roads out of town. */
  const gates = (fence: string, flag: string, fenceScale = 6) => {
    for (const a of EXITS) {
      for (const side of [-1, 1]) for (let k = 0; k < 3; k++) {
        const d = 46 + k * 6.8, px = -Math.sin(a) * 3.6 * side, pz = Math.cos(a) * 3.6 * side;
        place(fence, X + Math.cos(a) * d + px, Z + Math.sin(a) * d + pz, Math.PI / 2 - a, fenceScale, 1, 0.05);
      }
      for (const side of [-1, 1]) {
        const d = 44, x = X + Math.cos(a) * d - Math.sin(a) * 4.4 * side, z = Z + Math.sin(a) * d + Math.cos(a) * 4.4 * side;
        place(flag, x, z, Math.PI / 2 - a, 9, 0, 0); addCollider({ x, z, r: 0.3 });
      }
    }
  };
  /** A ring of trees around the town, with gaps for the roads. */
  const treeRing = () => {
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2 + (rng() - 0.5) * 0.15, d = 52 + rng() * 10;
      const dir = Math.atan2(Math.sin(a), Math.cos(a));
      if (EXITS.some(g => Math.abs(dir - g) < 0.18)) continue;
      const x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      if (spots.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 11)) continue;
      tree(x, z, 0.9 + rng() * 0.4, rng);
    }
  };
  return { X, Z, spots, house, clutter, gates, treeRing };
}

/** A stable's paddock, relative to the place: kept horses graze inside it (game/horses.ts). */
export const PADDOCK = { dx: 5, dz: 0, half: 6.5 };

const BUILDERS: Record<string, (p: PlaceDef, rng: () => number) => void> = {
  /**
   * A bridge over a river. Its span and deck come from BRIDGES in terrain.ts (the deck is walkable ground there); this
   * builds the look: deck, railings or parapets, piers down into the water. `style` stone or wood. `camp` dresses it
   * as the camp of the monsters holding it (spawns.json): tollmen (a toll gate, a booth, tents), trolls (bones, a nest
   * of logs, skulls on stakes) or goblins (a barricade of stakes, red banners, tents). Camps face the north bank.
   */
  bridge(p, rng) {
    const b = BRIDGES.reduce((a, c) => (Math.hypot(c.x - p.x, c.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? c : a));
    const stone = p.style === 'stone';
    const DECK = stone ? 0x9a948a : 0x7a5a3a, RAIL = stone ? 0x8a847a : 0x5e4228, PIER = stone ? 0x8f897f : 0x4e3a26;
    const rot = Math.atan2(-b.az, b.ax); // a group turned by rot has its local +x along the deck and +z across it
    /** World point at t along the deck (0..1) and v metres across it. */
    const at = (t: number, v: number) => ({ x: b.x + b.ax * (t - 0.5) * b.len - b.az * v, z: b.z + b.az * (t - 0.5) * b.len + b.ax * v });
    const N = Math.ceil(b.len / 2);
    for (let i = 0; i < N; i++) {
      const t0 = i / N, t1 = (i + 1) / N, y0 = deckY(b, t0), y1 = deckY(b, t1), L = b.len / N, c = at((t0 + t1) / 2, 0);
      const g = new THREE.Group(); g.position.set(c.x, (y0 + y1) / 2, c.z); g.rotation.y = rot; scene.add(g);
      const tilt = new THREE.Group(); tilt.rotation.z = Math.atan2(y1 - y0, L); g.add(tilt);
      const shade = stone ? DECK : new THREE.Color(DECK).multiplyScalar(0.9 + rng() * 0.2).getHex();
      const slab = box(L * 1.03, 0.3, b.hw * 2 + 0.3, shade); slab.position.y = -0.15; tilt.add(slab);
      if (!stone) for (let k = 0; k < 3; k++) { const seam = box(0.05, 0.02, b.hw * 2 + 0.3, 0x4a3420); seam.position.set(-L / 2 + (k + 0.5) * L / 3, 0.005, 0); tilt.add(seam); }
      for (const sv of [-1, 1]) {
        if (stone) { const wall = box(L * 1.02, 0.85, 0.4, RAIL); wall.position.set(0, 0.3, sv * (b.hw + 0.05)); tilt.add(wall); }
        else {
          const rail = box(L * 1.02, 0.1, 0.1, RAIL); rail.position.set(0, 1.0, sv * (b.hw + 0.05)); tilt.add(rail);
          const post = box(0.16, 1.15, 0.16, RAIL); post.position.set(-L / 2, 0.45, sv * (b.hw + 0.05)); tilt.add(post);
        }
      }
    }
    // piers down into the riverbed
    for (const t of b.len > 22 ? [0.34, 0.66] : [0.5]) {
      const c = at(t, 0), top = deckY(b, t) - 0.3, h = top + 6;
      const g = new THREE.Group(); g.position.set(c.x, top - h / 2, c.z); g.rotation.y = rot; scene.add(g);
      if (stone) { g.add(box(1.8, h, b.hw * 2 + 0.8, PIER)); const cut = box(1.2, h, 1.2, PIER); cut.rotation.y = Math.PI / 4; cut.position.z = b.hw + 0.4; g.add(cut); const cut2 = cut.clone(); cut2.position.z = -b.hw - 0.4; g.add(cut2); }
      else for (const sv of [-1, 1]) { const leg = mesh(new THREE.CylinderGeometry(0.22, 0.26, h, 6), PIER); leg.position.z = sv * (b.hw - 0.3); g.add(leg); }
      if (!stone) { const beam = box(0.3, 0.3, b.hw * 2 + 0.4, PIER); beam.position.y = h / 2 - 0.2; g.add(beam); }
    }
    if (!p.camp) return;

    // ---- the camp ----
    const s = b.az > 0 ? -1 : 1; // which end is north: t = 0 if the deck runs north to south
    const tN = s < 0 ? 0 : 1;
    /** A point on the north bank, d metres beyond the end of the deck and v across. */
    const land = (d: number, v: number) => ({ x: b.x + b.ax * s * (b.len / 2 + d) - b.az * v, z: b.z + b.az * s * (b.len / 2 + d) + b.ax * v });
    /** Put a prop on the deck at t, v, turned by r from the deck's direction. */
    const onDeck = (name: string, t: number, v: number, r: number, scale: number, collide = 0) => {
      const c = at(t, v), o = prop(name, scale); o.position.set(c.x, deckY(b, t) - 0.05, c.z); o.rotation.y = rot + r; scene.add(o);
      if (collide) addCollider({ x: c.x, z: c.z, r: collide });
      return o;
    };
    const tq = tN === 0 ? 0.2 : 0.8; // a quarter of the way in from the north end
    const north = (k: number) => (tN === 0 ? k : 1 - k); // t measured from the north end
    if (p.camp === 'tollmen') {
      // the toll gate across the deck: two posts, a beam with a sign, and the bar swung up
      const y = deckY(b, tq), c = at(tq, 0), g = new THREE.Group(); g.position.set(c.x, y, c.z); g.rotation.y = rot; scene.add(g);
      for (const sv of [-1, 1]) {
        const post = box(0.45, 3.8, 0.45, 0x5a4028); post.position.set(0, 1.9, sv * (b.hw - 0.2)); g.add(post);
        const pc = at(tq, sv * (b.hw - 0.2)); addCollider({ x: pc.x, z: pc.z, r: 0.35 });
      }
      const beam = box(0.35, 0.4, b.hw * 2 + 0.6, 0x5a4028); beam.position.y = 3.7; g.add(beam);
      const sign = box(0.1, 0.8, 2.2, 0x9a7650); sign.position.set(0.25, 3.0, 0); g.add(sign);
      const paint = box(0.02, 0.18, 1.5, 0x3a2414); paint.position.set(0.31, 3.05, 0); g.add(paint);
      const bar = new THREE.Group(); bar.position.set(0, 1.2, -(b.hw - 0.2)); bar.rotation.x = -1.1; g.add(bar);
      for (let k = 0; k < 4; k++) { const seg = box(0.16, 0.16, b.hw * 0.55, k % 2 ? 0xd8d0c0 : 0xa03a2a); seg.position.z = (k + 0.5) * b.hw * 0.55; bar.add(seg); }
      // the booth where they take your coin, with a lantern
      const bc = land(4, b.hw + 4.5), booth = new THREE.Group(); booth.position.set(bc.x, heightAt(bc.x, bc.z), bc.z); booth.rotation.y = rot; scene.add(booth);
      const wall = box(3, 2.6, 3, 0x8a6a48); wall.position.y = 1.3; booth.add(wall);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.4, 4), new THREE.MeshStandardMaterial({ color: 0x7a3a28, flatShading: true })); roof.position.y = 3.3; roof.rotation.y = Math.PI / 4; booth.add(roof);
      const win = box(0.05, 0.7, 1.4, 0x1a1410); win.position.set(1.52, 1.5, 0); booth.add(win);
      const sill = box(0.4, 0.1, 1.6, 0x5a4028); sill.position.set(1.65, 1.1, 0); booth.add(sill);
      addCollider({ x: bc.x, z: bc.z, r: 2.1 });
      const lc = land(4, b.hw + 2.6), ly = heightAt(bc.x, bc.z) + 2.4;
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd080 })); lantern.position.set(lc.x, ly, lc.z); scene.add(lantern);
      const lamp = new THREE.PointLight(0xffb060, 12, 14, 1.6); lamp.position.set(lc.x, ly, lc.z); scene.add(lamp);
      flickers.push({ flame: lantern, light: lamp, base: 12 });
      const fc = land(9, -(b.hw + 5)); campfire(fc.x, fc.z, true);
      for (const [d, v] of [[15, 7], [16, -8]]) { const tc = land(d, v); place('tent', tc.x, tc.z, facing(tc.x, tc.z, land(9, 0).x, land(9, 0).z), 7, 0.6, 0); }
      const goods = ['crate_A_big', 'barrel', 'sack', 'crate_open', 'barrel', 'crate_B_small'];
      for (let k = 0; k < goods.length; k++) { const gc = land(2 + k * 1.6, b.hw + 1.4 + (k % 2) * 1.2); place(goods[k], gc.x, gc.z, rng() * 6.28, 3.8, 0.6, 0); }
      for (const sv of [-1, 1]) { const o = onDeck('flag_yellow', tq, sv * (b.hw + 0.4), 0, 5); o.position.y += 0.3; }
      onDeck('barrel', north(0.32), b.hw - 0.6, 0, 3.6, 0.5); onDeck('crate_A_big', north(0.36), b.hw - 0.7, 0.4, 3.4, 0.6);
    } else if (p.camp === 'trolls') {
      // gnawed bones all over the deck, moss on the rails
      for (let k = 0; k < 18; k++) {
        const t = rng(), c = at(t, (rng() - 0.5) * b.hw * 1.6), bone = box(0.12, 0.12, 0.6 + rng() * 0.6, 0xe6dcc4);
        bone.position.set(c.x, deckY(b, t) + 0.06, c.z); bone.rotation.y = rng() * 3; scene.add(bone);
      }
      for (let k = 0; k < 14; k++) {
        const t = rng(), sv = rng() < 0.5 ? -1 : 1, c = at(t, sv * (b.hw + 0.05)), moss = box(0.5 + rng(), 0.14, 0.22, 0x4f6a2e);
        moss.position.set(c.x, deckY(b, t) + 1.06, c.z); moss.rotation.y = rot; scene.add(moss);
      }
      // the nest on the north bank: a ring of logs round a heap of bones, and a pot over a fire
      const nc = land(10, b.hw + 7), ny = heightAt(nc.x, nc.z);
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * Math.PI * 2, x = nc.x + Math.cos(a) * 3.6, z = nc.z + Math.sin(a) * 3.6;
        const log = mesh(new THREE.CylinderGeometry(0.35, 0.4, 3.2, 7), 0x5a4028); log.position.set(x, heightAt(x, z) + 0.4, z); log.rotation.set(Math.PI / 2, 0, a); log.rotation.order = 'YXZ'; log.rotation.y = -a; scene.add(log);
        addCollider({ x, z, r: 0.6 });
      }
      for (let k = 0; k < 14; k++) { const bone = box(0.16, 0.16, 0.7 + rng() * 0.8, 0xe6dcc4); bone.position.set(nc.x + (rng() - 0.5) * 3, ny + 0.2 + rng() * 0.5, nc.z + (rng() - 0.5) * 3); bone.rotation.set(rng() * 3, rng() * 3, 0); scene.add(bone); }
      const fc = land(6, -(b.hw + 6)); campfire(fc.x, fc.z, true);
      const pot = mesh(new THREE.CylinderGeometry(0.8, 0.6, 1.0, 10), 0x2e2a26); pot.position.set(fc.x, heightAt(fc.x, fc.z) + 1.0, fc.z); scene.add(pot);
      for (const sv of [-1, 1]) for (const d of [1.5, 5]) {
        const sc = land(d, sv * (b.hw + 1.2)), y = heightAt(sc.x, sc.z);
        const stake = mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 5), 0x5a4028); stake.position.set(sc.x, y + 1.2, sc.z); scene.add(stake);
        const skull = mesh(new THREE.SphereGeometry(0.28, 8, 6), 0xe6dcc4); skull.position.set(sc.x, y + 2.5, sc.z); skull.scale.set(1, 0.85, 1.15); scene.add(skull);
        addCollider({ x: sc.x, z: sc.z, r: 0.3 });
      }
    } else if (p.camp === 'goblins') {
      // a barricade of stakes across the middle of the deck, with a gap to squeeze through
      for (let v = -b.hw + 0.3; v < b.hw - 1.8; v += 0.55) {
        const t = 0.5, c = at(t, v), st = mesh(new THREE.ConeGeometry(0.16, 2.2, 5), 0x6b4a2e);
        st.position.set(c.x, deckY(b, t) + 0.9, c.z); scene.add(st);
        addCollider({ x: c.x, z: c.z, r: 0.3 });
      }
      for (let k = 1; k < 6; k++) for (const sv of [-1, 1]) if ((k + (sv > 0 ? 1 : 0)) % 2) {
        const o = onDeck('flag_red', k / 6, sv * (b.hw + 0.4), 0, 5); o.position.y += 0.2;
      }
      const fc = land(8, 0.5 * (b.hw + 6)); campfire(fc.x, fc.z, true);
      for (const [d, v] of [[13, 8], [15, -7], [6, -(b.hw + 7)]]) { const tc = land(d, v); place('tent', tc.x, tc.z, facing(tc.x, tc.z, fc.x, fc.z), 7, 0.6, 0); }
      const loot = ['crate_A_big', 'weaponrack', 'sack', 'barrel', 'crate_open'];
      for (let k = 0; k < loot.length; k++) { const gc = land(3 + k * 2, b.hw + 3 + (k % 2)); place(loot[k], gc.x, gc.z, rng() * 6.28, 3.8, 0.6, 0); }
    }
  },

  /** A stable: an open-fronted shed with three stalls, and a fenced paddock with a gate facing the shed. */
  stable(p, rng) {
    const y = heightAt(p.x, p.z), g = new THREE.Group();
    g.position.set(p.x, y, p.z); scene.add(g);
    const POST = 0x6e5034, PLANK = 0x9a7650, ROOF = 0x8a4a32, HAY = 0xd8b85a;
    const add = (m: THREE.Object3D, x: number, yy: number, z: number) => { m.position.set(x, yy, z); g.add(m); return m; };
    const col = (x: number, z: number, r: number) => addCollider({ x: p.x + x, z: p.z + z, r });
    // the shed: back wall, two side walls, front posts, a sloping roof and stall dividers
    add(box(0.3, 2.8, 12.6, PLANK), -8.6, 1.4, 0);
    for (const sz of [-6.2, 6.2]) add(box(4.6, 2.6, 0.3, PLANK), -6.4, 1.3, sz);
    for (const pz of [-6.2, -2.1, 2.1, 6.2]) { add(box(0.32, 2.7, 0.32, POST), -4, 1.35, pz); col(-4, pz, 0.35); }
    const roof = add(box(5.6, 0.22, 13.6, ROOF), -6.2, 3.15, 0); roof.rotation.z = -0.16;
    for (const dz of [-2.1, 2.1]) { add(box(3.9, 1.4, 0.14, PLANK), -6.5, 0.7, dz); for (const x of [-7.8, -6.5, -5.2]) col(x, dz, 0.35); }
    for (let z = -5.6; z <= 5.6; z += 1.4) col(-8.6, z, 0.75);
    for (const sz of [-6.2, 6.2]) for (const x of [-7.6, -6.2, -4.8]) col(x, sz, 0.6);
    // hay in the stalls, a water trough out front
    for (const dz of [-4.2, 0, 4.2]) {
      const hz = dz + (rng() - 0.5) * 0.6, h = add(box(1.2, 0.7, 1.6, HAY), -7.6, 0.35, hz); h.rotation.y = (rng() - 0.5) * 0.3; col(-7.6, hz, 0.75);
    }
    add(box(1.0, 0.55, 2.6, POST), -2.6, 0.28, -4.4); add(box(0.8, 0.06, 2.4, 0x5a8fb0), -2.6, 0.5, -4.4); col(-2.6, -4.4, 1.0);
    // the paddock fence: posts and two rails, with a gate gap facing the shed
    const { dx, dz, half } = PADDOCK, step = half / 3;
    const fence = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0), a = Math.atan2(x1 - x0, z1 - z0);
      for (const hh of [0.55, 1.05]) { const r = add(box(0.1, 0.14, len, PLANK), (x0 + x1) / 2, hh, (z0 + z1) / 2); r.rotation.y = a; }
      for (let t = 0; t <= len + 0.01; t += 1.2) col(x0 + ((x1 - x0) * t) / len, z0 + ((z1 - z0) * t) / len, 0.55);
    };
    const X0 = dx - half, X1 = dx + half, Z0 = dz - half, Z1 = dz + half;
    for (let i = 0; i <= 6; i++) for (const [x, z] of [[X0 + i * step, Z0], [X0 + i * step, Z1], [X0, Z0 + i * step], [X1, Z0 + i * step]] as [number, number][]) {
      if (x === X0 && Math.abs(z - dz) < 1) continue;
      add(box(0.22, 1.4, 0.22, POST), x, 0.7, z);
    }
    fence(X0, Z0, X1, Z0); fence(X0, Z1, X1, Z1); fence(X1, Z0, X1, Z1);
    fence(X0, Z0, X0, dz - 1.6); fence(X0, dz + 1.6, X0, Z1);
    // clutter by the shed
    place('barrel', p.x - 3.2, p.z + 7.4, rng() * 6, 3.8, 0.6, 0);
    place('sack', p.x - 4.6, p.z + 7.8, rng() * 6, 3.8, 0.6, 0);
    place('bucket_water', p.x - 3, p.z - 6.6, 0, 3.8, 0.6, 0);
    place('wheelbarrow', p.x - 1.4, p.z + 8.6, 2.2, 3.8, 0.6, 0);
    place('crate_A_big', p.x - 7.2, p.z + 7.6, 0.3, 3.8, 0.6, 0);
  },
  village(p, rng) {
    const { X, Z, spots, house, clutter, gates, treeRing } = townKit(p, rng);
    // inner ring around the plaza: the enterable tavern, forge and store, homes and the market
    house('building_tavern_blue', 0, -20, BUILDING, 'tavern');
    house('building_blacksmith_red', 16, 13, BUILDING, 'smithy');
    house('building_home_B_blue', -17, 11, BUILDING, 'store');
    house('building_home_A_red', -15, -10);
    house('building_home_B_red', 15, -11);
    house('building_market_red', -4, 19, 6.5);
    // outer ring: church, barracks, watchtower, lumber mill, more homes, the windmill and its field
    house('building_church_red', -12, -35);
    house('building_barracks_red', 13, -35);
    house('building_tower_B_red', 22, 36, 7);
    house('building_home_A_red', 0, 33);
    house('building_home_B_red', -12, 31);
    house('building_home_A_blue', -33, -12);
    house('building_lumbermill_red', -39, 3);
    house('building_windmill_red', 42, -10);
    place('building_grain', X + 41, Z + 8, 0.3, BUILDING, 0, 0.05);
    spots.push([X + 41, Z + 8]);
    place('building_well_blue', X + 8, Z - 3, 0.6, 3.2);
    place('building_stage_A', X - 7, Z - 4, facing(X - 7, Z - 4, X, Z), 5, 0.6, 0.05);
    campfire(X, Z, true);
    clutter(['barrel', 'crate_A_big', 'crate_B_small', 'sack', 'bucket_water', 'wheelbarrow', 'resource_lumber', 'crate_long_A', 'bucket_arrows']);
    // barracks yard: targets and a weapon rack
    for (const [dx, dz] of [[6, -27], [9, -26.5]]) place('target', X + dx, Z + dz, 0.2, 7, 0.5, 0);
    place('weaponrack', X + 18, Z - 27, -0.4, 7, 0.5, 0);
    for (const [dx, dz] of [[-5, -2], [5, 3]]) { place('flag_yellow', X + dx * 3, Z + dz * 3 - 14, 0, 6, 0, 0); addCollider({ x: X + dx * 3, z: Z + dz * 3 - 14, r: 0.3 }); }
    gates('fence_wood_straight', 'flag_red');
    treeRing();
    if (eventOn('winter2026')) festiveAshvale(X, Z, spots);
  },
  /** The Frostfair (winter festival only, data/events.ts): stall, snowball range, bonfire; see world/festive.ts. */
  frostfair(p) {
    buildFrostfair(p.x, p.z);
    campfire(p.x + 6, p.z + 6, true);
  },
  /** The grumbler's hollow (winter festival only): a heap of stolen gifts, a sack, a broken sled. */
  snowden(p) { buildSnowden(p.x, p.z); },
  /** Fernhold: a green-roofed market town under a keep. */
  town(p, rng) {
    const { X, Z, house, clutter, gates, treeRing } = townKit(p, rng);
    house('building_castle_green', 0, -34, 7, 'keep');
    house('building_tavern_green', 22, -6, BUILDING, 'inn');
    house('building_blacksmith_green', -19, -6);
    house('building_market_green', -2, 20, 6.5);
    house('building_home_A_green', 10, -19);
    house('building_home_B_green', 19, 14);
    // outer ring
    house('building_church_green', -34, -8);
    house('building_tower_A_green', 37, -14, 7);
    house('building_archeryrange_green', 34, 20, 7);
    house('building_windmill_green', -12, 36);
    house('building_home_A_green', 12, 35);
    house('building_home_B_green', -36, 10);
    house('building_home_A_green', -22, -32);
    place('building_scaffolding', X - 40, Z + 22, 0.4, 7, 0.7, 0.05);
    place('building_well_green', X, Z, 0, 3.2);
    for (const [dx, dz] of [[-6, -26], [6, -26]]) { place('flag_green', X + dx, Z + dz, 0, 7, 0, 0); addCollider({ x: X + dx, z: Z + dz, r: 0.3 }); }
    place('weaponrack', X + 30, Z + 9, 2.2, 7, 0.5, 0);
    for (const [dx, dz] of [[-6, 14], [3, 13]]) place('crate_long_A', X + dx, Z + dz, rng() * 6, 3.8, 0.6, 0);
    woodyard(X - 46, Z + 1, rng);
    clutter(['barrel', 'crate_A_big', 'crate_B_small', 'sack', 'bucket_water', 'resource_lumber', 'crate_long_A', 'pallet']);
    gates('fence_stone_straight', 'flag_green', 4);
    treeRing();
  },
  /** Hearthold: a blue-roofed mining hold in the Frozen Highlands, round a fire that never goes out. */
  hold(p, rng) {
    const { X, Z, house, clutter, gates } = townKit(p, rng);
    house('building_castle_blue', 0, -34, 7);
    house('building_tavern_blue', 22, -6, BUILDING, 'lodge');
    house('building_blacksmith_blue', -19, -6);
    house('building_market_blue', -2, 20, 6.5);
    house('building_home_A_blue', 10, -19);
    house('building_home_B_blue', 19, 14);
    // outer ring: chapel, barracks, two watchtowers over the pass and the mine road, homes
    house('building_church_blue', -34, -8);
    house('building_barracks_blue', 30, -26);
    house('building_tower_A_blue', 37, 12, 7);
    house('building_tower_B_blue', -36, 14, 7);
    house('building_home_B_blue', -12, 36);
    house('building_home_A_blue', 12, 35);
    house('building_home_A_blue', -22, -30);
    house('building_lumbermill_blue', -38, -24);
    place('building_well_blue', X + 9, Z + 4, 0.4, 3.2);
    campfire(X, Z, true);
    for (const [dx, dz] of [[-6, -26], [6, -26]]) { place('flag_blue', X + dx, Z + dz, 0, 7, 0, 0); addCollider({ x: X + dx, z: Z + dz, r: 0.3 }); }
    place('weaponrack', X + 24, Z - 18, 2.6, 7, 0.5, 0);
    for (const [dx, dz] of [[-7, 13], [4, 12]]) place('crate_long_A', X + dx, Z + dz, rng() * 6, 3.8, 0.6, 0);
    for (const [dx, dz] of [[-27, -17], [-29, -14]]) place('resource_stone', X + dx, Z + dz, rng() * 6, 4, 0.7, 0);
    clutter(['barrel', 'crate_A_big', 'crate_B_small', 'sack', 'resource_lumber', 'resource_stone', 'pallet', 'wheelbarrow']);
    gates('fence_stone_straight', 'flag_blue', 4); // no tree ring: the snowy pines round the town are enough
  },
  /** A crumbling tower on a rise, stones scattered round it. */
  watchtower(p, rng) {
    building('building_tower_A_green', p.x, p.z - 3, 0.4, 7);
    building('building_destroyed', p.x + 10, p.z + 7, 2.2);
    campfire(p.x - 6, p.z + 6, false);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rng() * 0.3, d = 15 + rng() * 3;
      if (i % 3 === 0) continue;
      place('fence_stone_straight', p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, Math.PI / 2 - a, 6, 1, 0.1);
    }
    for (let i = 0; i < 4; i++) {
      const a = rng() * 6.28, d = 8 + rng() * 6;
      place(i % 2 ? 'resource_stone' : 'rock_single_B', p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng() * 6.28, 6, 0.6, 0.1);
    }
    place('weaponrack', p.x - 4, p.z - 9, 0.3, 7, 0.5, 0);
  },
  /** The Hollow Shrine: a dark stone ring with cold blue fires on pillars and an altar. */
  shrine(p, rng) {
    const y = heightAt(p.x, p.z);
    const floor = mesh(new THREE.CylinderGeometry(16, 16.5, 0.6, 20), 0x5d5a66); floor.position.set(p.x, y + 0.05, p.z); scene.add(floor);
    const inner = mesh(new THREE.CylinderGeometry(7, 7, 0.7, 20), 0x4a4754); inner.position.set(p.x, y + 0.1, p.z); scene.add(inner);
    const fire: ShrineFire = { unique: 'hollow', mats: [], lights: [], lit: false };
    const flame = (x: number, z: number, top: number, size: number, light: boolean) => {
      const mat = new THREE.MeshBasicMaterial({ color: 0x6fb4ff });
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.45 * size, 1.4 * size, 7), mat);
      f.position.set(x, top + 0.7 * size, z); scene.add(f);
      fire.mats.push(mat);
      flickers.push({ flame: f, base: 0 });
      if (light) { const l = new THREE.PointLight(0x6fb4ff, 40, 26, 1.5); l.position.set(x, top + 1.5, z); scene.add(l); fire.lights.push(l); }
    };
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8, x = p.x + Math.cos(a) * 13, z = p.z + Math.sin(a) * 13;
      const h = i === 3 ? 2.5 : 5.5;
      pillar(x, z, h, i === 3);
      if (i !== 3) {
        const bowl = mesh(new THREE.CylinderGeometry(0.9, 0.5, 0.5, 8), 0x3a3842); bowl.position.set(x, y + h + 0.75, z); scene.add(bowl);
        flame(x, z, y + h + 0.9, 0.9, i % 2 === 0);
      }
    }
    // altar at the back, with the great cold flame
    const altar = box(4, 1.6, 2.4, 0x3f3c48); altar.position.set(p.x, y + 0.8, p.z - 9); scene.add(altar);
    addCollider({ x: p.x, z: p.z - 9, r: 2 });
    flame(p.x, p.z - 9, y + 1.6, 1.8, true);
    shrineFires.push(fire);
    // fallen stones and dead trees around it
    for (let i = 0; i < 7; i++) {
      const b = box(1 + rng(), 0.5 + rng() * 0.5, 1 + rng(), 0x6c6976), a = rng() * 6.28, d = 17 + rng() * 5;
      b.position.set(p.x + Math.cos(a) * d, y + 0.3, p.z + Math.sin(a) * d); b.rotation.set(rng() * 0.4, rng() * 3, rng() * 0.4); scene.add(b);
    }
  },
  /** The Old Barrow: a grassy burial mound with a stone doorway (into the `barrow` interior) facing the watchtower road. */
  barrow(p, rng) {
    const y = heightAt(p.x, p.z);
    const mound = mesh(new THREE.SphereGeometry(10, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0x6a7a42, { flatShading: true });
    mound.scale.y = 0.55; mound.position.set(p.x, y - 0.3, p.z); scene.add(mound);
    addCollider({ x: p.x, z: p.z, r: 9.2, cam: true });
    // the doorway faces the watchtower (south-west)
    const rot = facing(p.x, p.z, PLACES.watchtower.x, PLACES.watchtower.z), sx = Math.sin(rot), sz = Math.cos(rot);
    const at = (d: number, side: number) => [p.x + sx * d + sz * side, p.z + sz * d - sx * side] as const;
    { const [x, z] = at(9, 0); place('wall_arched', x, z, rot, 1, 0, 0.3); }
    for (const side of [-1, 1]) {
      const [x, z] = at(8.4, side * 3.6); place('wall_cracked', x, z, rot - side * 0.35, 1, 0, 0.5);
      const [tx, tz] = at(10, side * 2.4); place('torch_lit', tx, tz, rot, 1, 0, 0);
      const l = new THREE.PointLight(0xffa04a, 14, 12, 1.6); l.position.set(tx, heightAt(tx, tz) + 2.4, tz); scene.add(l);
    }
    { const [x, z] = at(11.2, 0); setDoor('barrow', x, z, rot); }
    // standing stones and boulders on and around the mound
    for (let i = 0; i < 9; i++) {
      const a = rot + 0.9 + (i / 9) * (Math.PI * 2 - 1.8), d = 7 + rng() * 6;
      const x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d;
      place(['rock_single_A', 'rock_single_C', 'resource_stone'][i % 3], x, z, rng() * 6.28, 5 + rng() * 4, d > 9.5 ? 0.6 : 0, 0.2);
    }
    for (let i = 0; i < 6; i++) {
      const a = rot + 0.5 + i * 0.95, x = p.x + Math.sin(a) * 14, z = p.z + Math.cos(a) * 14;
      const s = box(0.9, 2.6 + rng() * 1.2, 0.6, 0x77756e); s.position.set(x, heightAt(x, z) + 1.1, z); s.rotation.set(rng() * 0.12, a, rng() * 0.12); scene.add(s);
      addCollider({ x, z, r: 0.6 });
    }
  },
  /** The Whispering Stones: a lonely ring of standing stones in the far south-east. */
  stones(p, rng) {
    const y = heightAt(p.x, p.z);
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2, x = p.x + Math.cos(a) * 8.5, z = p.z + Math.sin(a) * 8.5;
      if (i === 4) { // one has fallen
        const f = box(1.1, 0.8, 3.6, 0x8d8b98); f.position.set(x, heightAt(x, z) + 0.3, z); f.rotation.y = a + 0.3; scene.add(f);
        continue;
      }
      const h = 3.2 + rng() * 1.6;
      const s = box(1.2, h, 0.8, 0x8d8b98); s.position.set(x, heightAt(x, z) + h / 2 - 0.2, z); s.rotation.set((rng() - 0.5) * 0.15, -a, (rng() - 0.5) * 0.15); scene.add(s);
      addCollider({ x, z, r: 0.8, cam: true });
    }
    const altar = box(2.4, 0.7, 1.6, 0x7a7886); altar.position.set(p.x, y + 0.3, p.z); scene.add(altar);
    addCollider({ x: p.x, z: p.z, r: 1.2 });
    const glow = new THREE.PointLight(0x9fd0ff, 8, 14, 1.6); glow.position.set(p.x, y + 2, p.z); scene.add(glow);
  },
  /** Shardfall: a clearing where great glowing crystals have burst out of the ground. Golems gather here. */
  crystals(p, rng) {
    const glow = new THREE.MeshStandardMaterial({ color: 0x59d6ff, emissive: 0x59d6ff, emissiveIntensity: 0.8, roughness: 0.3, flatShading: true });
    const cluster = (x: number, z: number, size: number) => {
      const y = heightAt(x, z);
      for (let i = 0; i < 5; i++) {
        const h = size * (0.5 + rng() * 0.8), c = new THREE.Mesh(new THREE.ConeGeometry(h * 0.22, h, 5), glow);
        const a = rng() * 6.28, d = i ? size * 0.25 : 0;
        c.position.set(x + Math.cos(a) * d, y + h * 0.4, z + Math.sin(a) * d);
        c.rotation.set((rng() - 0.5) * 0.7, rng() * 3, (rng() - 0.5) * 0.7); c.castShadow = true; scene.add(c);
      }
      addCollider({ x, z, r: size * 0.35, cam: size > 3 });
    };
    cluster(p.x, p.z, 5.5);
    for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.28 + rng(), d = 9 + rng() * 5; cluster(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, 1.5 + rng() * 2); }
    for (let i = 0; i < 6; i++) {
      const a = rng() * 6.28, d = 5 + rng() * 10;
      place(['rock_single_A', 'rock_single_C', 'resource_stone'][i % 3], p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng() * 6.28, 4 + rng() * 4, 0.6, 0.2);
    }
    const l = new THREE.PointLight(0x59d6ff, 30, 30, 1.6); l.position.set(p.x, heightAt(p.x, p.z) + 6, p.z); scene.add(l);
  },
  /** Regions change the land's look (terrain.ts, chunks.ts, regions.ts); nothing to build. */
  region() { /* nothing */ },
  goblinCamp(p, rng) {
    campfire(p.x, p.z, false);
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + 0.4, x = p.x + Math.cos(a) * 7, z = p.z + Math.sin(a) * 7;
      place('tent', x, z, facing(x, z, p.x, p.z), 7, 0.6, 0);
      place('flag_red', x + Math.cos(a) * 2.6, z + Math.sin(a) * 2.6, rng() * 6.28, 7, 0, 0); addCollider({ x: x + Math.cos(a) * 2.6, z: z + Math.sin(a) * 2.6, r: 0.3 });
    }
    const loot = ['crate_A_big', 'crate_open', 'barrel', 'sack', 'weaponrack', 'target', 'resource_lumber'];
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + 1.4, d = 4 + rng() * 3, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      place(loot[i % loot.length], x, z, rng() * 6.28, 3.8, 0.6, 0);
    }
    for (let i = 0; i < 10; i++) {
      if (i % 5 === 0) continue; // gaps to walk through
      const a = (i / 10) * Math.PI * 2, x = p.x + Math.cos(a) * 12, z = p.z + Math.sin(a) * 12;
      const s = mesh(new THREE.ConeGeometry(0.25, 2.2, 5), 0x6b4a2e); s.position.set(x, heightAt(x, z) + 1, z); s.rotation.z = 0.2; scene.add(s);
    }
  },
  den(p, rng) {
    for (let i = 0; i < 7; i++) {
      const a = i * 0.9, d = 6 + rng() * 5, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const names = ['rock_single_A', 'rock_single_C', 'rock_single_E'];
      place(names[i % names.length], x, z, rng() * 6.28, 12 + rng() * 6, 0.8, 0.2);
    }
    for (let i = 0; i < 8; i++) {
      const b = box(0.12, 0.12, 0.9, 0xece5d4);
      b.position.set(p.x + (rng() - 0.5) * 8, heightAt(p.x, p.z) + 0.06, p.z + (rng() - 0.5) * 8); b.rotation.y = rng() * 3; scene.add(b);
    }
  },
  ruins(p, rng) {
    const y = heightAt(p.x, p.z);
    const floor = mesh(new THREE.CylinderGeometry(15, 15.5, 0.6, 16), 0x9d9686); floor.position.set(p.x, y + 0.05, p.z); scene.add(floor);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; pillar(p.x + Math.cos(a) * 13, p.z + Math.sin(a) * 13, i % 3 === 0 ? 2.5 : 7, i % 3 === 0); }
    building('building_destroyed', p.x + 19, p.z + 15, facing(p.x + 19, p.z + 15, p.x, p.z));
    for (let i = 0; i < 5; i++) {
      const a = rng() * 6.28, d = 21 + rng() * 6;
      place(i % 2 ? 'resource_stone' : 'rock_single_D', p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng() * 6.28, 7, 0.7, 0.1);
    }
    const throne = box(3, 4, 2, 0x6f6a62); throne.position.set(p.x, y + 2, p.z - 8); scene.add(throne);
    addCollider({ x: p.x, z: p.z - 8, r: 1.8 });
    for (let i = 0; i < 6; i++) {
      const b = box(1 + rng(), 0.5 + rng() * 0.5, 1 + rng(), 0xa59e8e), a = rng() * 6, d = 16 + rng() * 4;
      b.position.set(p.x + Math.cos(a) * d, y + 0.3, p.z + Math.sin(a) * d); b.rotation.set(rng() * 0.4, rng() * 3, rng() * 0.4); scene.add(b);
    }
  },
  // ---- The far north (v0.17) ----
  /** The Temple of the North Fire: the second Ember temple, a ring of rimed pillars round a fire bowl that went out. */
  coldTemple(p, rng) {
    const y = heightAt(p.x, p.z);
    const floor = mesh(new THREE.CylinderGeometry(15, 15.6, 0.6, 18), 0x9aa3ab); floor.position.set(p.x, y + 0.05, p.z); scene.add(floor);
    const inner = mesh(new THREE.CylinderGeometry(6, 6.2, 0.8, 18), 0x8a929b); inner.position.set(p.x, y + 0.1, p.z); scene.add(inner);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.2, x = p.x + Math.cos(a) * 12.5, z = p.z + Math.sin(a) * 12.5;
      const broken = i % 3 === 1, h = broken ? 2 + rng() * 2 : 6.5;
      pillar(x, z, h, broken);
      rime(x, z, y + h + (broken ? 0 : 0.5), broken ? 1.6 : 2.1, rng);
    }
    // the fire bowl in the middle: cold ash under a crust of ice
    const bowl = mesh(new THREE.CylinderGeometry(2.2, 1.3, 1.2, 10), 0x4f555c); bowl.position.set(p.x, y + 1.1, p.z); scene.add(bowl);
    const plinth = box(3.2, 0.6, 3.2, 0x7d858d); plinth.position.set(p.x, y + 0.6, p.z); scene.add(plinth);
    const ash = mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.12, 10), 0x2f3236); ash.position.set(p.x, y + 1.68, p.z); scene.add(ash);
    const crust = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 0), iceMat()); crust.scale.set(1.3, 0.45, 1.3); crust.position.set(p.x, y + 1.85, p.z); scene.add(crust);
    addCollider({ x: p.x, z: p.z, r: 2.4 });
    // the flame that comes back at the end of Act 2 (hidden until then)
    const flame = new THREE.Group(); flame.position.set(p.x, y + 1.7, p.z); flame.visible = false; scene.add(flame);
    const outer = new THREE.Mesh(new THREE.ConeGeometry(1.2, 3.2, 7), new THREE.MeshBasicMaterial({ color: 0xffa23a })); outer.position.y = 1.5; flame.add(outer);
    const core = new THREE.Mesh(new THREE.ConeGeometry(0.7, 2.2, 7), new THREE.MeshBasicMaterial({ color: 0xfff0a0 })); core.position.y = 1.1; flame.add(core);
    const light = new THREE.PointLight(0xffa040, 0, 40, 1.4); light.position.set(p.x, y + 4, p.z); scene.add(light);
    northFire = { x: p.x, z: p.z, flame, light, crust, lit: false };
    // the keeper's seat on the north side, half buried in a drift, and a fallen roof slab
    const seat = box(3, 3.6, 1.8, 0x7a828a); seat.position.set(p.x, y + 1.8, p.z - 9); scene.add(seat);
    const drift = mesh(new THREE.SphereGeometry(2.4, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xeef3f7, { flatShading: true });
    drift.scale.set(1.4, 0.5, 0.9); drift.position.set(p.x + 1.2, y, p.z - 8.2); scene.add(drift);
    addCollider({ x: p.x, z: p.z - 9, r: 1.8 });
    const slab = box(9, 0.7, 4, 0x8e969e); slab.position.set(p.x + 8, y + 0.9, p.z + 7); slab.rotation.set(0.12, 0.7, 0.28); scene.add(slab);
    addCollider({ x: p.x + 8, z: p.z + 7, r: 2.6 });
    for (let i = 0; i < 7; i++) {
      const a = rng() * 6.28, d = 17 + rng() * 6;
      place(['rock_single_D', 'resource_stone', 'rock_single_B'][i % 3], p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng() * 6.28, 6 + rng() * 3, 0.6, 0.1);
    }
  },
  /** Glassmere: a lake frozen solid. The ice is a glossy sheet over the flat ground, with cracks, drifts and a few boulders caught in it. */
  icelake(p, rng) {
    const r = p.flat!.r, y = heightAt(p.x, p.z);
    const shape = new THREE.Shape();
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2, rr = r * (0.9 + Math.sin(a * 3 + 1) * 0.03 + Math.sin(a * 7) * 0.02);
      if (i === 0) shape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); else shape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    const sheet = new THREE.Mesh(new THREE.ShapeGeometry(shape, 4).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xbcdcea, roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.82 }));
    sheet.position.set(p.x, y + 0.04, p.z); sheet.receiveShadow = true; scene.add(sheet);
    const crackMat = new THREE.MeshBasicMaterial({ color: 0x8fb4c8, transparent: true, opacity: 0.7 });
    for (let i = 0; i < 14; i++) {
      let x = p.x + (rng() - 0.5) * r * 1.2, z = p.z + (rng() - 0.5) * r * 1.2, a = rng() * 6.28;
      for (let k = 0; k < 4; k++) {
        const len = 2 + rng() * 4, c = new THREE.Mesh(new THREE.PlaneGeometry(0.08, len).rotateX(-Math.PI / 2), crackMat);
        c.position.set(x + Math.sin(a) * len / 2, y + 0.06, z + Math.cos(a) * len / 2); c.rotation.y = a; scene.add(c);
        x += Math.sin(a) * len; z += Math.cos(a) * len; a += (rng() - 0.5) * 1.2;
      }
    }
    for (let i = 0; i < 6; i++) {
      const a = rng() * 6.28, d = rng() * r * 0.7, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const drift = mesh(new THREE.SphereGeometry(1.6 + rng() * 1.6, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), 0xf2f6f9, { flatShading: true });
      drift.scale.set(1.6, 0.25, 1); drift.rotation.y = rng() * 3; drift.position.set(x, y, z); scene.add(drift);
    }
    // fishing holes: dark water in a rim of broken ice, each with a stool and a bucket left by the hunters
    const holeMat = new THREE.MeshStandardMaterial({ color: 0x163646, roughness: 0.05 });
    for (let i = 0; i < 5; i++) {
      const a = 0.6 + i * 1.257, d = 9 + (i % 2) * 6, hx = p.x + Math.cos(a) * d, hz = p.z + Math.sin(a) * d;
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.75, 14).rotateX(-Math.PI / 2), holeMat); hole.position.set(hx, y + 0.07, hz); scene.add(hole);
      const rim = mesh(new THREE.TorusGeometry(0.85, 0.16, 5, 14).rotateX(Math.PI / 2), 0xe4f0f6, { flatShading: true }); rim.position.set(hx, y + 0.08, hz); scene.add(rim);
      const sx = hx + Math.cos(a) * 1.6, sz = hz + Math.sin(a) * 1.6;
      const stool = box(0.45, 0.4, 0.45, 0x6e5034); stool.position.set(sx, y + 0.24, sz); scene.add(stool);
      const bucket = mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.34, 8), 0x8a6a48); bucket.position.set(sx + Math.sin(a) * 0.7, y + 0.2, sz - Math.cos(a) * 0.7); scene.add(bucket);
      ICE_HOLES.push({ x: hx, z: hz, y: y + 0.07 });
    }
    for (let i = 0; i < 3; i++) {
      const a = rng() * 6.28, d = r * (0.3 + rng() * 0.4);
      place('rock_single_C', p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng() * 6.28, 6 + rng() * 4, 0.7, 0.6);
    }
  },
  /** Steamwell Springs: warm pools that never freeze, ringed with stones, steam rising off them. */
  springs(p, rng) {
    const y = heightAt(p.x, p.z);
    const water = new THREE.MeshStandardMaterial({ color: 0x5cc8c4, emissive: 0x1d5a58, emissiveIntensity: 0.4, roughness: 0.08, transparent: true, opacity: 0.88 });
    const pools: [number, number, number][] = [[0, 0, 5], [7.5, 4, 3], [-6, 5, 2.6], [3, -7, 3.2]];
    for (const [dx, dz, r] of pools) {
      const x = p.x + dx, z = p.z + dz;
      SPRING_POOLS.push({ x, z, r });
      const rim = mesh(new THREE.CylinderGeometry(r + 0.7, r + 1.1, 0.35, 16), 0x8b8478); rim.position.set(x, y + 0.12, z); scene.add(rim);
      const pool = new THREE.Mesh(new THREE.CircleGeometry(r, 20).rotateX(-Math.PI / 2), water); pool.position.set(x, y + 0.32, z); scene.add(pool);
      for (let i = 0; i < Math.round(r * 2.4); i++) {
        const a = (i / Math.round(r * 2.4)) * Math.PI * 2 + rng() * 0.3;
        place(i % 2 ? 'rock_single_A' : 'resource_stone', x + Math.cos(a) * (r + 0.9), z + Math.sin(a) * (r + 0.9), rng() * 6.28, 2.2 + rng() * 1.6, 0, 0.15);
      }
      for (let i = 0; i < Math.ceil(r); i++) steam.push({ x: x + (rng() - 0.5) * r, z: z + (rng() - 0.5) * r, y: y + 0.4, t0: rng() * 4, s: 0.6 + r * 0.15, m: puff() });
    }
    // the ground round the pools is bare and dark where the warmth melts the snow
    const bare = new THREE.Mesh(new THREE.CircleGeometry(13, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b6a58, roughness: 1, transparent: true, opacity: 0.55 }));
    bare.position.set(p.x, y + 0.03, p.z); bare.receiveShadow = true; scene.add(bare);
    place('resource_lumber', p.x - 4, p.z - 7.5, 0.6, 3.5, 0.6, 0);
  },
  /** Rimefall: a waterfall frozen where it fell, down a rock face at the north edge, with a cave behind the ice. */
  icefall(p, rng) {
    const y = heightAt(p.x, p.z), back = p.z - 11;
    // the cliff: big rocks in an arc behind the fall
    for (let i = 0; i < 9; i++) {
      const t = (i / 8 - 0.5) * 2, x = p.x + t * 16, z = back - Math.abs(t) * -4 - rng() * 2;
      place(['rock_single_A', 'rock_single_C', 'rock_single_E'][i % 3], x, z, rng() * 6.28, 26 + rng() * 10, 0.7, 2, true);
    }
    // the rock face the water fell from: big grey crags, the lip about 17 m up
    const LIP = 17;
    for (let i = 0; i < 7; i++) {
      const t = (i / 6 - 0.5) * 2, w = 7 + rng() * 3, h = LIP + 2 + rng() * 5 - Math.abs(t) * 4;
      const crag = mesh(new THREE.DodecahedronGeometry(1, 0), 0x6f747a, { flatShading: true });
      crag.scale.set(w, h / 2, 5 + rng() * 2); crag.position.set(p.x + t * 15, y + h / 2 - 1, back - 2 - rng() * 2); crag.rotation.y = rng() * 3;
      scene.add(crag);
      const cap = mesh(new THREE.DodecahedronGeometry(1, 0), 0xeef3f7, { flatShading: true });
      cap.scale.set(w * 0.8, 1.2, 4); cap.position.set(crag.position.x, y + h - 1.3, crag.position.z); scene.add(cap);
      addCollider({ x: crag.position.x, z: crag.position.z, r: w * 0.9, cam: true });
    }
    // the frozen fall: ice hanging from the lip down to the pool, thickest in the middle, bulging out at the foot
    const im = iceMat();
    for (let i = 0; i < 26; i++) {
      const t = (rng() - 0.5) * 2, top = LIP - Math.abs(t) * 3 + rng(), rad = 0.6 + rng() * 0.9 - Math.abs(t) * 0.2;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.7, rad * 1.3, top, 6), im);
      col.position.set(p.x + t * 6, y + top / 2, back + 3 + rng() * 1.5); col.rotation.x = -0.1; col.rotation.z = (rng() - 0.5) * 0.06; scene.add(col);
    }
    for (let i = 0; i < 5; i++) {
      const lump = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6 + rng(), 0), im);
      lump.scale.y = 0.6; lump.position.set(p.x + (rng() - 0.5) * 10, y + 0.4, back + 4.8 + rng()); scene.add(lump);
    }
    const pool = new THREE.Mesh(new THREE.CircleGeometry(8, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xbcdcea, roughness: 0.1, metalness: 0.15 }));
    pool.position.set(p.x, y + 0.05, back + 8); scene.add(pool);
    for (let i = 0; i < 6; i++) rime(p.x + (rng() - 0.5) * 12, back + 8 + (rng() - 0.5) * 9, y, 1.2 + rng(), rng);
    // the way in: a dark gap behind the ice, between two columns
    const gap = box(3.2, 3.6, 0.3, 0x0e1418); gap.position.set(p.x + 3.6, y + 1.8, back + 4.8); scene.add(gap);
    for (const s of [-1, 1]) addCollider({ x: p.x + 3.6 + s * 2.6, z: back + 5, r: 1.2 });
    for (let x = -14; x <= 14; x += 2) if (Math.abs(x - 3.6) > 3) addCollider({ x: p.x + x, z: back + 4.5, r: 1.4, cam: true });
    setDoor('grotto', p.x + 3.6, back + 7, 0);
  },
  /**
   * The Frozen Mine: Hearthold's old silver mine, cut into the hill north-west of town. The mouth faces east, down
   * the mine road; in front of it, the camp where Dagny keeps watch: a brazier, a tent, carts and spoil heaps.
   * Inside are two levels (rooms "mine" and "deepmine" in interiors.ts).
   */
  mine(p, rng) {
    const X = p.x, Z = p.z;
    // the mouth: KayKit's mine, a rocky knoll with a timbered portal, turned to face east
    const MX = X - 6, S = 10;
    place('building_mine_blue', MX, Z, Math.PI / 2, S, 0, 0.1, true);
    for (const [dx, dz, r] of [[-3, 0, 5.4], [-1, -4.5, 3.6], [-1, 5.2, 3.2], [2, -6, 2.6]] as const) addCollider({ x: MX + dx, z: Z + dz, r, cam: true });
    // the hill behind and around it: grey crags with snow on top, so the mouth sits in a slope
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (0.55 + (i / 8) * 0.9), d = 12 + rng() * 4, w = 5 + rng() * 3, h = 8 + rng() * 7;
      const cx = MX + Math.cos(a) * d, cz = Z + Math.sin(a) * d, cy = heightAt(cx, cz);
      const crag = mesh(new THREE.DodecahedronGeometry(1, 0), 0x6f747a, { flatShading: true });
      crag.scale.set(w, h / 2, w * 0.9); crag.position.set(cx, cy + h / 2 - 1.5, cz); crag.rotation.y = rng() * 3; scene.add(crag);
      const cap = mesh(new THREE.DodecahedronGeometry(1, 0), 0xeef3f7, { flatShading: true });
      cap.scale.set(w * 0.8, 1.1, w * 0.7); cap.position.set(cx, cy + h - 1.6, cz); scene.add(cap);
      addCollider({ x: cx, z: cz, r: w * 0.85, cam: true });
    }
    // frost creeping out of the mouth
    const door = { x: MX + 4.5, z: Z + 3 };
    for (const [dx, dz, sz] of [[0.6, -2.6, 1.2], [0.4, 2.4, 1.0], [2.2, -3.2, 0.8], [2.8, 3.4, 0.9]] as const) rime(door.x + dx, door.z + dz, heightAt(door.x + dx, door.z + dz), sz, rng);
    setDoor('mine', door.x + 2.6, door.z, Math.PI / 2);
    // the camp: a brazier to warm up by, Dagny's tent, the old barricade pulled aside
    campfire(X + 9, Z - 6, true);
    place('tent', X + 13, Z - 12, -2.2, 4.4, 0.7, 0);
    for (const [dx, dz, r] of [[4, 8.6, 0.2], [5.2, 9.4, 0.5], [3, 9.8, -0.3]] as const) place('resource_lumber', X + dx, Z + dz, r, 4, 0.6, 0);
    place('crate_A_big', X + 12, Z + 6, 0.4, 3.8, 0.6, 0);
    place('crate_B_small', X + 13.2, Z + 7.2, 1.1, 3.8, 0.6, 0);
    place('barrel', X + 11, Z - 2.6, 0, 3.8, 0.6, 0);
    place('sack', X + 14.4, Z - 7.6, 0.8, 3.8, 0.6, 0);
    place('wheelbarrow', X + 7.6, Z + 10.4, 2.6, 3.8, 0.6, 0);
    place('bucket_water', X + 10.2, Z - 8.8, 0, 3.8, 0, 0);
    for (const [dx, dz] of [[-1, -9], [1.2, -10.6], [6, 12.6]]) place('resource_stone', X + dx, Z + dz, rng() * 6, 4.4, 0.7, 0);
    // a mine cart left on the rails outside the mouth, still half full of grey ore
    const cart = new THREE.Group(); cart.position.set(door.x + 6.5, heightAt(door.x + 6.5, door.z), door.z); cart.rotation.y = Math.PI / 2;
    const tub = box(1.3, 0.8, 1.8, 0x5a4a3a); tub.position.y = 0.75; cart.add(tub);
    const ore = mesh(new THREE.DodecahedronGeometry(0.55, 0), 0x8a8e96, { flatShading: true }); ore.position.y = 1.15; ore.scale.set(1, 0.5, 1.4); cart.add(ore);
    for (const sx of [-0.7, 0.7]) for (const sz of [-0.55, 0.55]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.12, 10), new THREE.MeshStandardMaterial({ color: 0x2e2e32 }));
      wheel.rotation.z = Math.PI / 2; wheel.position.set(sx, 0.28, sz); cart.add(wheel);
    }
    scene.add(cart); addCollider({ x: cart.position.x, z: cart.position.z, r: 1.1 });
    // a warning board on a post by the road
    const post = box(0.2, 2.2, 0.2, 0x5a4028); post.position.set(X + 15, heightAt(X + 15, Z + 4) + 1.1, Z + 4); scene.add(post);
    const board = box(0.12, 0.9, 1.6, 0x8a6a48); board.position.set(X + 15, heightAt(X + 15, Z + 4) + 1.9, Z + 4); scene.add(board);
    addCollider({ x: X + 15, z: Z + 4, r: 0.4 });
  },
  /**
   * Morwen's mark: a ring of leaning standing stones round her sigil cut into the frozen ground, rime growing on
   * everything, and a flat stone in the middle where she left a note (a lore page in treasure.json).
   */
  rimemark(p, rng) {
    const y = heightAt(p.x, p.z);
    sigil(p.x, y, p.z, 3.2);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rng() * 0.3, x = p.x + Math.cos(a) * 5.4, z = p.z + Math.sin(a) * 5.4, h = 2.6 + rng() * 1.6;
      const st = mesh(new THREE.BoxGeometry(0.9, h, 0.6), 0x6c7178, { flatShading: true });
      st.position.set(x, heightAt(x, z) + h / 2 - 0.2, z); st.rotation.set((rng() - 0.5) * 0.25, -a, (rng() - 0.5) * 0.25); scene.add(st);
      addCollider({ x, z, r: 0.6 });
      rime(x, z, heightAt(x, z) + h - 0.4, 0.9, rng);
    }
    const altar = box(1.6, 0.7, 1.1, 0x7a8088); altar.position.set(p.x, y + 0.35, p.z); scene.add(altar);
    addCollider({ x: p.x, z: p.z, r: 0.9 });
    for (let i = 0; i < 4; i++) rime(p.x + (rng() - 0.5) * 9, p.z + (rng() - 0.5) * 9, y, 0.8 + rng() * 0.6, rng);
  },
  /**
   * The Rime Spire: Morwen's tower of ice on the high fell north-east of the temple, tall enough to see from Hearthold.
   * Stacked, tapering prisms of glassy ice round a dark core, a cold light at the top, shards ringing the foot, and a
   * door on the south side (room "spire" in interiors.ts; its upper floors are "spirestair" and "spirecrown").
   */
  spire(p, rng) {
    const y = heightAt(p.x, p.z);
    const ice = new THREE.MeshStandardMaterial({ color: 0xbfe6f6, emissive: 0x3a7a9a, emissiveIntensity: 0.4, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.88, flatShading: true });
    const core = new THREE.MeshStandardMaterial({ color: 0x1e2c3a, emissive: 0x0c2a3a, emissiveIntensity: 0.6, roughness: 0.2, flatShading: true });
    const base = mesh(new THREE.CylinderGeometry(13, 14.5, 1.2, 8), 0x2a3a4a, { flatShading: true }); base.position.set(p.x, y + 0.2, p.z); scene.add(base);
    // the tower: a dark core, wrapped in leaning blades of ice that narrow to a point
    let h0 = 0;
    for (const [rad, h] of [[8, 12], [6.5, 11], [5, 10], [3.6, 9], [2.2, 8]] as const) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.85, rad, h, 6), core); c.position.set(p.x, y + h0 + h / 2, p.z); c.rotation.y = h0 * 0.07; scene.add(c);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + h0 * 0.11, bl = h * (1.05 + rng() * 0.3);
        const b = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.38, bl, 5), ice);
        b.position.set(p.x + Math.cos(a) * rad * 0.95, y + h0 + bl * 0.45, p.z + Math.sin(a) * rad * 0.95);
        b.rotation.set(Math.sin(a) * 0.14, rng() * 3, -Math.cos(a) * 0.14); scene.add(b);
      }
      h0 += h * 0.92;
    }
    const tip = new THREE.Mesh(new THREE.ConeGeometry(1.4, 9, 6), ice); tip.position.set(p.x, y + h0 + 4, p.z); scene.add(tip);
    const beacon = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 0), new THREE.MeshBasicMaterial({ color: 0x9fe8ff }));
    beacon.position.set(p.x, y + h0 + 1, p.z); scene.add(beacon);
    flickers.push({ flame: beacon, base: 0 });
    addCollider({ x: p.x, z: p.z, r: 8.6, cam: true });
    for (let a = 0; a < Math.PI * 2; a += 0.5) if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) > 0.4) addCollider({ x: p.x + Math.cos(a) * 8.2, z: p.z + Math.sin(a) * 8.2, r: 1.6, cam: true });
    // shards round the foot, the sigil before the door, and the door itself: a dark arch on the south side
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rng() * 0.2; if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.5) continue;
      const d = 12 + rng() * 5, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d, sz = 1.4 + rng() * 1.6;
      rime(x, z, heightAt(x, z), sz, rng); addCollider({ x, z, r: sz * 0.5 });
    }
    sigil(p.x, y + 0.5, p.z + 13, 3);
    const door = box(3.2, 4.4, 0.6, 0x060a10); door.position.set(p.x, y + 2.6, p.z + 8.3); scene.add(door);
    for (const s2 of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.ConeGeometry(0.7, 7, 5), ice); post.position.set(p.x + s2 * 2.3, y + 3.4, p.z + 8.6); post.rotation.z = -s2 * 0.12; scene.add(post);
    }
    setDoor('spire', p.x, p.z + 10.6, 0);
  },
  /** The hunters' lodge: a cabin with a fire, drying racks hung with pelts, antlers over the door and a woodpile. */
  hunters(p, rng) {
    const X = p.x, Z = p.z;
    building('building_home_A_blue', X - 2, Z - 9, 0);
    campfire(X + 1, Z + 2, true);
    for (const [dx, dz, rot] of [[7, -2, 0.3], [-8, 2, -0.4]] as const) {
      const g = new THREE.Group(); g.position.set(X + dx, heightAt(X + dx, Z + dz), Z + dz); g.rotation.y = rot;
      for (const s of [-1, 1]) { const post = box(0.2, 2.4, 0.2, 0x5a4028); post.position.set(s * 1.6, 1.2, 0); g.add(post); }
      const bar = box(3.6, 0.15, 0.15, 0x5a4028); bar.position.y = 2.3; g.add(bar);
      for (let i = 0; i < 3; i++) {
        const pelt = box(0.8, 1.1 + rng() * 0.3, 0.06, [0x8a6a4a, 0xd8d4cc, 0x6e5a48][i]); pelt.position.set(-1.1 + i * 1.1, 1.65, 0); pelt.rotation.z = (rng() - 0.5) * 0.1; g.add(pelt);
      }
      scene.add(g); addCollider({ x: X + dx, z: Z + dz, r: 1.2 });
    }
    // antlers on a post by the door
    const post = box(0.25, 2.8, 0.25, 0x5a4028); post.position.set(X + 3, heightAt(X + 3, Z - 4) + 1.4, Z - 4); scene.add(post);
    for (const s of [-1, 1]) {
      const beam = box(0.08, 0.08, 1.0, 0xe8dcc0); beam.position.set(X + 3 + s * 0.35, post.position.y + 1.6, Z - 4); beam.rotation.set(0.6, 0, s * 0.8); scene.add(beam);
    }
    addCollider({ x: X + 3, z: Z - 4, r: 0.3 });
    for (const [dx, dz] of [[-9, -6], [-9.5, -4.5]]) place('resource_lumber', X + dx, Z + dz, rng() * 6, 4, 0.7, 0);
    place('crate_A_big', X + 6, Z - 6, 0.3, 3.8, 0.7, 0);
    place('barrel', X + 7.2, Z - 5, 0, 3.8, 0.7, 0);
    place('resource_lumber', X - 1.5, Z + 5.5, 0, 3.5, 0.6, 0);
  },
  /** Ridge Watch: an old watch post on the ridge, long abandoned, looking south over the land. */
  watchpost(p, rng) {
    building('building_tower_A_blue', p.x - 2, p.z - 3, 0.3, 6);
    building('building_destroyed', p.x + 7, p.z + 4, 2.6);
    campfire(p.x - 4, p.z + 5, false);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rng() * 0.2, d = 11 + rng() * 2;
      if (i % 4 === 0) continue; // gaps where the wall fell
      place('fence_stone_straight', p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, Math.PI / 2 - a, 5, 1, 0.3);
    }
    place('weaponrack', p.x + 2, p.z - 7, 0.2, 6, 0.5, 0);
    place('flag_blue', p.x + 4, p.z - 1, 0, 6, 0, 0); addCollider({ x: p.x + 4, z: p.z - 1, r: 0.3 });
    rime(p.x + 3, p.z + 3, heightAt(p.x + 3, p.z + 3), 1.4, rng);
  },
  /**
   * Weirford: a fishing hamlet on the north bank of the Ashwater. Cottages around a small green, a jetty out into the
   * river, boats pulled up on the shore, fish drying on racks, and the weir of stakes across the shallows it is named for.
   */
  hamlet(p, rng) {
    const X = p.x, Z = p.z;
    const home = (name: string, dx: number, dz: number) => { const x = X + dx, z = Z + dz; building(name, x, z, facing(x, z, X, Z), 7); };
    home('building_home_A_green', -13, -6);
    home('building_home_B_green', 0, -15);
    home('building_home_A_red', 12, -10);
    home('building_home_B_blue', -15, 7);
    place('building_well_green', X - 3, Z - 3, 0.4, 5, 0.7, 0.1, true);
    campfire(X + 4, Z + 1, true);
    for (const [dx, dz] of [[2.4, -0.6], [5.6, -0.2]]) place('stool', X + dx, Z + dz, rng() * 6, 3, 0, 0);
    // fish drying on racks
    for (const [dx, dz, rot] of [[-7, 5, 0.2], [-9, 10, -0.3], [9, 3, 1.4]] as const) {
      const g = new THREE.Group(); g.position.set(X + dx, heightAt(X + dx, Z + dz), Z + dz); g.rotation.y = rot;
      for (const sd of [-1, 1]) { const post = box(0.16, 2.0, 0.16, 0x5a4028); post.position.set(sd * 1.5, 1.0, 0); g.add(post); }
      const bar = box(3.3, 0.12, 0.12, 0x5a4028); bar.position.y = 1.9; g.add(bar);
      for (let i = 0; i < 5; i++) {
        const fish = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.6, 5), new THREE.MeshStandardMaterial({ color: [0x9aa6a0, 0xb8b0a0, 0x8a9890][i % 3], roughness: 0.6, flatShading: true }));
        fish.position.set(-1.2 + i * 0.6, 1.55, 0); fish.rotation.x = Math.PI; g.add(fish);
      }
      scene.add(g); addCollider({ x: X + dx, z: Z + dz, r: 1.0 });
    }
    // the jetty runs south from the green out over the water; the weir is a line of stakes across the shallows to the east
    const jx = X + 3, jz0 = Z + 13, jz1 = Z + 25, jy = 0.25;
    for (let z = jz0; z <= jz1; z += 1.1) {
      const plank = box(2.6, 0.12, 1.0, rng() < 0.5 ? 0x7a5a3a : 0x6e5034); plank.position.set(jx, Math.max(heightAt(jx, z) + 0.06, jy), z); scene.add(plank);
    }
    for (let z = jz0 + 2; z <= jz1; z += 3.3) for (const sd of [-1, 1]) {
      const post = box(0.22, 3, 0.22, 0x4a3422); post.position.set(jx + sd * 1.3, jy - 1.2, z); scene.add(post);
    }
    for (let i = 0; i < 16; i++) {
      const x = X + 9 + i * 1.6, z = Z + 18 + Math.sin(i * 0.8) * 0.8;
      const stake = box(0.16, 2.4, 0.16, 0x4e3a26); stake.position.set(x, -1.0 + rng() * 0.25, z); stake.rotation.z = (rng() - 0.5) * 0.15; scene.add(stake);
    }
    // boats: two pulled up on the shore, one tied to the jetty
    const boat = (x: number, z: number, rot: number, y: number) => {
      const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rot;
      const hull = mesh(new THREE.CylinderGeometry(0.85, 0.55, 3.6, 8, 1, false, Math.PI, Math.PI), 0x6a4a30, { flatShading: true });
      hull.rotation.set(Math.PI / 2, 0, 0); hull.scale.set(1, 1, 0.75); hull.position.y = 0.45; g.add(hull);
      const seat = box(1.4, 0.08, 0.35, 0x8a6a48); seat.position.set(0, 0.4, 0.2); g.add(seat);
      scene.add(g);
    };
    boat(X - 4, Z + 14, 0.4, heightAt(X - 4, Z + 14) - 0.05);
    boat(X - 8, Z + 16, -0.3, heightAt(X - 8, Z + 16) - 0.05);
    boat(jx + 2.6, jz1 - 2, 0.05, -1.4);
    addCollider({ x: X - 4, z: Z + 14, r: 1.2 }); addCollider({ x: X - 8, z: Z + 16, r: 1.2 });
    // nets, barrels, crates
    for (const [dx, dz] of [[6, 12], [-1, 10]]) { const net = box(2.2, 0.04, 1.6, 0x3e4a44); net.position.set(X + dx, heightAt(X + dx, Z + dz) + 0.05, Z + dz); net.rotation.y = rng() * 3; scene.add(net); }
    place('barrel', X + 6, Z + 7, 0, 3.8, 0.7, 0);
    place('barrel', X + 7, Z + 8.2, 0.4, 3.8, 0.7, 0);
    place('crate_A_big', X - 10, Z - 1, 0.3, 3.8, 0.7, 0);
    place('bucket_water', X + 1.5, Z + 12, 0, 4, 0, 0);
    place('sack', X + 13, Z - 3, 0.6, 3.8, 0.6, 0);
    for (let i = 0; i < 4; i++) place('fence_wood_straight', X - 20 + i * 0.5, Z - 6 + i * 4.6, 1.5, 5, 1, 0.05);
    place('flag_green', X + 9, Z - 2, 0, 7, 0, 0); addCollider({ x: X + 9, z: Z - 2, r: 0.3 });
  },
  /** The Old Mill on the north bank: a mill house gone to ruin, its water wheel still turning in the current. */
  watermill(p) {
    const X = p.x, Z = p.z;
    building('building_home_B_red', X, Z - 1, Math.PI, 7);
    building('building_destroyed', X - 9, Z - 3, 0.7, 5);
    // the wheel: an axle along x out of the mill's south wall, paddles dipping into the river
    const wheel = new THREE.Group(); wheel.position.set(X + 1.5, 0.8, Z + 9.5);
    const wood = new THREE.MeshStandardMaterial({ color: 0x6a4a2e, roughness: 0.85, flatShading: true });
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 2.2, 8).rotateZ(Math.PI / 2), wood); wheel.add(axle);
    for (const sx of [-0.7, 0.7]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(3, 0.14, 5, 16).rotateY(Math.PI / 2), wood); rim.position.x = sx; wheel.add(rim);
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2, paddle = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.9, 0.12), wood);
      paddle.position.set(0, Math.cos(a) * 3, Math.sin(a) * 3); paddle.rotation.x = -a; wheel.add(paddle);
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3, 0.12), wood); spoke.position.set(0, Math.cos(a) * 1.5, Math.sin(a) * 1.5); spoke.rotation.x = -a; wheel.add(spoke);
    }
    scene.add(wheel); spinners.push({ o: wheel, speed: -0.35 });
    for (const sx of [-1.4, 1.4]) { const post = box(0.4, 3.2, 0.4, 0x4a3422); post.position.set(X + 1.5 + sx, 0.4, Z + 9.5); scene.add(post); }
    addCollider({ x: X + 1.5, z: Z + 8, r: 1.6 });
    // millstones, sacks of old grain gone to seed, a broken fence
    for (const [dx, dz, tilt] of [[5, 2, 1.4], [6.4, 4.5, 0]] as const) {
      const st = mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.35, 14), 0x8a8780, { flatShading: true });
      st.position.set(X + dx, heightAt(X + dx, Z + dz) + (tilt ? 0.9 : 0.18), Z + dz); st.rotation.z = tilt; scene.add(st);
      addCollider({ x: X + dx, z: Z + dz, r: 1.0 });
    }
    place('sack', X - 4, Z + 4, 0.3, 4, 0.6, 0);
    place('sack', X - 5, Z + 5.2, 1.2, 4, 0.6, 0);
    place('wheelbarrow', X + 6, Z - 5, 2.2, 4, 0.7, 0);
    for (let i = 0; i < 3; i++) place('fence_wood_straight', X - 7 + i * 3.4, Z - 8, 0.05 * i, 5, 1, 0.05);
  },
  /**
   * The Sunken Chapel: an old church sunk into a marshy hollow in the eastern hills, tilting, with still pools and
   * reeds around it, leaning gravestones and a cold green light in its door. Its crypt is the dungeon `chapel`.
   */
  chapel(p, rng) {
    const X = p.x, Z = p.z;
    const rot = facing(X, Z, PLACES.shardfall.x, PLACES.shardfall.z), sx = Math.sin(rot), sz = Math.cos(rot);
    const at = (d: number, side: number) => [X + sx * d + sz * side, Z + sz * d - sx * side] as const;
    const church = place('building_church_green', X, Z, rot, 9.5, 0.8, 1.4, true);
    church.rotation.z = 0.05; church.rotation.x = -0.03;
    const front = (propSize('building_church_green').z / 2) * 9.5;
    { const [x, z] = at(front + 1.4, 0); setDoor('chapel', x, z, rot); }
    // the doorway light: cold and green
    { const [x, z] = at(front, 0); const l = new THREE.PointLight(0x6fe8c0, 12, 14, 1.6); l.position.set(x, heightAt(x, z) + 1.6, z); scene.add(l); }
    // still pools, lilies and reeds
    const water = new THREE.MeshStandardMaterial({ color: 0x3e6a5e, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.85 });
    for (const [d, side, r] of [[4, -10, 3.2], [-6, -9, 2.6], [-9, 6, 3.6], [6, 10, 2.8], [12, -5, 2]] as const) {
      const [x, z] = at(d, side), pool = new THREE.Mesh(new THREE.CircleGeometry(r, 16).rotateX(-Math.PI / 2), water);
      pool.position.set(x, heightAt(x, z) + 0.05, z); scene.add(pool);
      for (let i = 0; i < 3; i++) place('waterlily_A', x + (rng() - 0.5) * r, z + (rng() - 0.5) * r, rng() * 6, 4, 0, -0.07);
      for (let i = 0; i < 4; i++) { const a = rng() * 6.28; place('waterplant_A', x + Math.cos(a) * r, z + Math.sin(a) * r, rng() * 6, 5, 0, 0); }
    }
    // a churchyard of leaning stones
    for (let i = 0; i < 12; i++) {
      const [x, z] = at(4 + (i % 4) * 2.6, (i < 6 ? -1 : 1) * (5 + Math.floor((i % 6) / 4) * 2.4 + rng()));
      const g = box(0.7, 1.1 + rng() * 0.4, 0.2, 0x7e8078); g.position.set(x, heightAt(x, z) + 0.4, z); g.rotation.set((rng() - 0.5) * 0.4, rot + (rng() - 0.5) * 0.3, (rng() - 0.5) * 0.4); scene.add(g);
      addCollider({ x, z, r: 0.45 });
    }
    for (let i = 0; i < 9; i++) {
      const a = rot + 0.6 + (i / 9) * (Math.PI * 2 - 1.2), d = 16 + rng() * 2;
      if (i % 3 === 1) continue;
      place('fence_stone_straight', X + Math.sin(a) * d, Z + Math.cos(a) * d, a + Math.PI / 2, 5, 1, 0.4);
    }
    { const [x, z] = at(11, 3); place('torch_lit', x, z, rot, 1, 0, 0); }
  },
  /**
   * Grisel's hut: a crooked cottage deep in the Gloomwood marsh (its inside is the room `hut`). Outside: her cauldron
   * on a fire with a green glow, herbs drying on racks, bone charms on poles, a fenced patch of glowing mushrooms.
   */
  witchhut(p, rng) {
    const X = p.x, Z = p.z;
    const hx = X + 1, hz = Z - 3, rot = facing(hx, hz, X - 16, Z + 6);
    const hut = building('building_home_A_green', hx, hz, rot, 6.5);
    hut.rotation.z = 0.04;
    const front = (propSize('building_home_A_green').z / 2) * 6.5 + 1.4;
    setDoor('hut', hx + Math.sin(rot) * front, hz + Math.cos(rot) * front, rot);
    // the cauldron, bubbling on a low fire
    const cx = X - 6, cz = Z + 5, cy = heightAt(cx, cz);
    const pot = new THREE.Group(); pot.position.set(cx, cy, cz); scene.add(pot);
    for (let i = 0; i < 3; i++) { const l = box(0.16, 0.16, 1.4, 0x3a2818); l.position.y = 0.12; l.rotation.y = i * 1.05; pot.add(l); }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.7, 6), new THREE.MeshBasicMaterial({ color: 0xffa23a })); flame.position.y = 0.4; pot.add(flame);
    const bowl = mesh(new THREE.SphereGeometry(0.95, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0x23211f, { side: THREE.DoubleSide });
    bowl.position.y = 1.35; pot.add(bowl);
    const rim = mesh(new THREE.TorusGeometry(0.95, 0.08, 6, 18).rotateX(Math.PI / 2), 0x1c1a18); rim.position.y = 1.35; pot.add(rim);
    const brew = new THREE.Mesh(new THREE.CircleGeometry(0.88, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8aff5a }));
    brew.position.y = 1.22; pot.add(brew);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2, leg = box(0.12, 0.9, 0.12, 0x1c1a18);
      leg.position.set(Math.cos(a) * 0.75, 0.45, Math.sin(a) * 0.75); pot.add(leg);
    }
    const light = new THREE.PointLight(0x8aff5a, 16, 16, 1.6); light.position.y = 2.2; pot.add(light);
    flickers.push({ flame, light, base: 16 });
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 4), new THREE.MeshBasicMaterial({ color: 0xc8ff9a, transparent: true, opacity: 0.8 }));
      scene.add(b); bubbles.push({ m: b, x: cx + (rng() - 0.5) * 1.1, z: cz + (rng() - 0.5) * 1.1, y: cy + 1.25, t0: rng() * 3 });
    }
    addCollider({ x: cx, z: cz, r: 1.2 });
    // herbs drying on racks
    for (const [dx, dz, r] of [[7, 6, 0.4], [9, -1, 1.6]] as const) {
      const g = new THREE.Group(); g.position.set(X + dx, heightAt(X + dx, Z + dz), Z + dz); g.rotation.y = r;
      for (const sd of [-1, 1]) { const post = box(0.14, 2.1, 0.14, 0x4a3422); post.position.set(sd * 1.4, 1.05, 0); g.add(post); }
      const bar = box(3.1, 0.1, 0.1, 0x4a3422); bar.position.y = 2.0; g.add(bar);
      for (let i = 0; i < 6; i++) {
        const bunch = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.6, 5), new THREE.MeshStandardMaterial({ color: [0x5a7a3a, 0x7a5a8a, 0x8a7a3a][i % 3], roughness: 0.9, flatShading: true }));
        bunch.position.set(-1.25 + i * 0.5, 1.62, 0); g.add(bunch);
      }
      scene.add(g); addCollider({ x: X + dx, z: Z + dz, r: 1.0 });
    }
    // bone charms on poles around the clearing, little green lights in bottles
    for (let i = 0; i < 6; i++) {
      const a = rng() * 6.28, d = 13 + rng() * 4, x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      if (Math.hypot(x - (X - 16), z - (Z + 6)) < 6) continue;
      charm(x, z, rng);
    }
    // the mushroom patch behind a crooked fence
    const gx = X + 8, gz = Z + 10;
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2, d = 4.2;
      const post = box(0.12, 1.1 + rng() * 0.5, 0.12, 0x4a3a2a); post.position.set(gx + Math.cos(a) * d, heightAt(gx + Math.cos(a) * d, gz + Math.sin(a) * d) + 0.5, gz + Math.sin(a) * d);
      post.rotation.set((rng() - 0.5) * 0.3, 0, (rng() - 0.5) * 0.3); scene.add(post);
      if (i % 3 !== 0) { const rail = box(0.08, 0.08, 2.9, 0x5a4a3a); rail.position.set(gx + Math.cos(a + 0.35) * d, post.position.y + 0.2, gz + Math.sin(a + 0.35) * d); rail.rotation.y = -a - 0.35; scene.add(rail); }
    }
    for (let i = 0; i < 9; i++) { const a = rng() * 6.28, d = rng() * 3; mushroom(gx + Math.cos(a) * d, gz + Math.sin(a) * d, 0.35 + rng() * 0.35, i % 3 ? 0x9a6bff : 0x6fe0c0, rng); }
    addCollider({ x: gx, z: gz, r: 3.6 });
    // marsh pools with reeds
    const water = new THREE.MeshStandardMaterial({ color: 0x2e4a3e, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.85 });
    for (const [dx, dz, r] of [[-12, -8, 3], [12, -10, 2.4], [-3, 14, 2.2]] as const) {
      const x = X + dx, z = Z + dz, pool = new THREE.Mesh(new THREE.CircleGeometry(r, 14).rotateX(-Math.PI / 2), water);
      pool.position.set(x, heightAt(x, z) + 0.05, z); scene.add(pool);
      for (let i = 0; i < 4; i++) { const a = rng() * 6.28; place('waterplant_A', x + Math.cos(a) * r, z + Math.sin(a) * r, rng() * 6, 5, 0, 0); }
      place('waterlily_A', x, z, rng() * 6, 4, 0, -0.07);
    }
    place('barrel', hx - 4, hz + 2, 0.3, 3.8, 0.6, 0);
    place('sack', hx + 4.5, hz + 3, 0.9, 3.8, 0.6, 0);
    place('bucket_water', cx + 1.8, cz - 1.2, 0, 4, 0, 0);
    place('resource_lumber', X - 9, Z - 4, 1.2, 4, 0.6, 0);
  },
  /**
   * The Hollow Oak: a giant dead oak on a rise west of the Gloomwood lake, its roots gripping the hill, webs strung
   * between its bare branches and cocoons hanging from them. A split in its trunk leads down into the Rootdeep.
   */
  deadoak(p, rng) {
    const X = p.x, Z = p.z, y = heightAt(X, Z);
    const rot = facing(X, Z, X + 9, Z - 14), sx = Math.sin(rot), sz = Math.cos(rot);
    const bark = 0x3a322c;
    const trunk = mesh(new THREE.CylinderGeometry(3.6, 6.2, 24, 11, 3), bark, { flatShading: true });
    trunk.position.set(X, y + 11, Z); trunk.rotation.set(0.03, 0, -0.04); scene.add(trunk);
    addCollider({ x: X, z: Z, r: 6, cam: true });
    // roots spreading over the ground
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rng() * 0.3;
      if (Math.abs(Math.atan2(Math.sin(a - (Math.PI / 2 - rot)), Math.cos(a - (Math.PI / 2 - rot)))) < 0.4) continue; // keep the door clear
      const len = 9 + rng() * 5, root = mesh(new THREE.CylinderGeometry(0.5, 1.6, len, 6), bark, { flatShading: true });
      const mx = X + Math.cos(a) * (4 + len / 2 * 0.8), mz = Z + Math.sin(a) * (4 + len / 2 * 0.8);
      root.position.set(mx, heightAt(mx, mz) + 0.5, mz);
      root.rotation.set(0, -a, Math.PI / 2 - 0.22); scene.add(root);
      for (let t = 0.3; t < 1; t += 0.35) addCollider({ x: X + Math.cos(a) * (4 + len * t * 0.8), z: Z + Math.sin(a) * (4 + len * t * 0.8), r: 1.1 });
    }
    // bare branches, each with a fork
    const tips: THREE.Vector3[] = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + rng() * 0.5, up = 0.5 + rng() * 0.5, len = 9 + rng() * 5, h = y + 15 + rng() * 8;
      const dir = new THREE.Vector3(Math.cos(a) * Math.cos(up), Math.sin(up), Math.sin(a) * Math.cos(up));
      const base = new THREE.Vector3(X + Math.cos(a) * 2.5, h, Z + Math.sin(a) * 2.5);
      const tip = limb(base, dir, len, 1.1, bark);
      tips.push(tip);
      const fork = dir.clone().add(new THREE.Vector3((rng() - 0.5), 0.6, (rng() - 0.5))).normalize();
      tips.push(limb(base.clone().lerp(tip, 0.6), fork, len * 0.55, 0.5, bark));
    }
    tips.push(limb(new THREE.Vector3(X, y + 22.5, Z), new THREE.Vector3(0.15, 1, -0.1).normalize(), 7, 1.6, bark));
    // webs strung between branches, and from the low branches down to the roots
    for (let i = 0; i < tips.length - 2; i += 2) witheredParts.push(web(tips[i], tips[i + 2], new THREE.Vector3(X, y + 18, Z)));
    for (const k of [0, 4, 8]) { const t = tips[k]; witheredParts.push(web(t, new THREE.Vector3(t.x * 0.7 + X * 0.3, heightAt(t.x, t.z) + 1, t.z * 0.7 + Z * 0.3), new THREE.Vector3(X, y + 6, Z))); }
    // cocoons hanging from the branches
    for (let i = 0; i < 8; i++) {
      const t = tips[Math.floor(rng() * tips.length)], base = new THREE.Vector3(X, y + 16, Z).lerp(t, 0.5 + rng() * 0.4);
      witheredParts.push(...cocoon(base.x, base.y - 2.5 - rng() * 3, base.z, base.y, rng));
    }
    // its leaves, hidden until the wood is healed: green clumps at every branch tip and round the crown
    for (const t of tips) for (let k = 0; k < 2; k++) {
      const leaf = mesh(new THREE.IcosahedronGeometry(2 + rng() * 1.6, 0), k ? 0x4e7e34 : 0x6a9a3e, { flatShading: true });
      leaf.position.set(t.x + (rng() - 0.5) * 2.5, t.y + (rng() - 0.3) * 1.5, t.z + (rng() - 0.5) * 2.5); leaf.scale.y = 0.75; leaf.rotation.set(rng() * 3, rng() * 3, 0);
      leaf.visible = false; scene.add(leaf); healedParts.push(leaf);
    }
    // the split in the trunk: a dark doorway with a faint violet glow inside
    const dx = X + sx * 5.4, dz = Z + sz * 5.4;
    const hole = new THREE.Mesh(new THREE.CircleGeometry(1.6, 14), new THREE.MeshBasicMaterial({ color: 0x0a0610 }));
    hole.scale.set(1, 1.8, 1); hole.position.set(dx, y + 2.3, dz); hole.rotation.y = rot; scene.add(hole);
    const lip = mesh(new THREE.TorusGeometry(1.7, 0.35, 5, 14), bark, { flatShading: true });
    lip.scale.set(1, 1.8, 1); lip.position.copy(hole.position); lip.rotation.y = rot; scene.add(lip);
    // a faint violet haze inside (no light of its own: lights cost frame time everywhere)
    const haze = new THREE.Mesh(new THREE.CircleGeometry(1.2, 12), new THREE.MeshBasicMaterial({ color: 0x5a2a8a, transparent: true, opacity: 0.55 }));
    haze.scale.set(1, 1.7, 1); haze.position.set(dx + sx * 0.05, y + 2.2, dz + sz * 0.05); haze.rotation.y = rot; scene.add(haze);
    setDoor('rootdeep', dx + sx * 2, dz + sz * 2, rot);
    // bones and old gear of those who went in, eggs in the roots
    for (let i = 0; i < 10; i++) {
      const a = rng() * 6.28, d = 8 + rng() * 9, bx = X + Math.cos(a) * d, bz = Z + Math.sin(a) * d;
      const bone = mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.7, 5), 0xd8d0bc); bone.position.set(bx, heightAt(bx, bz) + 0.06, bz); bone.rotation.set(Math.PI / 2, rng() * 3, 0); scene.add(bone);
    }
    { const a = rot + 1.2; place('skeleton_shield', X + Math.sin(a) * 9, Z + Math.cos(a) * 9, rng() * 6, 1, 0, 0); }
    for (const [a, d] of [[rot - 1.0, 7.5], [rot + 2.4, 8], [rot + 3.6, 7]]) eggs(X + Math.sin(a) * d, Z + Math.cos(a) * d, rng);
  },
  /** Wisplight Glade: a hidden ring of giant glowing mushrooms round a still pool, where wisps drift. No road leads here. */
  glade(p, rng) {
    const X = p.x, Z = p.z, y = heightAt(X, Z);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(4.2, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9fe8ff, emissive: 0x2a8aa0, emissiveIntensity: 0.7, roughness: 0.05 }));
    pool.position.set(X, y + 0.05, Z); scene.add(pool);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2, s = mesh(new THREE.DodecahedronGeometry(0.45, 0), 0x6a7270, { flatShading: true });
      s.position.set(X + Math.cos(a) * 4.6, y + 0.1, Z + Math.sin(a) * 4.6); s.scale.set(1, 0.5, 0.8); s.rotation.y = a; scene.add(s);
    }
    addCollider({ x: X, z: Z, r: 4 });
    // a standing stone on the north side, a pale rune glowing on it
    const st = mesh(new THREE.BoxGeometry(1.2, 3.4, 0.6), 0x6e7472, { flatShading: true }); st.position.set(X, y + 1.6, Z - 6.5); st.rotation.set(0.05, 0.2, -0.04); scene.add(st);
    const rune = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.05, 5, 16), new THREE.MeshBasicMaterial({ color: 0x9ff0ff })); rune.position.set(X + 0.06, y + 2.2, Z - 6.18); rune.rotation.y = 0.2; scene.add(rune);
    addCollider({ x: X, z: Z - 6.5, r: 0.9 });
    // the ring of giant mushrooms
    const hues = [0x6fe0c0, 0x9a6bff, 0x6fb4ff, 0xc07bff];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rng() * 0.2, d = 10 + rng() * 2;
      mushroom(X + Math.cos(a) * d, Z + Math.sin(a) * d, 2.2 + rng() * 1.6, hues[i % 4], rng, true);
    }
    for (let i = 0; i < 26; i++) {
      const a = rng() * 6.28, d = 5.5 + rng() * 12;
      mushroom(X + Math.cos(a) * d, Z + Math.sin(a) * d, 0.3 + rng() * 0.5, hues[i % 4], rng);
    }
    // wisps drifting over the pool
    for (let i = 0; i < 7; i++) {
      const w = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), new THREE.MeshBasicMaterial({ color: 0xd8fbff }));
      scene.add(w); wisps.push({ m: w, x: X, z: Z, y: y + 1.6, r: 2 + rng() * 6, t0: rng() * 10, sp: 0.2 + rng() * 0.25 });
    }
  },
  /**
   * Thornfield: the Fernhold woodcutters' camp, left in a hurry. A ring of cut stumps round one enormous stump, amber
   * sap still weeping from the cuts, a wrecked cabin, a fallen tent, a felled trunk across the clearing, a cold fire pit
   * and axes left where they were dropped. The trees they felled got up and walked (spawns.json).
   */
  thornfield(p, rng) {
    const X = p.x, Z = p.z, y = heightAt(X, Z);
    const BARK = 0x4e3c2e, CUT = 0xb89870, RING = 0x8a6a48;
    const sap = new THREE.MeshStandardMaterial({ color: 0xffb040, emissive: 0xff8a20, emissiveIntensity: 1.1, roughness: 0.3 });
    /** A cut stump: bark sides, a pale cut face with rings, sometimes sap weeping from it. */
    const stump = (x: number, z: number, r: number, h: number, weeping: boolean) => {
      const g = new THREE.Group(); g.position.set(x, heightAt(x, z) - 0.05, z); g.rotation.y = rng() * 6;
      const side = mesh(new THREE.CylinderGeometry(r, r * 1.25, h, 9), BARK, { flatShading: true }); side.position.y = h / 2; g.add(side);
      const top = mesh(new THREE.CircleGeometry(r * 0.94, 12).rotateX(-Math.PI / 2), CUT); top.position.y = h + 0.01; g.add(top);
      for (const k of [0.35, 0.65]) { const ring = mesh(new THREE.RingGeometry(r * k, r * k + 0.04 * r, 14).rotateX(-Math.PI / 2), RING); ring.position.y = h + 0.02; g.add(ring); }
      if (weeping) for (let i = 0; i < 3; i++) {
        const a = rng() * 6.28, drip = new THREE.Mesh(new THREE.CapsuleGeometry(0.06 * r + 0.03, h * 0.5, 3, 6), sap);
        drip.position.set(Math.cos(a) * r * 1.02, h * 0.68, Math.sin(a) * r * 1.02); g.add(drip);
      }
      scene.add(g); addCollider({ x, z, r: r * 1.15 });
      return g;
    };
    /** A woodcutter's axe: stuck in a stump top, or lying in the grass. */
    const axe = (g: THREE.Object3D, px: number, py: number, pz: number, lean: number, yaw: number) => {
      const a = new THREE.Group(); a.position.set(px, py, pz); a.rotation.set(lean, yaw, 0); g.add(a);
      const handle = box(0.07, 1.0, 0.07, 0x7a5a38); handle.position.y = 0.5; a.add(handle);
      const head = box(0.06, 0.24, 0.36, 0x8a8e94); head.position.set(0, 0.06, 0.12); a.add(head);
    };
    // the great stump in the middle, as wide as a cart, sap pooling round its roots
    const big = stump(X, Z, 3.2, 1.6, true);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + rng() * 0.3, len = 3 + rng() * 2;
      const root = mesh(new THREE.CylinderGeometry(0.25, 0.75, len, 6), BARK, { flatShading: true });
      root.position.set(Math.cos(a) * (3 + len * 0.35), 0.25, Math.sin(a) * (3 + len * 0.35)); root.rotation.set(0, -a, Math.PI / 2 - 0.25); big.add(root);
    }
    const pool = new THREE.Mesh(new THREE.CircleGeometry(1.3, 12).rotateX(-Math.PI / 2), sap);
    pool.position.set(X + 3.6, heightAt(X + 3.6, Z + 1.5) + 0.04, Z + 1.5); pool.scale.set(1.3, 1, 0.7); scene.add(pool);
    axe(big, 0.8, 1.55, -0.6, 0.35, 0.6);
    // the ring of stumps: where the walking trees stood up
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rng() * 0.25, d = 8 + rng() * 5;
      const r = 0.45 + rng() * 0.4, g = stump(X + Math.cos(a) * d, Z + Math.sin(a) * d, r, 0.45 + rng() * 0.6, i % 3 === 0);
      if (i % 4 === 1) axe(g, 0.1, 0.9, 0, 0.3, rng() * 6);
    }
    // a wrecked cabin and a fallen tent
    building('building_destroyed', X - 13, Z - 10, 0.6, 6);
    { const t = place('tent', X + 11, Z - 11, 2.4, 6, 0.6, 0); t.rotation.z = 0.35; t.position.y -= 0.6; }
    // a cold fire pit, a pot knocked over
    { const fx = X - 5, fz = Z + 8, g = new THREE.Group(); g.position.set(fx, heightAt(fx, fz), fz);
      for (let i = 0; i < 7; i++) { const st = box(0.35, 0.25, 0.3, 0x6a665e), a = (i / 7) * Math.PI * 2; st.position.set(Math.cos(a) * 0.85, 0.1, Math.sin(a) * 0.85); st.rotation.y = a; g.add(st); }
      for (let i = 0; i < 3; i++) { const l = box(0.18, 0.18, 1.2, 0x1e1612); l.position.y = 0.1; l.rotation.y = i * 1.1; g.add(l); }
      const pot = mesh(new THREE.SphereGeometry(0.4, 8, 6), 0x2e2e30); pot.scale.set(1, 0.8, 1); pot.position.set(1.4, 0.3, 0.4); pot.rotation.z = 1.3; g.add(pot);
      scene.add(g); addCollider({ x: fx, z: fz, r: 1 }); }
    // a huge felled trunk lying across the east side, its crown long rotted away
    { const a = 0.35, len = 16, cx = X + 15, cz = Z + 5, trunk = mesh(new THREE.CylinderGeometry(0.9, 1.25, len, 9), BARK, { flatShading: true });
      trunk.position.set(cx, heightAt(cx, cz) + 0.9, cz); trunk.rotation.set(0, a, Math.PI / 2); scene.add(trunk);
      const end = mesh(new THREE.CircleGeometry(1.2, 12), CUT); end.position.set(cx - Math.cos(a) * len / 2 - 0.02, trunk.position.y, cz + Math.sin(a) * len / 2); end.rotation.y = -Math.PI / 2 + a; scene.add(end);
      for (let t = -0.45; t <= 0.46; t += 0.15) addCollider({ x: cx + Math.cos(a) * len * t, z: cz - Math.sin(a) * len * t, r: 1.2 }); }
    // stacked logs, a sawhorse with a log on it, a chopping block
    for (const [dx, dz, r] of [[-15, 3, 0.2], [-16, 6, 1.1], [6, -14, 2.5]]) place('resource_lumber', X + dx, Z + dz, r, 4.5, 0.7, 0);
    { const sx = X - 9, sz = Z - 3, g = new THREE.Group(); g.position.set(sx, heightAt(sx, sz), sz); g.rotation.y = 0.9;
      for (const e of [-0.9, 0.9]) for (const s of [-1, 1]) { const leg = box(0.1, 1.1, 0.1, 0x6a4a2e); leg.position.set(e, 0.5, s * 0.25); leg.rotation.x = -s * 0.35; g.add(leg); }
      const log = mesh(new THREE.CylinderGeometry(0.32, 0.32, 3, 8), BARK, { flatShading: true }); log.rotation.z = Math.PI / 2; log.position.y = 1.15; g.add(log);
      scene.add(g); addCollider({ x: sx, z: sz, r: 1.2 }); }
    // an old warning, scratched on a board by the road in
    { const wx = X - 14, wz = Z + 12, g = new THREE.Group(); g.position.set(wx, heightAt(wx, wz), wz); g.rotation.y = facing(wx, wz, X - 30, Z + 6);
      const post = box(0.16, 2, 0.16, 0x5a4028); post.position.y = 1; g.add(post);
      const board = box(1.2, 0.6, 0.06, 0x8a6a48); board.position.set(0, 1.7, 0.1); board.rotation.z = -0.12; g.add(board);
      for (let i = 0; i < 3; i++) { const sc = box(0.8 - i * 0.15, 0.04, 0.02, 0x3a2a1a); sc.position.set(-0.05, 1.85 - i * 0.14, 0.14); sc.rotation.z = -0.12; g.add(sc); }
      scene.add(g); addCollider({ x: wx, z: wz, r: 0.25 }); }
    // amber sap glistening in the grass, and the odd bone
    for (let i = 0; i < 8; i++) {
      const a = rng() * 6.28, d = 5 + rng() * 11, px = X + Math.cos(a) * d, pz = Z + Math.sin(a) * d;
      const drop = new THREE.Mesh(new THREE.CircleGeometry(0.3 + rng() * 0.35, 8).rotateX(-Math.PI / 2), sap); drop.position.set(px, heightAt(px, pz) + 0.03, pz); scene.add(drop);
    }
    void y;
  },
  /**
   * The Cinder camp: the imps' warren in the western Gloomwood. A scorched clearing with glowing cracks, a great ember
   * pit in the middle, crude huts of charred poles, burnt trees, horned totems, and on the north side the hoard: a heap
   * of embers and things stolen from the Hollow Shrine, with a throne of charred logs behind it.
   */
  cindercamp(p, rng) {
    const X = p.x, Z = p.z, y = heightAt(X, Z);
    const CHAR = 0x1c1715, ASH = 0x2b2522;
    const coal = new THREE.MeshStandardMaterial({ color: 0xff6a1a, emissive: 0xff4a0a, emissiveIntensity: 1.3, roughness: 0.6, flatShading: true });
    const coldCoal = new THREE.MeshStandardMaterial({ color: 0x8ac8ff, emissive: 0x3a7aff, emissiveIntensity: 1.1, roughness: 0.6, flatShading: true });
    const crack = new THREE.MeshBasicMaterial({ color: 0xff7a2a });
    // scorched ground, cracked with glowing seams
    const ground = mesh(new THREE.CircleGeometry(15.5, 28).rotateX(-Math.PI / 2), ASH); ground.position.set(X, y + 0.03, Z); ground.castShadow = false; scene.add(ground);
    for (let i = 0; i < 16; i++) {
      const a = rng() * 6.28, d = 3.5 + rng() * 10, cx = X + Math.cos(a) * d, cz = Z + Math.sin(a) * d;
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.02, 1 + rng() * 2.2), crack);
      c.position.set(cx, heightAt(cx, cz) + 0.06, cz); c.rotation.y = rng() * 3; scene.add(c);
    }
    // the ember pit: a ring of blackened stones round a mound of live coals
    FIRES.push({ x: X, z: Z });
    { const g = new THREE.Group(); g.position.set(X, y, Z);
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * Math.PI * 2, s = mesh(new THREE.DodecahedronGeometry(0.5, 0), 0x2a2420, { flatShading: true });
        s.position.set(Math.cos(a) * 2.5, 0.2, Math.sin(a) * 2.5); s.scale.set(1, 0.7, 0.8); s.rotation.y = a; g.add(s);
      }
      for (let i = 0; i < 14; i++) {
        const a = rng() * 6.28, d = rng() * 1.8, c = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28 + rng() * 0.22, 0), coal);
        c.position.set(Math.cos(a) * d, 0.15 + (1.8 - d) * 0.2, Math.sin(a) * d); c.rotation.set(rng() * 3, rng() * 3, 0); g.add(c);
      }
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.4, 7), new THREE.MeshBasicMaterial({ color: 0xff7a2a })); flame.position.y = 1.4; g.add(flame);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.5, 7), new THREE.MeshBasicMaterial({ color: 0xffd070 })); inner.position.y = 1.0; g.add(inner);
      const light = new THREE.PointLight(0xff7a30, 36, 24, 1.6); light.position.y = 2.4; g.add(light);
      flickers.push({ flame, light, base: 36 });
      scene.add(g); addCollider({ x: X, z: Z, r: 2.6 });
      for (let i = 0; i < 5; i++) { const m = smoke(); steam.push({ x: X + (rng() - 0.5), z: Z + (rng() - 0.5), y: y + 2.2, t0: i * 0.8, s: 1.4 + rng() * 0.6, m }); }
    }
    // the hoard on the north side: a heap of embers and stolen shrine things, and a throne of charred logs
    const HX = X + 1, HZ = Z - 10.5, hy = heightAt(HX, HZ);
    { const heap = mesh(new THREE.SphereGeometry(2.4, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), ASH); heap.scale.set(1, 0.45, 0.8); heap.position.set(HX, hy, HZ); scene.add(heap);
      for (let i = 0; i < 26; i++) {
        const a = rng() * 6.28, d = rng() * 2.2, ex = Math.cos(a) * d, ez = Math.sin(a) * d * 0.8;
        const top = 1.05 * Math.sqrt(Math.max(0, 1 - (d / 2.4) ** 2));
        const e = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16 + rng() * 0.16, 0), i % 6 === 0 ? coldCoal : coal);
        e.position.set(HX + ex, hy + top + 0.05, HZ + ez); e.rotation.set(rng() * 3, rng() * 3, 0); scene.add(e);
      }
      // gold coins spilled round it
      for (let i = 0; i < 18; i++) {
        const a = rng() * 6.28, d = 2.2 + rng() * 1.4, cx = HX + Math.cos(a) * d, cz = HZ + Math.sin(a) * d * 0.8;
        const coin = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 8), 0xe8b84a, { metalness: 0.6, roughness: 0.35 });
        coin.position.set(cx, heightAt(cx, cz) + 0.05, cz); coin.rotation.set(rng() * 0.6, 0, rng() * 0.6); scene.add(coin);
      }
      // two stone fire-bowls from the shrine, one tipped over, and a bronze bell on its side
      const bowl = (bx: number, bz: number, tip: number) => {
        const b = mesh(new THREE.CylinderGeometry(0.9, 0.5, 0.5, 8), 0x3a3842); b.position.set(bx, heightAt(bx, bz) + 0.3, bz); b.rotation.z = tip; scene.add(b);
        addCollider({ x: bx, z: bz, r: 0.8 });
      };
      bowl(HX - 3.6, HZ + 0.8, 0); bowl(HX + 3.4, HZ - 0.6, 1.2);
      const bell = mesh(new THREE.CylinderGeometry(0.28, 0.6, 0.9, 10, 1, true), 0xb07a3a, { metalness: 0.7, roughness: 0.35, side: THREE.DoubleSide });
      bell.position.set(HX - 2.2, hy + 0.45, HZ + 2.3); bell.rotation.set(Math.PI / 2 - 0.2, 0.7, 0); scene.add(bell);
      addCollider({ x: HX, z: HZ, r: 2.3 });
      // the throne behind the heap: charred logs lashed together, a horned skull on top
      const tx = HX, tz = HZ - 3.6, ty = heightAt(tx, tz), t = new THREE.Group(); t.position.set(tx, ty, tz);
      const seat = box(2.2, 0.9, 1.4, CHAR); seat.position.y = 0.45; t.add(seat);
      for (let i = 0; i < 5; i++) { const l = mesh(new THREE.CylinderGeometry(0.2, 0.24, 3 + (i % 2) * 0.8, 6), CHAR, { flatShading: true }); l.position.set(-1 + i * 0.5, 1.6 + (i % 2) * 0.4, -0.6); l.rotation.z = (i - 2) * 0.08; t.add(l); }
      t.add(hornedSkull(0, 3.7, -0.5, 1.4, coal));
      scene.add(t); addCollider({ x: tx, z: tz, r: 1.4 });
    }
    // crude huts of charred poles and patched hide
    const hide = new THREE.MeshStandardMaterial({ color: 0x4a3426, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
    for (const a of [1.3, 2.3, 3.4, 4.3]) {
      const hx = X + Math.cos(a) * 10.5, hz = Z + Math.sin(a) * 10.5, g = new THREE.Group(); g.position.set(hx, heightAt(hx, hz), hz); g.rotation.y = -a + Math.PI / 2;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3, 7, 1, true), hide); cone.position.y = 1.5; cone.castShadow = true; g.add(cone);
      for (let i = 0; i < 5; i++) { const pole = box(0.08, 3.9, 0.08, CHAR), b = (i / 5) * Math.PI * 2; pole.position.set(Math.cos(b) * 1, 1.9, Math.sin(b) * 1); pole.rotation.set(Math.sin(b) * -0.45, 0, Math.cos(b) * 0.45); g.add(pole); }
      const door = new THREE.Mesh(new THREE.CircleGeometry(0.55, 10), new THREE.MeshBasicMaterial({ color: 0x0a0605 })); door.scale.y = 1.4; door.position.set(0, 0.7, -1.62); door.rotation.set(-0.5, Math.PI, 0); g.add(door);
      scene.add(g); addCollider({ x: hx, z: hz, r: 1.8 });
    }
    // burnt trees round the edge, bare and black
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3 + rng() * 0.3, d = 14 + rng() * 4, bx = X + Math.cos(a) * d, bz = Z + Math.sin(a) * d, by = heightAt(bx, bz);
      if (Math.abs(Math.sin(a)) < 0.35 && Math.cos(a) > 0) continue; // keep the east way in open
      const h = 6 + rng() * 4, trunk = mesh(new THREE.CylinderGeometry(0.25, 0.55, h, 6), CHAR, { flatShading: true });
      trunk.position.set(bx, by + h / 2, bz); trunk.rotation.set((rng() - 0.5) * 0.12, 0, (rng() - 0.5) * 0.12); scene.add(trunk);
      for (let k = 0; k < 3; k++) {
        const b = rng() * 6.28, dir = new THREE.Vector3(Math.cos(b), 0.5 + rng() * 0.6, Math.sin(b)).normalize();
        limb(new THREE.Vector3(bx, by + h * (0.5 + k * 0.15), bz), dir, 1.8 + rng() * 1.8, 0.22, CHAR);
      }
      addCollider({ x: bx, z: bz, r: 0.6 });
    }
    // horned totems with ember eyes, warning the way in
    for (const [dx, dz] of [[13, -3], [13, 4], [-6, 12]]) { const tx = X + dx, tz = Z + dz, g = new THREE.Group(); g.position.set(tx, heightAt(tx, tz), tz); g.rotation.y = facing(tx, tz, X + 30, Z);
      const pole = box(0.18, 3, 0.18, CHAR); pole.position.y = 1.5; g.add(pole);
      g.add(hornedSkull(0, 3.15, 0, 1, coal)); scene.add(g); addCollider({ x: tx, z: tz, r: 0.35 }); }
    // a spiked fence with gaps to walk through
    for (let i = 0; i < 14; i++) {
      if (i % 7 === 0 || i === 3) continue;
      const a = (i / 14) * Math.PI * 2 + 0.2, x = X + Math.cos(a) * 16.5, z = Z + Math.sin(a) * 16.5;
      const s = mesh(new THREE.ConeGeometry(0.22, 2.2, 5), CHAR); s.position.set(x, heightAt(x, z) + 0.9, z); s.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3); scene.add(s);
    }
    place('barrel', X - 6, Z + 5, 0.4, 3.8, 0.6, 0); place('sack', X + 6, Z - 6, 1.4, 3.8, 0.6, 0); place('crate_open', X - 7, Z - 5, 0.8, 3.8, 0.6, 0);
  },
  /**
   * Pilgrims' Rest, east of the Hollow Shrine: the ruin of the hostel where pilgrims slept before the last walk to the
   * shrine, their graveyard beside it, an old bell-frame and stepping stones toward the shrine. Brother Odo camps here.
   */
  pilgrimrest(p, rng) {
    const X = p.x, Z = p.z;
    const STONE = 0x77737a, DARK = 0x5a5660, WOOD = 0x4a3826;
    // the hostel: a long ruin of broken stone walls, its door facing south toward the graves
    const RX = X + 2, RZ = Z - 5, W = 11, D = 7;
    const wall = (x0: number, z0: number, x1: number, z1: number, gapFrom = -1, gapTo = -1) => {
      const len = Math.hypot(x1 - x0, z1 - z0), n = Math.round(len / 1.1);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n; if (t > gapFrom && t < gapTo) continue;
        const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, h = 0.8 + rng() * 2.4 * (0.5 + 0.5 * Math.sin(t * 7 + x0));
        const b = box(len / n + 0.04, h, 0.6, rng() < 0.5 ? STONE : DARK); b.position.set(x, heightAt(x, z) + h / 2 - 0.1, z); b.rotation.y = -Math.atan2(z1 - z0, x1 - x0); scene.add(b);
        addCollider({ x, z, r: 0.55, cam: h > 1.6 });
      }
    };
    wall(RX - W / 2, RZ - D / 2, RX + W / 2, RZ - D / 2);
    wall(RX - W / 2, RZ + D / 2, RX + W / 2, RZ + D / 2, 0.36, 0.56);
    wall(RX - W / 2, RZ - D / 2, RX - W / 2, RZ + D / 2);
    wall(RX + W / 2, RZ - D / 2, RX + W / 2, RZ + D / 2, 0.55, 0.85);
    // a floor of worn flagstones, two roof beams still leaning in, a heap of fallen stone in one corner
    { const f = box(W - 0.4, 0.1, D - 0.4, 0x5e5a56); f.position.set(RX, heightAt(RX, RZ) + 0.02, RZ); f.castShadow = false; scene.add(f); }
    for (const [dx, r] of [[-2, 0.55], [2.5, -0.5]]) { const beam = box(0.3, 0.3, D + 1, WOOD); beam.position.set(RX + dx, heightAt(RX, RZ) + 2.1, RZ); beam.rotation.x = r; scene.add(beam); }
    for (let i = 0; i < 9; i++) { const s = mesh(new THREE.DodecahedronGeometry(0.4 + rng() * 0.3, 0), DARK, { flatShading: true }); s.position.set(RX + W / 2 - 1.3 + (rng() - 0.5) * 1.6, heightAt(RX, RZ) + 0.25 + rng() * 0.3, RZ - D / 2 + 1.3 + (rng() - 0.5) * 1.6); scene.add(s); }
    addCollider({ x: RX + W / 2 - 1.3, z: RZ - D / 2 + 1.3, r: 1.1 });
    // Odo's corner: a bedroll, a little table with a candle and books
    { const bed = box(0.9, 0.15, 2, 0x6a5a48); bed.position.set(RX - W / 2 + 1.2, heightAt(RX, RZ) + 0.12, RZ - 1); scene.add(bed);
      const tx = RX - 2.6, tz = RZ - D / 2 + 1.1, ty = heightAt(tx, tz), table = box(1.6, 0.8, 0.8, WOOD); table.position.set(tx, ty + 0.4, tz); scene.add(table);
      for (let i = 0; i < 3; i++) { const b = box(0.32, 0.08, 0.45, [0x7a2a2a, 0x2a4a6a, 0x5a4a2a][i]); b.position.set(tx - 0.4 + i * 0.05, ty + 0.85 + i * 0.08, tz); b.rotation.y = i * 0.3; scene.add(b); }
      candle(tx + 0.5, ty + 0.8, tz);
      addCollider({ x: tx, z: tz, r: 0.8 }); }
    // his campfire by the door, warm and small
    campfire(RX - 2.5, RZ + D / 2 + 3, true);
    // the graveyard: rows of small headstones, some leaning, a few with candles still left on them
    const GX = X + 3, GZ = Z + 7;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
      if (rng() < 0.15) continue;
      const sx = GX - 6 + c * 3 + (rng() - 0.5) * 0.4, sz = GZ + r * 2.8 + (rng() - 0.5) * 0.4, sy = heightAt(sx, sz);
      const g = new THREE.Group(); g.position.set(sx, sy, sz); g.rotation.set((rng() - 0.5) * 0.3, (rng() - 0.5) * 0.3, (rng() - 0.5) * 0.25);
      const col = rng() < 0.5 ? STONE : DARK, slab = box(0.7, 0.9, 0.18, col); slab.position.y = 0.4; g.add(slab);
      const top = mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.18, 10, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2), col);
      top.position.y = 0.85; g.add(top);
      const mound = mesh(new THREE.SphereGeometry(0.6, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), 0x3e4a32); mound.scale.set(0.9, 0.3, 1.8); mound.position.set(0, -0.02, 1.1); g.add(mound);
      scene.add(g); addCollider({ x: sx, z: sz, r: 0.4 });
      if (rng() < 0.35) candle(sx + 0.45, sy, sz + 0.25);
    }
    // an ember bowl on a plinth at the head of the graves, cold since the shrine went dark
    { const bx = GX - 9.5, bz = GZ + 2.8, by = heightAt(bx, bz);
      const pl = box(0.8, 1.1, 0.8, STONE); pl.position.set(bx, by + 0.55, bz); scene.add(pl);
      const bowl = mesh(new THREE.CylinderGeometry(0.6, 0.35, 0.35, 8), 0x3a3842); bowl.position.set(bx, by + 1.28, bz); scene.add(bowl);
      const ash = mesh(new THREE.CircleGeometry(0.52, 10).rotateX(-Math.PI / 2), 0x3a3634); ash.position.set(bx, by + 1.42, bz); scene.add(ash);
      graveFire = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 7), new THREE.MeshBasicMaterial({ color: 0xffc060 })); graveFire.position.set(bx, by + 1.85, bz); graveFire.visible = false; scene.add(graveFire); flickers.push({ flame: graveFire, base: 0 });
      addCollider({ x: bx, z: bz, r: 0.6 }); }
    // the bell-frame: pilgrims rang it when they arrived. The bell is gone.
    { const fx = X - 8, fz = Z - 2, g = new THREE.Group(); g.position.set(fx, heightAt(fx, fz), fz); g.rotation.y = 0.3;
      for (const s of [-1, 1]) { const post = box(0.25, 3.2, 0.25, WOOD); post.position.set(s * 1.1, 1.6, 0); g.add(post); }
      const bar = box(2.7, 0.25, 0.3, WOOD); bar.position.y = 3.2; g.add(bar);
      const rope = box(0.04, 0.9, 0.04, 0x8a7a5a); rope.position.set(0, 2.65, 0); g.add(rope);
      scene.add(g); addCollider({ x: fx - 1.05, z: fz + 0.3, r: 0.3 }); addCollider({ x: fx + 1.05, z: fz - 0.3, r: 0.3 }); }
    // stepping stones toward the shrine
    for (let i = 0; i < 7; i++) {
      const sx = X - 11 - i * 2.1, sz = Z + 1.5 + i * 0.5 + (rng() - 0.5) * 0.5;
      const s = mesh(new THREE.CylinderGeometry(0.55 + rng() * 0.2, 0.6, 0.15, 8), 0x6c6870); s.position.set(sx, heightAt(sx, sz) + 0.02, sz); s.rotation.y = rng(); s.castShadow = false; scene.add(s);
    }
    // a few dead trees
    for (const [dx, dz] of [[12, -9], [-7, -11], [13, 12], [-12, 10]]) {
      const bx = X + dx, bz = Z + dz, by = heightAt(bx, bz), h = 5 + rng() * 3;
      const trunk = mesh(new THREE.CylinderGeometry(0.2, 0.45, h, 6), 0x3a322c, { flatShading: true }); trunk.position.set(bx, by + h / 2, bz); scene.add(trunk);
      for (let k = 0; k < 3; k++) { const b = rng() * 6.28; limb(new THREE.Vector3(bx, by + h * (0.55 + k * 0.12), bz), new THREE.Vector3(Math.cos(b), 0.6 + rng() * 0.5, Math.sin(b)).normalize(), 1.5 + rng() * 1.5, 0.18, 0x3a322c); }
      addCollider({ x: bx, z: bz, r: 0.5 });
    }
  },
};

const spinners: { o: THREE.Object3D; speed: number }[] = [];
/** Bubbles rising out of Grisel's cauldron, and wisps circling the glade (updateStructures moves them). */
const bubbles: { m: THREE.Mesh; x: number; z: number; y: number; t0: number }[] = [];
const wisps: { m: THREE.Mesh; x: number; z: number; y: number; r: number; t0: number; sp: number }[] = [];

/** Osric's woodyard behind Fernhold's west houses: a chopping block with an axe in it, a sawhorse, logs and a cart of planks. */
function woodyard(X: number, Z: number, rng: () => number): void {
  const block = mesh(new THREE.CylinderGeometry(0.5, 0.58, 0.7, 9), 0x6a4e36, { flatShading: true }); block.position.set(X + 1.5, heightAt(X + 1.5, Z + 2) + 0.35, Z + 2); scene.add(block);
  const handle = box(0.07, 0.9, 0.07, 0x7a5a38); handle.position.set(X + 1.5, block.position.y + 0.75, Z + 2); handle.rotation.z = 0.4; scene.add(handle);
  const head = box(0.3, 0.22, 0.06, 0x8a8e94); head.position.set(X + 1.35, block.position.y + 0.38, Z + 2); head.rotation.z = 0.4; scene.add(head);
  addCollider({ x: X + 1.5, z: Z + 2, r: 0.6 });
  for (let i = 0; i < 6; i++) { const ch = box(0.2, 0.06, 0.12, 0xc8a878); ch.position.set(X + 1 + rng() * 1.6, heightAt(X, Z) + 0.03, Z + 1.2 + rng() * 1.8); ch.rotation.y = rng() * 6; scene.add(ch); }
  place('resource_lumber', X - 2.5, Z - 3, 0.3, 4.5, 0.7, 0);
  place('resource_lumber', X - 3, Z + 3.5, 1.4, 4.5, 0.7, 0);
  place('pallet', X + 1, Z - 4.5, 0.2, 3.8, 0.6, 0);
  const g = new THREE.Group(); g.position.set(X - 1, heightAt(X - 1, Z), Z); g.rotation.y = Math.PI / 2;
  for (const e of [-0.9, 0.9]) for (const s of [-1, 1]) { const leg = box(0.1, 1.1, 0.1, 0x6a4a2e); leg.position.set(e, 0.5, s * 0.25); leg.rotation.x = -s * 0.35; g.add(leg); }
  const log = mesh(new THREE.CylinderGeometry(0.3, 0.3, 2.6, 8), 0x5a4636, { flatShading: true }); log.rotation.z = Math.PI / 2; log.position.y = 1.12; g.add(log);
  scene.add(g); addCollider({ x: X - 1, z: Z, r: 1.1 });
}

/** A mushroom at (x, z): a pale stem and a glowing cap; `big` ones (giant, in the glade) block the way. */
const capGeo = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
const capMats = new Map<number, THREE.Material>();
function mushroom(x: number, z: number, s: number, color: number, rng: () => number, big = false): void {
  const y = heightAt(x, z), h = s * (1.4 + rng() * 0.6);
  const stem = mesh(new THREE.CylinderGeometry(0.16 * s, 0.24 * s, h, 7), 0xd8d2c0, { flatShading: true });
  stem.position.set(x, y + h / 2, z); stem.rotation.set((rng() - 0.5) * 0.2, 0, (rng() - 0.5) * 0.2); scene.add(stem);
  let m = capMats.get(color);
  if (!m) capMats.set(color, (m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.85, roughness: 0.5, flatShading: true })));
  const cap = new THREE.Mesh(capGeo, m); cap.scale.set(0.75 * s, 0.4 * s, 0.75 * s); cap.position.set(stem.position.x, y + h - 0.05 * s, z); scene.add(cap);
  if (big) addCollider({ x, z, r: 0.3 * s + 0.2 });
}

/** A bone charm on a pole: a skull, crossed sticks and a bottle with a green light in it. */
function charm(x: number, z: number, rng: () => number): void {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = rng() * 6;
  const pole = box(0.14, 2.6, 0.14, 0x4a3a2a); pole.position.y = 1.3; pole.rotation.z = (rng() - 0.5) * 0.15; g.add(pole);
  for (const s of [-1, 1]) { const stick = box(0.06, 0.06, 1.1, 0x5a4a38); stick.position.y = 2.2; stick.rotation.set(s * 0.7, 0, 0); g.add(stick); }
  const skull = mesh(new THREE.IcosahedronGeometry(0.22, 1), 0xe0d8c4, { flatShading: true }); skull.scale.set(1, 1.1, 1.2); skull.position.y = 2.75; g.add(skull);
  const bottle = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 5), new THREE.MeshBasicMaterial({ color: 0x9aff6a })); bottle.position.set(0.25, 1.8, 0); g.add(bottle);
  scene.add(g); addCollider({ x, z, r: 0.3 });
}

/** A heavy branch from `base` along `dir`, tapering; returns its tip. */
function limb(base: THREE.Vector3, dir: THREE.Vector3, len: number, r: number, color: number): THREE.Vector3 {
  const geo = new THREE.CylinderGeometry(r * 0.35, r, len, 6).translate(0, len / 2, 0);
  const m = mesh(geo, color, { flatShading: true });
  m.position.copy(base); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); scene.add(m);
  return base.clone().addScaledVector(dir, len);
}

/** A web stretched across the triangle a, b, c (a sheet facing away from c's side). */
function web(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  const mid = a.clone().add(b).multiplyScalar(0.5).lerp(c, 0.35);
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...a.toArray(), ...b.toArray(), ...mid.toArray(), ...a.clone().lerp(c, 0.55).toArray(), ...b.clone().lerp(c, 0.55).toArray()], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 0.5, 0.15, 0.85, 0.85, 0.85], 2));
  geo.setIndex([0, 2, 1, 0, 3, 2, 1, 2, 4, 3, 4, 2]);
  const m = new THREE.Mesh(geo, webMat()); scene.add(m);
  return m;
}

/** A silk cocoon hanging on a thread from height `top`. */
function cocoon(x: number, y: number, z: number, top: number, rng: () => number): THREE.Object3D[] {
  const c = mesh(new THREE.SphereGeometry(0.5, 8, 6), 0xe4e0d4, { flatShading: true });
  c.scale.set(0.8, 1.6 + rng() * 0.5, 0.8); c.position.set(x, y, z); c.rotation.z = (rng() - 0.5) * 0.3; scene.add(c);
  const thread = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, top - y, 3), new THREE.MeshBasicMaterial({ color: 0xe8e8f0 }));
  thread.position.set(x, (top + y) / 2, z); scene.add(thread);
  return [c, thread];
}

/** A clutch of pale spider eggs in the roots, faintly glowing. */
let _eggMat: THREE.Material | null = null;
function eggs(x: number, z: number, rng: () => number): void {
  const m = _eggMat ??= new THREE.MeshStandardMaterial({ color: 0xe8e4f0, emissive: 0x7a5aa0, emissiveIntensity: 0.35, roughness: 0.4 });
  const y = heightAt(x, z);
  for (let i = 0; i < 7; i++) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.3 + rng() * 0.12, 8, 6), m);
    e.position.set(x + (rng() - 0.5) * 1.4, y + 0.25, z + (rng() - 0.5) * 1.4); e.scale.y = 1.2; scene.add(e);
  }
  addCollider({ x, z, r: 0.9 });
}

/** Dark smoke for the Cinder camp's ember pit (animated with the springs' steam). */
function smoke(): THREE.Mesh {
  const m = new THREE.Mesh(steamGeo, new THREE.MeshBasicMaterial({ color: 0x3a3532, transparent: true, opacity: 0.15, depthWrite: false }));
  scene.add(m); return m;
}

/** A horned skull with glowing ember eyes, for the imps' totems and throne. */
function hornedSkull(x: number, y: number, z: number, s: number, eyes: THREE.Material): THREE.Group {
  const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(s);
  const skull = mesh(new THREE.IcosahedronGeometry(0.26, 1), 0xd8ccb4, { flatShading: true }); skull.scale.set(1, 0.95, 1.25); g.add(skull);
  for (const sd of [-1, 1]) {
    const horn = mesh(new THREE.ConeGeometry(0.08, 0.55, 5), 0x2a2420); horn.position.set(sd * 0.24, 0.24, -0.05); horn.rotation.z = -sd * 0.7; g.add(horn);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 4), eyes); eye.position.set(sd * 0.1, 0.03, 0.27); g.add(eye);
  }
  return g;
}

/** A small candle with a steady flame (no light of its own). */
const candleFlame = new THREE.MeshBasicMaterial({ color: 0xffd27a });
function candle(x: number, y: number, z: number): void {
  const c = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.22, 6), 0xece4d0); c.position.set(x, y + 0.11, z); scene.add(c);
  const f = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.1, 5), candleFlame); f.position.set(x, y + 0.28, z); scene.add(f);
}


export function buildStructures(): void {
  const rng = mulberry32(4242);
  for (const p of Object.values(PLACES)) {
    const b = BUILDERS[p.kind];
    if (!b) throw new Error(`places.json: no builder for kind "${p.kind}"`);
    b(p, rng);
  }
  finishFestive();
}

const GOLD = new THREE.Color(0xffb347), COLD = new THREE.Color(0x6fb4ff);
export function updateStructures(time: number): void {
  updateStolenFire();
  for (const sp of spinners) sp.o.rotation.x = time * sp.speed;
  for (const b of bubbles) {
    const k = ((time * 0.6 + b.t0) % 1);
    b.m.position.set(b.x, b.y + k * 0.5, b.z); b.m.scale.setScalar(0.4 + k * 0.9); (b.m.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - k);
  }
  for (const w of wisps) {
    const a = time * w.sp + w.t0;
    w.m.position.set(w.x + Math.cos(a) * w.r, w.y + Math.sin(time * 0.9 + w.t0) * 0.6, w.z + Math.sin(a * 1.3) * w.r);
  }
  for (const f of shrineFires) {
    const lit = state.killedUniques.includes(f.unique);
    if (lit === f.lit) continue;
    f.lit = lit;
    for (const m of f.mats) m.color.copy(lit ? GOLD : COLD);
    for (const l of f.lights) l.color.copy(lit ? GOLD : COLD);
  }
  for (const st of steam) {
    const k = ((time + st.t0) % 4) / 4; // 0..1 over a puff's life
    st.m.position.set(st.x + Math.sin(time * 0.7 + st.t0) * k * 0.8, st.y + k * 4.5, st.z);
    st.m.scale.setScalar(st.s * (0.4 + k * 1.1));
    (st.m.material as THREE.MeshBasicMaterial).opacity = 0.16 * Math.sin(k * Math.PI);
  }
  const healed = state.quests.heart_of_the_wood?.status === 'done';
  if (healed !== woodHealed) {
    woodHealed = healed;
    for (const o of healedParts) o.visible = healed;
    for (const o of witheredParts) o.visible = !healed;
    if (graveFire) graveFire.visible = healed;
  }
  if (northFire && !northFire.lit && state.quests.the_north_fire?.status === 'done') {
    const f = northFire; f.lit = true;
    f.crust.visible = false; f.flame.visible = true;
    FIRES.push({ x: f.x, z: f.z });
    flickers.push({ flame: f.flame, light: f.light, base: 45 });
  }
  for (const f of flickers) {
    const s = 1 + Math.sin(time * 13) * 0.08 + Math.sin(time * 7.3) * 0.06;
    f.flame.scale.set(s, s * (1 + Math.sin(time * 9) * 0.1), s);
    if (f.light) f.light.intensity = f.base * s;
  }
}
