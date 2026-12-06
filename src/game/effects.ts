import * as THREE from 'three';
import { scene } from '../engine/renderer';

interface Effect { m: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; t: number; dur: number; radius: number }
const effects: Effect[] = [];
const burstGeo = new THREE.IcosahedronGeometry(1, 1);

/** Expanding, fading sphere: explosions, level-ups, heals, slams. */
export function spawnBurst(pos: THREE.Vector3, color: number, radius: number, dur: number): void {
  const m = new THREE.Mesh(burstGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }));
  m.position.copy(pos);
  scene.add(m);
  effects.push({ m, t: 0, dur, radius });
}

export function updateEffects(dt: number): void {
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i]; e.t += dt;
    const k = e.t / e.dur;
    e.m.scale.setScalar(0.2 + k * e.radius);
    e.m.material.opacity = 0.8 * (1 - k);
    if (k >= 1) { scene.remove(e.m); e.m.material.dispose(); effects.splice(i, 1); }
  }
}
