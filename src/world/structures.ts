import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { box, mesh } from '../engine/materials';
import { prop, propSize } from '../engine/assets';
import { scene } from '../engine/renderer';
import { PLACES } from '../data';
import type { PlaceDef } from '../data/types';
import { addCollider } from './collision';
import { heightAt } from './terrain';
import { setDoor } from './interiors';
import { state } from '../game/state';

/** Hand-placed buildings and landmarks. Each place kind in places.json has a builder here. */

interface Flicker { flame: THREE.Object3D; light?: THREE.PointLight; base: number }
/** Blue shrine fires that turn gold once the boss there is dead. */
interface ShrineFire { unique: string; mats: THREE.MeshBasicMaterial[]; lights: THREE.PointLight[]; lit: boolean }
const shrineFires: ShrineFire[] = [];
const flickers: Flicker[] = [];

function campfire(x: number, z: number, withLight: boolean) {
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
  },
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
};

export function buildStructures(): void {
  const rng = mulberry32(4242);
  for (const p of Object.values(PLACES)) {
    const b = BUILDERS[p.kind];
    if (!b) throw new Error(`places.json: no builder for kind "${p.kind}"`);
    b(p, rng);
  }
}

const GOLD = new THREE.Color(0xffb347), COLD = new THREE.Color(0x6fb4ff);
export function updateStructures(time: number): void {
  for (const f of shrineFires) {
    const lit = state.killedUniques.includes(f.unique);
    if (lit === f.lit) continue;
    f.lit = lit;
    for (const m of f.mats) m.color.copy(lit ? GOLD : COLD);
    for (const l of f.lights) l.color.copy(lit ? GOLD : COLD);
  }
  for (const f of flickers) {
    const s = 1 + Math.sin(time * 13) * 0.08 + Math.sin(time * 7.3) * 0.06;
    f.flame.scale.set(s, s * (1 + Math.sin(time * 9) * 0.1), s);
    if (f.light) f.light.intensity = f.base * s;
  }
}
