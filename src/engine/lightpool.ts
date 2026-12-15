import * as THREE from 'three';
import { camera, renderer, scene } from './renderer';

/**
 * Point lights cost frame time everywhere: three.js works through every point light in the scene for every pixel it
 * draws, near or far. So the game's fires, lamps and glows are not left in the scene. initLightPool() takes them out
 * and keeps a small pool of real lights, and each frame updateLightPool() hands the pool to the nearest lit ones.
 * Code that made a light keeps its reference and can still change its intensity, colour or position as before.
 * The number of lights in the scene never changes, so shaders are never rebuilt for it.
 */

const POOL = 8;
interface Source { l: THREE.PointLight; parent: THREE.Object3D | null; w: THREE.Vector3; d: number }
const sources: Source[] = [];
const pool: THREE.PointLight[] = [];

export function initLightPool(): void {
  scene.updateMatrixWorld(true);
  const found: THREE.PointLight[] = [];
  scene.traverse(o => { if ((o as THREE.PointLight).isPointLight) found.push(o as THREE.PointLight); });
  for (const l of found) {
    const parent = l.parent;
    parent?.remove(l);
    sources.push({ l, parent: parent === scene ? null : parent, w: new THREE.Vector3(), d: 0 });
  }
  for (let k = 0; k < POOL; k++) { const p = new THREE.PointLight(0xffffff, 0, 10, 1.6); scene.add(p); pool.push(p); }
}

/** Number of lights in the world (for tests). */
export const lightSources = () => sources.length;

const lit: Source[] = [];
/** Give the pool to the lit lights nearest to (x, y, z): measured from the edge of each light's reach. */
export function updateLightPool(x: number, y: number, z: number): void {
  lit.length = 0;
  for (const s of sources) {
    if (s.l.intensity <= 0) continue;
    s.w.copy(s.l.position);
    if (s.parent) s.w.applyMatrix4(s.parent.matrixWorld);
    s.d = Math.hypot(s.w.x - x, s.w.y - y, s.w.z - z) - (s.l.distance || 40);
    lit.push(s);
  }
  lit.sort((a, b) => a.d - b.d);
  for (let k = 0; k < POOL; k++) {
    const p = pool[k], s = lit[k];
    if (!s || s.d > 90) { p.intensity = 0; continue; }
    p.position.copy(s.w); p.color.copy(s.l.color); p.intensity = s.l.intensity; p.distance = s.l.distance; p.decay = s.l.decay;
  }
}

/**
 * Build the shaders for everything in the world now, behind the loading screen, rather than the first time each thing
 * comes into view (a new shader can stall a slow graphics chip for a good part of a second). Hidden things
 * (rooms, night and weather effects) are shown for the moment it takes.
 */
export async function prewarmShaders(): Promise<void> {
  const hidden: THREE.Object3D[] = [];
  scene.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  try { await renderer.compileAsync(scene, camera); } catch { /* not worth failing start-up over */ }
  // shadows have shaders of their own, made when a thing is first drawn into the shadow map: draw everything once,
  // to a tiny target, with nothing left out for being off screen
  const culled: THREE.Object3D[] = [];
  scene.traverse(o => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
  const target = new THREE.WebGLRenderTarget(4, 4), prev = renderer.getRenderTarget();
  renderer.setRenderTarget(target); renderer.shadowMap.needsUpdate = true;
  try { renderer.render(scene, camera); } catch { /* as above */ }
  renderer.setRenderTarget(prev); target.dispose();
  for (const o of culled) o.frustumCulled = true;
  for (const o of hidden) o.visible = false;
}
