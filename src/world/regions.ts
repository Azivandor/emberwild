import * as THREE from 'three';
import { hemi, scene, sun } from '../engine/renderer';
import { state } from '../game/state';
import { gloomAt, heightAt } from './terrain';

/**
 * The look of special regions, applied after the day/night update each frame.
 * In the Gloomwood the light dims, fog closes in and turns violet-grey, and pale wisps drift between the trees.
 */
const GLOOM_FOG = new THREE.Color(0x3d3a4a);
const GLOOM_SKY = new THREE.Color(0x8d8fb0);
let g = 0;

// Wisps: small glowing motes that follow the player around while in the gloom.
const WISPS = 24;
const wispGeo = new THREE.SphereGeometry(0.09, 6, 4);
const wispMat = new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0, depthWrite: false, fog: false });
const wisps = new THREE.InstancedMesh(wispGeo, wispMat, WISPS);
wisps.frustumCulled = false;
scene.add(wisps);
const seeds = Array.from({ length: WISPS }, (_, i) => ({ a: i * 2.39, r: 4 + (i * 7.3) % 22, h: 0.8 + (i * 1.7) % 3, s: 0.3 + (i % 5) * 0.08 }));
const m = new THREE.Matrix4();

export const gloomLevel = () => g;

export function applyRegionLook(x: number, z: number, dt: number): void {
  const target = state.indoors ? 0 : gloomAt(x, z);
  g += (target - g) * Math.min(1, dt * 1.5);
  wisps.visible = g > 0.02;
  if (!wisps.visible) return;
  const fog = scene.fog as THREE.Fog;
  fog.near *= 1 - g * 0.6;
  fog.far *= 1 - g * 0.35;
  fog.color.lerp(GLOOM_FOG, g * 0.6);
  sun.intensity *= 1 - g * 0.35;
  hemi.intensity *= 1 - g * 0.1;
  hemi.color.lerp(GLOOM_SKY, g * 0.5);
  wispMat.opacity = g * 0.85;
  const t = state.time;
  seeds.forEach((s, i) => {
    const a = s.a + t * s.s * 0.3;
    const wx = x + Math.cos(a) * s.r + Math.sin(t * 0.7 + i) * 1.5, wz = z + Math.sin(a) * s.r + Math.cos(t * 0.6 + i) * 1.5;
    m.makeTranslation(wx, heightAt(wx, wz) + s.h + Math.sin(t * 1.3 + i) * 0.4, wz);
    wisps.setMatrixAt(i, m);
  });
  wisps.instanceMatrix.needsUpdate = true;
}
