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
  updateZaps(dt);
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i]; e.t += dt;
    const k = e.t / e.dur;
    e.m.scale.setScalar(0.2 + k * e.radius);
    e.m.material.opacity = 0.8 * (1 - k);
    if (k >= 1) { scene.remove(e.m); e.m.material.dispose(); effects.splice(i, 1); }
  }
}

interface Zap { g: THREE.Group; t: number }
const zaps: Zap[] = [];
const segGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
const zapCore = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true });
const zapGlow = new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.45, depthWrite: false });

/** A jagged lightning bolt between points: a bright core inside a blue glow, fading out quickly. */
export function spawnZap(points: THREE.Vector3[]): void {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    for (let k = 0; k < 6; k++) {
      const p = a.clone().lerp(b, k / 6);
      if (k > 0) p.add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8));
      pts.push(p);
    }
  }
  pts.push(points[points.length - 1].clone());
  const g = new THREE.Group();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], len = a.distanceTo(b);
    for (const [mat, w] of [[zapCore, 0.05], [zapGlow, 0.16]] as const) {
      const m = new THREE.Mesh(segGeo, mat);
      m.position.copy(a); m.lookAt(b); m.scale.set(w, w, len);
      g.add(m);
    }
  }
  scene.add(g);
  zaps.push({ g, t: 0 });
}

export function updateZaps(dt: number): void {
  for (let i = zaps.length - 1; i >= 0; i--) {
    const z = zaps[i]; z.t += dt;
    z.g.visible = z.t < 0.08 || z.t > 0.12; // a quick flicker
    if (z.t > 0.4) { scene.remove(z.g); zaps.splice(i, 1); }
  }
}
