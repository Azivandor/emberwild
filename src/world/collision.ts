import { clamp } from '../core/math';
import { BOUND } from './terrain';

export interface Collider { x: number; z: number; r: number; cam?: boolean }

// Spatial hash so collision checks only look at nearby obstacles, however big the world gets.
const CELL = 8;
const grid = new Map<number, Collider[]>();
const key = (ix: number, iz: number) => (ix + 4096) * 8192 + (iz + 4096);
/** Colliders tall enough to block the camera (pillars). Few, so a plain list. */
export const cameraBlockers: Collider[] = [];

function cellsOf(c: Collider, fn: (k: number) => void) {
  const x0 = Math.floor((c.x - c.r) / CELL), x1 = Math.floor((c.x + c.r) / CELL);
  const z0 = Math.floor((c.z - c.r) / CELL), z1 = Math.floor((c.z + c.r) / CELL);
  for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) fn(key(ix, iz));
}

export function addCollider(c: Collider): Collider {
  cellsOf(c, k => { let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(c); });
  if (c.cam) cameraBlockers.push(c);
  return c;
}

export function removeCollider(c: Collider): void {
  cellsOf(c, k => {
    const l = grid.get(k); if (!l) return;
    const i = l.indexOf(c); if (i >= 0) l.splice(i, 1);
    if (!l.length) grid.delete(k);
  });
  const i = cameraBlockers.indexOf(c); if (i >= 0) cameraBlockers.splice(i, 1);
}

/** Push a circle of radius r at p out of every obstacle it overlaps, and keep it inside the world. */
export function resolveCollisions(p: { x: number; z: number }, r: number, bound = true): void {
  const ix0 = Math.floor((p.x - r - 4) / CELL), ix1 = Math.floor((p.x + r + 4) / CELL);
  const iz0 = Math.floor((p.z - r - 4) / CELL), iz1 = Math.floor((p.z + r + 4) / CELL);
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const l = grid.get(key(ix, iz)); if (!l) continue;
    for (const c of l) {
      const dx = p.x - c.x, dz = p.z - c.z, min = c.r + r;
      if (Math.abs(dx) > min || Math.abs(dz) > min) continue;
      const d = Math.hypot(dx, dz);
      if (d < min && d > 0.0001) { p.x = c.x + (dx / d) * min; p.z = c.z + (dz / d) * min; }
    }
  }
  if (!bound) return;
  p.x = clamp(p.x, BOUND.x0, BOUND.x1);
  p.z = clamp(p.z, BOUND.z0, BOUND.z1);
}
