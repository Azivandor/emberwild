import * as THREE from 'three';
import { fbm, lerp, smooth } from '../core/math';
import { PLACES } from '../data';
import type { Flat } from '../data/types';

export const WORLD = 420;
export const HALF = WORLD / 2;
export const WATER = -1.2;
/** Players and enemies stay inside +-BOUND. */
export const BOUND = HALF - 30;

const FLATS: (Flat & { x: number; z: number })[] = Object.values(PLACES)
  .filter(p => p.flat)
  .map(p => ({ x: p.x, z: p.z, ...p.flat! }));

function rawHeight(x: number, z: number): number {
  let h = fbm(x * 0.012, z * 0.012) * 16 + fbm(x * 0.045, z * 0.045) * 2.5 + 3;
  const e = Math.max(Math.abs(x), Math.abs(z));
  h += Math.pow(Math.max(0, e - HALF * 0.78), 1.6) * 0.15; // mountains at the edge of the world
  return h;
}

/** Ground height at any point. Pure function: safe to call for unloaded areas. */
export function heightAt(x: number, z: number): number {
  let h = rawHeight(x, z);
  for (const f of FLATS) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < f.R) h = lerp(h, f.h, 1 - smooth(f.r, f.R, d));
  }
  return h;
}

/** Smooth normal from the height function, so chunk edges line up without seams. */
export function normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const e = 0.8;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return out.set(-dx, 2 * e, -dz).normalize();
}

/** True if (x, z) is within pad * r of a settlement or landmark's flattened area. */
export function nearPlace(x: number, z: number, pad = 1): boolean {
  return FLATS.some(f => Math.hypot(x - f.x, z - f.z) < f.r * pad);
}
export const inPlaceCore = (x: number, z: number, k: number) => FLATS.some(f => Math.hypot(x - f.x, z - f.z) < f.r * k);

const sand = new THREE.Color().setRGB(0.8, 0.73, 0.52, THREE.SRGBColorSpace);
const rock = new THREE.Color().setRGB(0.47, 0.45, 0.42, THREE.SRGBColorSpace);
const snow = new THREE.Color().setRGB(0.93, 0.95, 0.97, THREE.SRGBColorSpace);
const dirt = new THREE.Color().setRGB(0.55, 0.42, 0.28, THREE.SRGBColorSpace);

export function terrainColor(x: number, y: number, z: number, ny: number, c: THREE.Color): THREE.Color {
  const n = fbm(x * 0.05 + 100, z * 0.05);
  c.setRGB(0.36 + n * 0.06, 0.56 + n * 0.1, 0.24 + n * 0.03, THREE.SRGBColorSpace);
  for (const f of FLATS) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < f.r) c.lerp(dirt, (1 - smooth(f.r * 0.35, f.r * 0.85, d)) * 0.8);
  }
  if (y < WATER + 0.7) c.lerp(sand, smooth(WATER + 0.7, WATER + 0.1, y));
  c.lerp(rock, smooth(0.86, 0.72, ny));
  if (y > 26) c.lerp(snow, smooth(26, 34, y) * smooth(0.6, 0.8, ny));
  return c;
}
