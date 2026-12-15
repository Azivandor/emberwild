import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { hash2, mulberry32 } from '../core/math';
import { GATHERING, ITEMS, PLACES } from '../data';
import type { NodeDef } from '../data/types';
import { toast } from '../ui/dom';
import { resolveCollisions } from '../world/collision';
import { WATER, inBounds, frostAt, gloomAt, heightAt, nearPlace, normalAt, roadDist, trackDist } from '../world/terrain';
import { playerAction } from './player';
import { itemFound } from './quests';
import { writeSave } from './save';
import { addItem, state } from './state';

/**
 * Gathering: herbs, ore veins, crystals, fallen logs and boulders scattered over the wild (kinds in data/gathering.json).
 * Nodes belong to world chunks: chunks.ts asks for a chunk's nodes when it builds it, and drops them with it.
 * Placement is seeded per chunk, so a node is always in the same spot. A picked node grows back after
 * GATHERING.respawn seconds; this is not saved (after loading, everything has grown back).
 */

interface GatherNode { id: string; kind: string; def: NodeDef; x: number; z: number; mesh: THREE.Group }
const nodes = new Map<string, GatherNode>();
/** Node id -> game time when it grows back. */
const regrow = new Map<string, number>();
let clock = 0;
const SHOW = 90, REACH = 2.3;

// ---- Looks: built from simple shapes, shared geometry and materials ----
const leafGeo = new THREE.ConeGeometry(0.09, 0.5, 4).translate(0, 0.25, 0);
const stemGeo = new THREE.CylinderGeometry(0.015, 0.02, 0.5, 4).translate(0, 0.25, 0);
const bloomGeo = new THREE.IcosahedronGeometry(0.13, 0);
const rockGeo = new THREE.DodecahedronGeometry(0.6, 0);
const lumpGeo = new THREE.OctahedronGeometry(0.16, 0);
const logGeo = new THREE.CylinderGeometry(0.28, 0.32, 2.6, 7).rotateZ(Math.PI / 2);
const ringGeo = new THREE.CircleGeometry(0.27, 7).rotateY(Math.PI / 2);
const barkMat = new THREE.MeshStandardMaterial({ color: 0x5a3e26, roughness: 1, flatShading: true });
const ringMat = new THREE.MeshStandardMaterial({ color: 0xc9a46a, roughness: 1 });
const shardGeo = new THREE.ConeGeometry(0.16, 1, 5).translate(0, 0.5, 0);
const leafMat = new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.9, flatShading: true });
const rockMat = new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: 1, flatShading: true });
const stemMat = new THREE.MeshStandardMaterial({ color: 0xd8d2c0, roughness: 0.9, flatShading: true });
const mushCapGeo = new THREE.SphereGeometry(0.2, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
const mats = new Map<string, THREE.Material>();
function glowMat(color: string, glow: number, metal = 0): THREE.Material {
  const k = `${color}:${glow}:${metal}`;
  let m = mats.get(k);
  if (!m) mats.set(k, (m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.4, metalness: metal, flatShading: true })));
  return m;
}

function nodeMesh(def: NodeDef, rng: () => number): THREE.Group {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, s: number, rx = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.setScalar(s); m.rotation.set(rx, rng() * 6.28, rz);
    m.castShadow = true; g.add(m); return m;
  };
  if (def.look === 'herb') {
    for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.28; add(leafGeo, leafMat, 0, 0, 0, 0.8 + rng() * 0.5, Math.cos(a) * 0.7, Math.sin(a) * 0.7); }
    const bloom = glowMat(def.color, 0.55);
    g.scale.setScalar(1.4);
    for (let i = 0; i < 3; i++) {
      const a = rng() * 6.28, d = 0.08 + rng() * 0.1, h = 0.75 + rng() * 0.3;
      const s = add(stemGeo, leafMat, Math.cos(a) * d, 0, Math.sin(a) * d, 1); s.scale.y = h * 2;
      add(bloomGeo, bloom, Math.cos(a) * d, h, Math.sin(a) * d, 1 + rng() * 0.4);
    }
  } else if (def.look === 'mushroom') {
    // a cluster of glowing caps on pale stems
    const cap = glowMat(def.color, 0.9);
    g.scale.setScalar(1.7);
    for (let i = 0; i < 4; i++) {
      const a = rng() * 6.28, d = i ? 0.18 + rng() * 0.15 : 0, h = i ? 0.25 + rng() * 0.15 : 0.45, s = i ? 0.13 + rng() * 0.06 : 0.22;
      const st = add(stemGeo, stemMat, Math.cos(a) * d, 0, Math.sin(a) * d, 1); st.scale.set(2.2, h * 2, 2.2);
      add(mushCapGeo, cap, Math.cos(a) * d, h, Math.sin(a) * d, s / 0.2).scale.y *= 0.55;
    }
  } else if (def.look === 'ore') {
    g.scale.setScalar(1.25);
    add(rockGeo, rockMat, 0, 0.25, 0, 1, 0, 0).scale.set(1.2, 0.8, 1);
    const ore = glowMat(def.color, 0.15, 0.6);
    for (let i = 0; i < 5; i++) { const a = rng() * 6.28; add(lumpGeo, ore, Math.cos(a) * 0.55, 0.2 + rng() * 0.4, Math.sin(a) * 0.5, 0.8 + rng() * 0.6, rng(), rng()); }
  } else if (def.look === 'log') {
    // a fallen, sawn log with a stump beside it
    const log = add(logGeo, barkMat, 0, 0.27, 0, 1); log.rotation.set(0, rng() * 6.28, 0);
    for (const s of [-1, 1]) { const r = new THREE.Mesh(ringGeo, ringMat); r.position.x = s * 1.31; r.rotation.y = s > 0 ? 0 : Math.PI; log.add(r); }
    const stump = add(logGeo, barkMat, 0.9, 0.25, 0.9, 1, 0, Math.PI / 2); stump.scale.set(0.2, 1.1, 1.1);
  } else if (def.look === 'boulder') {
    add(rockGeo, glowMat(def.color, 0, 0), 0, 0.45, 0, 1.4).scale.set(1.5, 1.1, 1.3);
    const chip = glowMat('#b8b3a6', 0, 0);
    for (let i = 0; i < 4; i++) { const a = rng() * 6.28; add(lumpGeo, chip, Math.cos(a) * 1.1, 0.08, Math.sin(a) * 1.1, 1.2 + rng(), rng(), rng()); }
  } else {
    const glow = glowMat(def.color, 0.9);
    for (let i = 0; i < 4; i++) { const a = rng() * 6.28, d = i ? 0.25 : 0; add(shardGeo, glow, Math.cos(a) * d, -0.05, Math.sin(a) * d, i ? 0.7 + rng() * 0.4 : 1.3, (rng() - 0.5) * 0.8, (rng() - 0.5) * 0.8); }
  }
  return g;
}

// ---- Placement ----
/** What grows here: crystals around the Shardfall, ore on high ground, moonpetal on hills and in the Gloomwood, redcap in meadows; silver and frostbloom in the highlands. */
function kindAt(x: number, z: number, h: number, rng: () => number): string | null {
  const sf = PLACES.shardfall;
  if (sf && Math.hypot(x - sf.x, z - sf.z) < 24) return rng() < 0.7 ? 'crystal' : 'iron';
  if (nearPlace(x, z, 1.05) || roadDist(x, z) < 3 || trackDist(x, z) < 4) return null;
  const slope = 1 - normalAt(x, z, new THREE.Vector3()).y, g = gloomAt(x, z);
  const roll = rng();
  // the Frozen Highlands: silver in the rocks, frostbloom in the snow
  if (frostAt(x, z) > 0.5) {
    if (slope > 0.2 && h <= 9) return null;
    if (h > 12 || slope > 0.12) return roll < 0.3 ? 'silver' : roll < 0.45 ? 'iron' : roll < 0.7 ? 'boulder' : 'frostbloom';
    return roll < 0.25 ? 'log' : roll < 0.35 ? 'boulder' : roll < 0.9 ? 'frostbloom' : 'silver';
  }
  if (h > 9 || slope > 0.12) return roll < 0.4 ? 'iron' : roll < 0.7 ? 'boulder' : 'moonpetal';
  if (slope > 0.2) return null;
  if (roll < 0.3) return 'log';
  if (roll < 0.42) return 'boulder';
  // deep in the Gloomwood gloomcaps glow between the roots
  if (g > 0.6) return roll < 0.62 ? 'moonpetal' : roll < 0.9 ? 'gloomcap' : 'redcap';
  if (g > 0.3) return roll < 0.8 ? 'moonpetal' : 'redcap';
  return roll < 0.82 ? 'redcap' : 'moonpetal';
}

/** Build the gathering nodes of one chunk (after its trees' colliders exist, so nodes avoid trunks). */
export function buildNodes(i: number, j: number, x0: number, z0: number, size: number): THREE.Group {
  const group = new THREE.Group();
  const rng = mulberry32(Math.floor(hash2(i * 31 + 7, j * 17 + 11) * 2 ** 31) + 4242);
  const sf = PLACES.shardfall, nearSf = sf && Math.abs(sf.x - (x0 + size / 2)) < size && Math.abs(sf.z - (z0 + size / 2)) < size;
  const tries = nearSf ? 30 : 10;
  let made = 0;
  for (let k = 0; k < tries && made < (nearSf ? 9 : 5); k++) {
    const x = x0 + rng() * size, z = z0 + rng() * size;
    if (!inBounds(x, z, 5)) continue;
    const h = heightAt(x, z);
    if (h < WATER + 0.6) continue;
    const kind = kindAt(x, z, h, rng);
    if (!kind) continue;
    const p = { x, z }; resolveCollisions(p, 1.0, false);
    if (p.x !== x || p.z !== z) continue; // something (a tree, a rock, a wall) is here
    const def = GATHERING.nodes[kind], id = `${kind}_${i}_${j}_${k}`;
    const mesh = nodeMesh(def, rng);
    mesh.position.set(x, h - 0.05, z);
    mesh.visible = !regrow.has(id);
    group.add(mesh);
    nodes.set(id, { id, kind, def, x, z, mesh });
    made++;
  }
  return group;
}

/** Forget the nodes of a chunk that was thrown away. */
export function dropNodes(group: THREE.Group): void {
  for (const [id, n] of nodes) if (n.mesh.parent === group) nodes.delete(id);
}

/** An unpicked node within reach of p. */
export function nodeAt(p: { x: number; z: number }): GatherNode | null {
  if (state.indoors) return null;
  let best: GatherNode | null = null, bd = REACH;
  for (const n of nodes.values()) {
    if (regrow.has(n.id)) continue;
    const d = Math.hypot(p.x - n.x, p.z - n.z);
    if (d < bd) { best = n; bd = d; }
  }
  return best;
}

export function gather(id: string): boolean {
  const n = nodes.get(id);
  if (!n || regrow.has(id)) return false;
  const count = n.def.count[0] + Math.floor(Math.random() * (n.def.count[1] - n.def.count[0] + 1));
  addItem(n.def.item, count);
  itemFound(n.def.item);
  regrow.set(id, clock + GATHERING.respawn);
  n.mesh.visible = false;
  SFX.pickup();
  playerAction('use', 0.7);
  toast('', `+${count} ${ITEMS[n.def.item].name}`, 1.8);
  writeSave();
  return true;
}

/** The nearest unpicked node of a kind (for tests). */
export function nearestNode(kind: string, p: { x: number; z: number }): GatherNode | null {
  let best: GatherNode | null = null, bd = Infinity;
  for (const n of nodes.values()) {
    if (n.kind !== kind || regrow.has(n.id)) continue;
    const d = Math.hypot(p.x - n.x, p.z - n.z);
    if (d < bd) { best = n; bd = d; }
  }
  return best;
}

export function updateGathering(dt: number, from: { x: number; z: number }): void {
  clock += dt;
  for (const [id, t] of regrow) if (clock >= t) { regrow.delete(id); const n = nodes.get(id); if (n) n.mesh.visible = true; }
  for (const n of nodes.values()) {
    const show = !regrow.has(n.id) && Math.abs(n.x - from.x) < SHOW && Math.abs(n.z - from.z) < SHOW;
    if (n.mesh.visible !== show) n.mesh.visible = show;
  }
}

/** A new game or a loaded save: everything has grown back. */
export function resetGathering(): void {
  regrow.clear();
}
