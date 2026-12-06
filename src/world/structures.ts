import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { box, mesh } from '../engine/materials';
import { prop, propSize } from '../engine/assets';
import { scene } from '../engine/renderer';
import { PLACES } from '../data';
import type { PlaceDef } from '../data/types';
import { addCollider } from './collision';
import { heightAt } from './terrain';

/** Hand-placed buildings and landmarks. Each place kind in places.json has a builder here. */

interface Flicker { flame: THREE.Object3D; light?: THREE.PointLight; base: number }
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
    const sz = propSize(name);
    addCollider({ x, z, r: (Math.max(sz.x, sz.z) / 2) * scale * collide, cam });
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

const BUILDERS: Record<string, (p: PlaceDef, rng: () => number) => void> = {
  village(p, rng) {
    const X = p.x, Z = p.z;
    const ring: [string, number, number][] = [
      ['building_home_A_red', -15, -10], ['building_home_B_red', 15, -11], ['building_home_A_blue', -16, 12],
      ['building_blacksmith_red', 16, 13], ['building_tavern_blue', 0, -20],
    ];
    for (const [name, dx, dz] of ring) building(name, X + dx, Z + dz, facing(X + dx, Z + dz, X, Z));
    building('building_market_red', X - 4, Z + 19, facing(X - 4, Z + 19, X, Z), 6.5);
    building('building_windmill_red', X + 34, Z - 26, facing(X + 34, Z - 26, X, Z));
    place('building_well_blue', X + 8, Z - 3, 0.6, 3.2);
    campfire(X, Z, true);
    // clutter by the houses
    const bits = ['barrel', 'crate_A_big', 'crate_B_small', 'sack', 'bucket_water', 'wheelbarrow', 'resource_lumber'];
    for (const [, dx, dz] of ring) {
      for (let k = 0; k < 3; k++) {
        const a = Math.atan2(dz, dx) + (rng() - 0.5) * 1.6, d = Math.hypot(dx, dz) - 5.5 - rng() * 1.5;
        const x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
        place(bits[Math.floor(rng() * bits.length)], x, z, rng() * 6.28, 3.8, 0.6, 0);
      }
    }
    // fences along the paths out of the village
    for (const a of [Math.PI / 4, -Math.PI / 4, 2.4, -2.4]) {
      for (const side of [-1, 1]) for (let k = 0; k < 3; k++) {
        const d = 24 + k * 6.8, px = -Math.sin(a) * 3.6 * side, pz = Math.cos(a) * 3.6 * side;
        const x = X + Math.cos(a) * d + px, z = Z + Math.sin(a) * d + pz;
        place('fence_wood_straight', x, z, Math.PI / 2 - a, 6, 0, 0.05);
      }
    }
    // a ring of trees around the village, with gaps for paths
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + (rng() - 0.5) * 0.2, d = 32 + rng() * 10;
      const dir = Math.atan2(Math.sin(a), Math.cos(a));
      if ([Math.PI / 4, -Math.PI / 4, 2.4, -2.4].some(g => Math.abs(dir - g) < 0.3)) continue;
      const x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      if (Math.hypot(x - X - 34, z - Z + 26) < 8) continue; // windmill
      tree(x, z, 0.9 + rng() * 0.4, rng);
    }
  },
  goblinCamp(p, rng) {
    campfire(p.x, p.z, false);
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + 0.4, x = p.x + Math.cos(a) * 7, z = p.z + Math.sin(a) * 7;
      place('tent', x, z, facing(x, z, p.x, p.z), 7, 0.6, 0);
      place('flag_red', x + Math.cos(a) * 2.6, z + Math.sin(a) * 2.6, rng() * 6.28, 7, 0, 0);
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

export function updateStructures(time: number): void {
  for (const f of flickers) {
    const s = 1 + Math.sin(time * 13) * 0.08 + Math.sin(time * 7.3) * 0.06;
    f.flame.scale.set(s, s * (1 + Math.sin(time * 9) * 0.1), s);
    if (f.light) f.light.intensity = f.base * s;
  }
}
