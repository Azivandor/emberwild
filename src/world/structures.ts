import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { box, M, mesh } from '../engine/materials';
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

function house(x: number, z: number, rot: number, wall = 0xd9c7a3, roof = 0x8c3b2a) {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z) - 0.2, z); g.rotation.y = rot;
  const w = box(6, 3.6, 5, wall); w.position.y = 1.8; g.add(w);
  const base = box(6.3, 0.5, 5.3, 0x6f6a62); base.position.y = 0.25; g.add(base);
  const r = mesh(new THREE.ConeGeometry(5.0, 2.8, 4), roof); r.position.y = 5.0; r.rotation.y = Math.PI / 4; r.scale.set(1, 1, 0.85); g.add(r);
  const door = box(1.2, 2.1, 0.12, 0x5a3b22); door.position.set(0, 1.25, 2.53); g.add(door);
  for (const sx of [-1.9, 1.9]) { const wd = box(0.9, 0.9, 0.12, 0xffd58a, { emissive: 0x553300 }); wd.position.set(sx, 2.2, 2.53); g.add(wd); }
  const beam = box(6.1, 0.2, 0.2, 0x5a3b22); beam.position.set(0, 3.55, 2.55); g.add(beam);
  const chim = box(0.7, 2, 0.7, 0x77736c); chim.position.set(1.8, 5, -1); g.add(chim);
  scene.add(g);
  addCollider({ x, z, r: 3.6 });
}

function tent(x: number, z: number, rot: number) {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = rot;
  const t = mesh(new THREE.ConeGeometry(2.4, 3.2, 4), 0x7a5b3a); t.position.y = 1.6; g.add(t);
  const flap = box(1, 1.6, 0.1, 0x2d2117); flap.position.set(0, 0.8, 1.68); flap.rotation.y = Math.PI / 4; g.add(flap);
  const pole = box(0.12, 1.2, 0.12, 0x4a3220); pole.position.y = 3.6; g.add(pole);
  const banner = box(0.05, 0.6, 0.8, 0x9b2a20); banner.position.set(0, 3.8, 0.4); g.add(banner);
  scene.add(g);
  addCollider({ x, z, r: 2.0 });
}

function pillar(x: number, z: number, h: number, broken: boolean) {
  const y = heightAt(x, z);
  const p = mesh(new THREE.CylinderGeometry(0.75, 0.85, h, 8), 0xb9b2a2); p.position.set(x, y + h / 2, z); scene.add(p);
  if (!broken) { const cap = box(2, 0.5, 2, 0xa59e8e); cap.position.set(x, y + h + 0.25, z); scene.add(cap); }
  const base = box(2, 0.6, 2, 0xa59e8e); base.position.set(x, y + 0.3, z); scene.add(base);
  addCollider({ x, z, r: 1.1, cam: true });
}

function tree(x: number, z: number, s: number) {
  const y = heightAt(x, z) - 0.1;
  const t = mesh(new THREE.CylinderGeometry(0.22 * s, 0.32 * s, 2.2 * s, 6), 0x6b4a2e); t.position.set(x, y + 1.1 * s, z); scene.add(t);
  const l = mesh(new THREE.IcosahedronGeometry(1.7 * s, 0), 0x5a8f3a); l.position.set(x, y + 3.6 * s, z); scene.add(l);
  addCollider({ x, z, r: 0.55 });
}

const BUILDERS: Record<string, (p: PlaceDef, rng: () => number) => void> = {
  village(p, rng) {
    const X = p.x, Z = p.z;
    house(X - 14, Z - 10, 0.5); house(X + 14, Z - 11, -0.6); house(X - 15, Z + 12, Math.PI - 0.4); house(X + 15, Z + 13, Math.PI + 0.5);
    house(X, Z - 19, 0, 0xcbb894, 0x4b5f8a);
    campfire(X, Z, true);
    // well
    const wx = X + 7, wz = Z - 2, y = heightAt(wx, wz);
    const w = mesh(new THREE.CylinderGeometry(1.1, 1.2, 1, 10), 0x8a8780); w.position.set(wx, y + 0.5, wz); scene.add(w);
    const wat = new THREE.Mesh(new THREE.CircleGeometry(0.9, 10), M(0x2d5f8a)); wat.rotation.x = -Math.PI / 2; wat.position.set(wx, y + 0.9, wz); scene.add(wat);
    for (const s of [-1, 1]) { const post = box(0.15, 2, 0.15, 0x5a3b22); post.position.set(wx + s, y + 1.5, wz); scene.add(post); }
    const rf = mesh(new THREE.ConeGeometry(1.6, 0.8, 4), 0x8c3b2a); rf.position.set(wx, y + 2.8, wz); rf.rotation.y = Math.PI / 4; scene.add(rf);
    addCollider({ x: wx, z: wz, r: 1.3 });
    // a ring of trees around the village, with gaps for paths
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + (rng() - 0.5) * 0.2, d = 30 + rng() * 10;
      const dir = Math.atan2(Math.sin(a), Math.cos(a));
      if ([Math.PI / 4, -Math.PI / 4, 2.4, -2.4].some(g => Math.abs(dir - g) < 0.25)) continue;
      tree(X + Math.cos(a) * d, Z + Math.sin(a) * d, 0.9 + rng() * 0.4);
    }
  },
  goblinCamp(p) {
    campfire(p.x, p.z, false);
    for (let i = 0; i < 3; i++) { const a = i * 2.1 + 0.4; tent(p.x + Math.cos(a) * 7, p.z + Math.sin(a) * 7, -a + Math.PI / 2); }
    for (let i = 0; i < 10; i++) {
      if (i % 5 === 0) continue; // gaps to walk through
      const a = (i / 10) * Math.PI * 2, x = p.x + Math.cos(a) * 12, z = p.z + Math.sin(a) * 12;
      const s = mesh(new THREE.ConeGeometry(0.25, 2.2, 5), 0x6b4a2e); s.position.set(x, heightAt(x, z) + 1, z); s.rotation.z = 0.2; scene.add(s);
    }
  },
  den(p, rng) {
    for (let i = 0; i < 7; i++) {
      const a = i * 0.9, d = 6 + rng() * 5, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const r = mesh(new THREE.IcosahedronGeometry(1.2 + rng(), 0), 0x7d7a73); r.position.set(x, heightAt(x, z), z); scene.add(r);
      addCollider({ x, z, r: 1.6 });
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
