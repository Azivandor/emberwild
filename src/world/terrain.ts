import * as THREE from 'three';
import { fbm, lerp, smooth } from '../core/math';
import { COURSES, PLACES, RIVERS, ROADS } from '../data';
import type { Flat } from '../data/types';

/**
 * The world is a rectangle: x from X_MIN to X_MAX, z from Z_MIN (the far north) to Z_MAX.
 * It began as a square of +-420 and grew 280 m north in v0.17 to make room for the highlands.
 */
export const X_MIN = -420, X_MAX = 420, Z_MIN = -700, Z_MAX = 420;
export const WORLD_W = X_MAX - X_MIN, WORLD_D = Z_MAX - Z_MIN;
export const WATER = -1.2;
/** Players and enemies stay this far inside the edge of the world. */
const EDGE_GAP = 30;
export const BOUND = { x0: X_MIN + EDGE_GAP, x1: X_MAX - EDGE_GAP, z0: Z_MIN + EDGE_GAP, z1: Z_MAX - EDGE_GAP };
/** Is (x, z) inside the playable area, keeping `margin` metres clear of its edge? */
export const inBounds = (x: number, z: number, margin = 0): boolean =>
  x >= BOUND.x0 + margin && x <= BOUND.x1 - margin && z >= BOUND.z0 + margin && z <= BOUND.z1 - margin;

const FLATS: (Flat & { x: number; z: number })[] = Object.values(PLACES)
  .filter(p => p.flat)
  .map(p => ({ x: p.x, z: p.z, ...p.flat! }));

const GLOOMS = Object.values(PLACES).filter(p => p.region).map(p => ({ x: p.x, z: p.z, r: p.region!.r }));
/** 0 outside a gloomy region, rising to 1 well inside it. */
export function gloomAt(x: number, z: number): number {
  let g = 0;
  for (const r of GLOOMS) g = Math.max(g, 1 - smooth(r.r * 0.7, r.r, Math.hypot(x - r.x, z - r.z)));
  return g;
}

/**
 * The Frozen Highlands: the north of the map, behind a ridge of hills with a pass north of the old ruins.
 * The edge wanders a little with x. 0 south of it, rising to 1 a little way north of the ridge.
 */
const FROST_EDGE = -215, PASS_X = 104;
const frostEdge = (x: number) => FROST_EDGE + fbm(x * 0.008 + 9, 3.1) * 30;
const EDGE_WOBBLE = 30; // fbm stays within about +-1, so the edge stays within FROST_EDGE +- 30
export function frostAt(x: number, z: number): number {
  if (z > FROST_EDGE + EDGE_WOBBLE + 6) return 0; // quick answers far from the edge
  if (z < FROST_EDGE - EDGE_WOBBLE - 30) return 1;
  const e = frostEdge(x);
  return 1 - smooth(e - 30, e + 6, z);
}
/** Extra height in the north: the ridge along the edge (lower at the pass) and the plateau behind it. */
function highlandLift(x: number, z: number): number {
  if (z > FROST_EDGE + EDGE_WOBBLE + 60) return 0; // the south: nothing to add (heightAt is called a lot)
  const e = frostEdge(x), f = frostAt(x, z);
  if (z > e + 60) return 0;
  const along = (z - e) / 16, pass = Math.exp(-(((x - PASS_X) / 22) ** 2));
  const ridge = Math.exp(-along * along) * (11 + fbm(x * 0.03, 7.7) * 6) * (1 - pass * 0.85);
  // the far north (added in v0.17) gets rolling fells, rising towards the mountains at the edge
  const far = z < -430 ? (1 - smooth(-540, -430, z)) * Math.max(0, fbm(x * 0.011 + 3, z * 0.011 - 8) + 0.15) * 20 : 0;
  return ridge + f * (8 + fbm(x * 0.022 - 5, z * 0.022 + 11) * 7) + far;
}

/** Dirt roads between places: straight segments. */
const SEGMENTS = ROADS.flatMap(r => r.points.slice(1).map((b, i) => {
  const a = r.points[i], dx = b[0] - a[0], dz = b[1] - a[1];
  return { ax: a[0], az: a[1], dx, dz, len2: dx * dx + dz * dz };
}));
/** Distance from (x, z) to the nearest road. */
export function roadDist(x: number, z: number): number {
  let best = Infinity;
  for (const s of SEGMENTS) {
    const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.len2));
    const ex = s.ax + s.dx * t - x, ez = s.az + s.dz * t - z, d = ex * ex + ez * ez;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/**
 * Rivers (rivers.json): channels of deep water carved into the land along a chain of points. Too deep to wade, so they
 * can only be crossed by a bridge (places of kind "bridge": see BRIDGES below).
 */
const RIVER_SEGS = RIVERS.flatMap(r => r.points.slice(1).map((b, i) => {
  const a = r.points[i], dx = b[0] - a[0], dz = b[1] - a[1];
  return { ax: a[0], az: a[1], dx, dz, len2: dx * dx + dz * dz, w: r.width ?? 6 };
}));
const RIVER_BOX = RIVERS.length ? (() => {
  const ps = RIVERS.flatMap(r => r.points);
  return { x0: Math.min(...ps.map(p => p[0])) - 40, x1: Math.max(...ps.map(p => p[0])) + 40, z0: Math.min(...ps.map(p => p[1])) - 40, z1: Math.max(...ps.map(p => p[1])) + 40 };
})() : null;
/** Distance from (x, z) to the middle of the nearest river, and that river's width there. */
function nearestRiver(x: number, z: number): { d: number; w: number; tx: number; tz: number } {
  let best = Infinity, w = 6, tx = 1, tz = 0;
  if (!RIVER_BOX || x < RIVER_BOX.x0 || x > RIVER_BOX.x1 || z < RIVER_BOX.z0 || z > RIVER_BOX.z1) return { d: Infinity, w, tx, tz };
  for (const s of RIVER_SEGS) {
    const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.len2));
    const ex = s.ax + s.dx * t - x, ez = s.az + s.dz * t - z, d = ex * ex + ez * ez;
    if (d < best) { best = d; w = s.w; const l = Math.sqrt(s.len2); tx = s.dx / l; tz = s.dz / l; }
  }
  return { d: Math.sqrt(best), w, tx, tz };
}
/** Distance from (x, z) to the middle of the nearest river (Infinity far from any). */
export const riverDist = (x: number, z: number): number => nearestRiver(x, z).d;
const RIVER_BED = -5;
/** Cut the river channel into height h: a deep bed, and banks that are wider where the land is higher. */
function carveRiver(x: number, z: number, h: number): number {
  const r = nearestRiver(x, z);
  if (r.d > 60) return h;
  const d = r.d + fbm(x * 0.06 + 2, z * 0.06 - 5) * 1.6;
  const bank = Math.min(36, 6 + Math.max(0, h - WATER) * 1.8);
  return Math.min(h, lerp(RIVER_BED, h, smooth(r.w, r.w + bank, d)));
}

// horse race courses are closed loops of straight runs between gates
const TRACKS = Object.values(COURSES.courses).flatMap(c => c.points.map((a, i) => {
  const b = c.points[(i + 1) % c.points.length], dx = b[0] - a[0], dz = b[1] - a[1];
  return { ax: a[0], az: a[1], dx, dz, len2: dx * dx + dz * dz };
}));
/** Distance from (x, z) to the nearest horse race track. */
export function trackDist(x: number, z: number): number {
  let best = Infinity;
  for (const s of TRACKS) {
    if (Math.abs(x - s.ax) > Math.abs(s.dx) + 140 || Math.abs(z - s.az) > Math.abs(s.dz) + 140) continue; // cheap rejection
    const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.len2));
    const ex = s.ax + s.dx * t - x, ez = s.az + s.dz * t - z, d = ex * ex + ez * ez;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

function rawHeight(x: number, z: number): number {
  let h = fbm(x * 0.012, z * 0.012) * 16 + fbm(x * 0.045, z * 0.045) * 2.5 + 3;
  const e = Math.min(x - X_MIN, X_MAX - x, z - Z_MIN, Z_MAX - z); // distance to the edge of the world
  h += Math.pow(Math.max(0, 59 - e), 1.6) * 0.15; // mountains at the edge of the world
  h += highlandLift(x, z);
  return h;
}

/** Ground height at any point. Pure function: safe to call for unloaded areas. */
export function heightAt(x: number, z: number): number {
  let h = rawHeight(x, z);
  for (const f of FLATS) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < f.R) h = lerp(h, f.h, 1 - smooth(f.r, f.R, d));
  }
  return carveRiver(x, z, h);
}

/**
 * Bridges: places of kind "bridge" sit over a river. Each spans it at right angles, from bank to bank, with a deck you
 * walk on (bridgeDeck), arched a little so it clears the water. Built in structures.ts.
 */
export interface Bridge { x: number; z: number; ax: number; az: number; len: number; hw: number; y0: number; y1: number; arch: number; id: string }
export const BRIDGES: Bridge[] = Object.entries(PLACES).filter(([, p]) => p.kind === 'bridge').map(([id, p]) => {
  const r = nearestRiver(p.x, p.z), ax = -r.tz, az = r.tx; // across the river
  const reach = (s: number) => { let t = 4; while (t < 60 && heightAt(p.x + ax * s * t, p.z + az * s * t) < WATER + 0.7) t += 0.5; return t + 2.5; };
  const a = reach(-1), b = reach(1), len = a + b, cx = p.x + ax * (b - a) / 2, cz = p.z + az * (b - a) / 2;
  const y0 = heightAt(cx - ax * len / 2, cz - az * len / 2), y1 = heightAt(cx + ax * len / 2, cz + az * len / 2);
  const arch = Math.max(0.8, WATER + 2.2 - (y0 + y1) / 2);
  return { id, x: cx, z: cz, ax, az, len, hw: p.wide ? 2.8 : 2.1, y0, y1, arch };
});
/** Height of a bridge deck at t (0 at one end, 1 at the other). */
export const deckY = (b: Bridge, t: number) => lerp(b.y0, b.y1, t) + b.arch * Math.sin(Math.PI * t);
/** The bridge deck under (x, z), or -Infinity if there is none (`pad` widens the deck, for drawing maps). */
export function bridgeDeck(x: number, z: number, pad = 0): number {
  for (const b of BRIDGES) {
    const dx = x - b.x, dz = z - b.z, u = dx * b.ax + dz * b.az, v = -dx * b.az + dz * b.ax;
    if (Math.abs(v) <= b.hw + pad && Math.abs(u) <= b.len / 2) return deckY(b, u / b.len + 0.5);
  }
  return -Infinity;
}

/** Smooth normal from the height function, so chunk edges line up without seams. */
export function normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const e = 0.8;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return out.set(-dx, 2 * e, -dz).normalize();
}

/** Below 0: open meadow with few trees (chunks.ts); wild horses graze there. */
export const meadowAt = (x: number, z: number) => fbm(x * 0.018 + 40, z * 0.018 - 20);

/** True if (x, z) is within pad * r of a settlement or landmark's flattened area. */
/** Open ground at each end of a bridge, kept clear of trees and rocks: the camp is on the north bank. */
const CLEARINGS = BRIDGES.flatMap(b => {
  const end = (s: number, d: number, r: number) => ({ x: b.x + b.ax * s * (b.len / 2 + d), z: b.z + b.az * s * (b.len / 2 + d), r });
  const n = b.az > 0 ? -1 : 1; // which end is north
  return [end(n, 7, 13), end(-n, 3, 6)];
});
export function nearPlace(x: number, z: number, pad = 1): boolean {
  return FLATS.some(f => Math.hypot(x - f.x, z - f.z) < f.r * pad) || CLEARINGS.some(c => Math.hypot(x - c.x, z - c.z) < c.r * pad);
}
export const inPlaceCore = (x: number, z: number, k: number) => FLATS.some(f => Math.hypot(x - f.x, z - f.z) < f.r * k) || CLEARINGS.some(c => Math.hypot(x - c.x, z - c.z) < c.r * k * 0.6);

const sand = new THREE.Color().setRGB(0.8, 0.73, 0.52, THREE.SRGBColorSpace);
const rock = new THREE.Color().setRGB(0.47, 0.45, 0.42, THREE.SRGBColorSpace);
const snow = new THREE.Color().setRGB(0.93, 0.95, 0.97, THREE.SRGBColorSpace);
const dirt = new THREE.Color().setRGB(0.55, 0.42, 0.28, THREE.SRGBColorSpace);
const moss = new THREE.Color().setRGB(0.25, 0.34, 0.27, THREE.SRGBColorSpace);
const ice = new THREE.Color().setRGB(0.72, 0.84, 0.9, THREE.SRGBColorSpace);
const track = new THREE.Color().setRGB(0.5, 0.45, 0.28, THREE.SRGBColorSpace);
const road = new THREE.Color().setRGB(0.6, 0.48, 0.32, THREE.SRGBColorSpace);

export function terrainColor(x: number, y: number, z: number, ny: number, c: THREE.Color): THREE.Color {
  const n = fbm(x * 0.05 + 100, z * 0.05);
  c.setRGB(0.36 + n * 0.06, 0.56 + n * 0.1, 0.24 + n * 0.03, THREE.SRGBColorSpace);
  // snow first, so town squares and roads show as trodden ground on top of it
  const fr = frostAt(x, z);
  if (fr > 0) c.lerp(snow, fr * (0.78 + n * 0.2));
  for (const f of FLATS) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (f.ice) { if (d < f.r) c.lerp(ice, 1 - smooth(f.r * 0.86, f.r, d + (n - 0.5) * 8)); }
    else if (d < f.r) c.lerp(dirt, (1 - smooth(f.r * 0.35, f.r * 0.85, d)) * (0.8 - fr * 0.4));
  }
  const g = gloomAt(x, z);
  if (g > 0) c.lerp(moss, g * 0.75);
  const rd = roadDist(x, z);
  if (rd < 4) c.lerp(road, (1 - smooth(1.8, 4, rd + (n - 0.5) * 1.5)) * 0.85);
  const td = trackDist(x, z);
  if (td < 5) c.lerp(track, (1 - smooth(2.5, 5, td + (n - 0.5) * 2)) * 0.55);
  if (y < WATER + 0.7) c.lerp(fr > 0.5 ? ice : sand, smooth(WATER + 0.7, WATER + 0.1, y));
  c.lerp(rock, smooth(0.86, 0.72, ny));
  if (y > 26) c.lerp(snow, smooth(26, 34, y) * smooth(0.6, 0.8, ny));
  return c;
}
