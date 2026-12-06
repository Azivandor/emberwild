import * as THREE from 'three';
import { fbm, hash2, mulberry32 } from '../core/math';
import { M } from '../engine/materials';
import { scene } from '../engine/renderer';
import { addCollider, removeCollider, type Collider } from './collision';
import { BOUND, HALF, WATER, WORLD, heightAt, nearPlace, normalAt, terrainColor } from './terrain';

/**
 * The world is split into square chunks. Each chunk owns its terrain mesh, trees, rocks and their colliders,
 * and is built when the player comes near and thrown away when they leave. Generation is deterministic
 * (seeded per chunk), so a chunk looks the same every time it is rebuilt.
 */
const CHUNK = 70;
const SEGS = 36;
const LOAD_R = 270;
const UNLOAD_R = 330;
const COUNT = Math.ceil(WORLD / CHUNK);

interface Chunk { group: THREE.Group; colliders: Collider[]; terrain: THREE.BufferGeometry }
const chunks = new Map<number, Chunk>();

// Shared scatter geometry
const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 2.2, 6).translate(0, 1.1, 0);
const leafA = new THREE.ConeGeometry(1.7, 3.4, 7).translate(0, 3.4, 0);
const leafB = new THREE.ConeGeometry(1.2, 2.6, 7).translate(0, 5.0, 0);
const roundG = new THREE.IcosahedronGeometry(1.7, 0).translate(0, 3.6, 0);
const rockG = new THREE.IcosahedronGeometry(1, 0);
const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });

interface Placement { x: number; y: number; z: number; s: number; r: number }

const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), col = new THREE.Color();

function instanced(geo: THREE.BufferGeometry, color: number, list: Placement[], rng: () => number, jitter: boolean): THREE.InstancedMesh | null {
  if (!list.length) return null;
  const im = new THREE.InstancedMesh(geo, M(color), list.length);
  list.forEach((t, i) => {
    q.setFromAxisAngle(UP, t.r); sc.setScalar(t.s); pv.set(t.x, t.y, t.z);
    im.setMatrixAt(i, mtx.compose(pv, q, sc));
    if (jitter) {
      col.set(color).offsetHSL((rng() - 0.5) * 0.06, (rng() - 0.5) * 0.16, rng() * 0.11 - 0.06);
      im.setColorAt(i, col);
    }
  });
  im.castShadow = true; im.receiveShadow = true;
  im.computeBoundingSphere();
  return im;
}

function buildChunk(i: number, j: number): Chunk {
  const x0 = -HALF + i * CHUNK, z0 = -HALF + j * CHUNK;
  const group = new THREE.Group();
  const colliders: Collider[] = [];

  // Terrain
  const g = new THREE.PlaneGeometry(CHUNK, CHUNK, SEGS, SEGS).rotateX(-Math.PI / 2).translate(x0 + CHUNK / 2, 0, z0 + CHUNK / 2);
  const pos = g.attributes.position as THREE.BufferAttribute, nor = g.attributes.normal as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3), n = new THREE.Vector3(), c = new THREE.Color();
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), z = pos.getZ(k), y = heightAt(x, z);
    pos.setY(k, y);
    normalAt(x, z, n); nor.setXYZ(k, n.x, n.y, n.z);
    terrainColor(x, y, z, n.y, c); cols[k * 3] = c.r; cols[k * 3 + 1] = c.g; cols[k * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeBoundingSphere();
  const terrain = new THREE.Mesh(g, terrainMat);
  terrain.receiveShadow = true;
  group.add(terrain);

  // Scatter: trees and rocks
  const rng = mulberry32(Math.floor(hash2(i * 7 + 3, j * 13 + 5) * 2 ** 31) + 1337);
  const rr = (a: number, b: number) => a + rng() * (b - a);
  const pines: Placement[] = [], oaks: Placement[] = [], rocks: Placement[] = [];
  const lim = BOUND + 15;
  for (let k = 0; k < 260; k++) {
    const x = x0 + rng() * CHUNK, z = z0 + rng() * CHUNK;
    if (Math.abs(x) > lim || Math.abs(z) > lim) continue;
    const h = heightAt(x, z);
    if (h < WATER + 0.9 || h > 30 || nearPlace(x, z, 1.15)) continue;
    if (fbm(x * 0.018 + 40, z * 0.018 - 20) < 0 && rng() > 0.08) continue;
    const s = rr(0.8, 1.5);
    (h > 12 || rng() < 0.6 ? pines : oaks).push({ x, z, y: h - 0.1, s, r: rr(0, Math.PI * 2) });
    colliders.push({ x, z, r: 0.5 * s });
  }
  for (let k = 0; k < 60; k++) {
    const x = x0 + rng() * CHUNK, z = z0 + rng() * CHUNK;
    if (Math.abs(x) > BOUND || Math.abs(z) > BOUND) continue;
    const h = heightAt(x, z);
    if (h < WATER - 0.5 || nearPlace(x, z, 0.9)) continue;
    const s = rr(0.4, 1.8);
    rocks.push({ x, z, y: h - s * 0.3, s, r: rr(0, 6) });
    if (s > 1) colliders.push({ x, z, r: s * 0.8 });
  }
  for (const im of [
    instanced(trunkGeo, 0x6b4a2e, pines.concat(oaks), rng, false),
    instanced(leafA, 0x2f6b3a, pines, rng, true),
    instanced(leafB, 0x3a7a42, pines, rng, true),
    instanced(roundG, 0x5a8f3a, oaks, rng, true),
    instanced(rockG, 0x8a8780, rocks, rng, true),
  ]) if (im) group.add(im);

  for (const cl of colliders) addCollider(cl);
  scene.add(group);
  return { group, colliders, terrain: g };
}

function disposeChunk(ch: Chunk) {
  scene.remove(ch.group);
  for (const cl of ch.colliders) removeCollider(cl);
  ch.terrain.dispose();
  ch.group.traverse(o => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
}

const chunkDist = (i: number, j: number, x: number, z: number) =>
  Math.hypot(-HALF + (i + 0.5) * CHUNK - x, -HALF + (j + 0.5) * CHUNK - z);

/**
 * Build chunks near (x, z) and drop far ones. maxBuilds limits work per call so moving around
 * does not cause long frame hitches; pass Infinity to load everything nearby at once.
 */
export function updateChunks(x: number, z: number, maxBuilds = 1): void {
  const wanted: { i: number; j: number; d: number }[] = [];
  for (let i = 0; i < COUNT; i++) for (let j = 0; j < COUNT; j++) {
    const d = chunkDist(i, j, x, z), k = i * COUNT + j, ch = chunks.get(k);
    if (ch && d > UNLOAD_R) { disposeChunk(ch); chunks.delete(k); }
    else if (!ch && d < LOAD_R) wanted.push({ i, j, d });
  }
  wanted.sort((a, b) => a.d - b.d);
  for (const w of wanted.slice(0, maxBuilds)) chunks.set(w.i * COUNT + w.j, buildChunk(w.i, w.j));
}

export const loadedChunkCount = () => chunks.size;

export function initWorld(): void {
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD * 3, WORLD * 3),
    new THREE.MeshStandardMaterial({ color: 0x3b7fb4, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.82 }),
  );
  water.rotation.x = -Math.PI / 2; water.position.y = WATER; water.receiveShadow = true;
  scene.add(water);
}
