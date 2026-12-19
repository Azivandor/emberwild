import * as THREE from 'three';
import { hemi, scene, sun } from '../engine/renderer';
import { cold } from '../game/cold';
import { state } from '../game/state';
import { frostAt, gloomAt, heightAt } from './terrain';
import { festiveSnowAt } from './festive';

/**
 * The look of special regions, applied after the day/night update each frame.
 * In the Gloomwood the light dims, fog closes in and turns violet-grey, and pale wisps drift between the trees.
 */
const GLOOM_FOG = new THREE.Color(0x3d3a4a);
const GLOOM_SKY = new THREE.Color(0x8d8fb0);
let g = 0;
/** 0..1: how far the Gloomwood has healed (eases in over a few seconds after the quest completes). */
let heal = 0;
const HEALED_FOG = new THREE.Color(0x6a7a5a), GREEN_FOG = new THREE.Color();
const WISP_PALE = new THREE.Color(0xbfe8ff), WISP_GOLD = new THREE.Color(0xffe08a);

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
export const healLevel = () => heal;

// The Frozen Highlands: pale cold haze, bluer light and snow falling around the player.
const FROST_FOG = new THREE.Color(0xcfdbe6);
const FROST_SKY = new THREE.Color(0xc4d6ee);
let f = 0;
const FLAKES = 900, SNOW_BOX = 44, SNOW_TOP = 22;
const flakePos = new Float32Array(FLAKES * 3);
const flakeSeed = Array.from({ length: FLAKES }, (_, i) => ({
  x: (((i * 0.6180339) % 1) - 0.5) * SNOW_BOX, z: (((i * 0.4142135) % 1) - 0.5) * SNOW_BOX,
  y: ((i * 0.7320508) % 1) * SNOW_TOP, v: 1.1 + ((i * 0.31) % 1) * 0.9, w: (i * 1.7) % 6.28,
}));
const flakeGeo = new THREE.BufferGeometry();
flakeGeo.setAttribute('position', new THREE.BufferAttribute(flakePos, 3));
const flakeMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.14, transparent: true, opacity: 0, depthWrite: false });
const snow = new THREE.Points(flakeGeo, flakeMat);
snow.frustumCulled = false;
scene.add(snow);
export const frostLevel = () => f;
let windX = 0, fs = 0;

function applyFrost(x: number, z: number, dt: number): void {
  const target = state.indoors ? 0 : frostAt(x, z);
  f += (target - f) * Math.min(1, dt * 1.2);
  // the winter festival: light snow over Ashvale and the Frostfair (no fog or chill, just the flakes)
  fs += ((state.indoors ? 0 : festiveSnowAt(x, z)) - fs) * Math.min(1, dt * 1.2);
  snow.visible = f > 0.02 || fs > 0.02;
  if (!snow.visible) return;
  // a blizzard: the world closes in to a white blur, and the snow races sideways on the wind
  const b = cold.blizzard * f;
  const fog = scene.fog as THREE.Fog;
  fog.near *= (1 - f * 0.45) * (1 - b * 0.85);
  fog.far *= (1 - f * 0.3) * (1 - b * 0.7);
  fog.color.lerp(FROST_FOG, f * 0.55 + b * 0.35);
  sun.intensity *= (1 - f * 0.12) * (1 - b * 0.4);
  hemi.color.lerp(FROST_SKY, f * 0.4);
  flakeMat.opacity = Math.max(f * 0.9, fs * 0.75);
  flakeMat.size = 0.14 + b * 0.1;
  const t = state.time, h = SNOW_BOX / 2, base = heightAt(x, z) - 4, wind = 0.7 + b * 9;
  windX += dt * wind; // wind carries the whole pattern; kept as a sum so it doesn't jump when the wind changes
  for (let i = 0; i < FLAKES; i++) {
    const s = flakeSeed[i];
    // each flake falls and drifts; the pattern wraps around the player so it never runs out
    let fx = s.x + Math.sin(t * 0.6 + s.w) * 0.8 + windX - x, fz = s.z + Math.cos(t * 0.5 + s.w) * 0.8 - z;
    fx = ((fx % SNOW_BOX) + SNOW_BOX) % SNOW_BOX - h; fz = ((fz % SNOW_BOX) + SNOW_BOX) % SNOW_BOX - h;
    const fy = SNOW_TOP - (((s.y + t * s.v * (1 + b)) % SNOW_TOP) + SNOW_TOP) % SNOW_TOP;
    flakePos[i * 3] = x + fx; flakePos[i * 3 + 1] = base + fy; flakePos[i * 3 + 2] = z + fz;
  }
  flakeGeo.attributes.position.needsUpdate = true;
}

export function applyRegionLook(x: number, z: number, dt: number): void {
  applyFrost(x, z, dt);
  const target = state.indoors ? 0 : gloomAt(x, z);
  g += (target - g) * Math.min(1, dt * 1.5);
  wisps.visible = g > 0.02;
  if (!wisps.visible) return;
  // once the wood is healed (quest "heart_of_the_wood") the gloom thins to a soft green haze and the wisps turn gold
  heal += ((state.quests.heart_of_the_wood?.status === 'done' ? 1 : 0) - heal) * Math.min(1, dt * 0.4);
  const k = g * (1 - heal * 0.7);
  const fog = scene.fog as THREE.Fog;
  fog.near *= 1 - k * 0.6;
  fog.far *= 1 - k * 0.35;
  fog.color.lerp(GREEN_FOG.copy(GLOOM_FOG).lerp(HEALED_FOG, heal), k * 0.6);
  sun.intensity *= 1 - k * 0.35;
  hemi.intensity *= 1 - k * 0.1;
  hemi.color.lerp(GLOOM_SKY, k * 0.5);
  wispMat.opacity = g * 0.85;
  wispMat.color.copy(WISP_PALE).lerp(WISP_GOLD, heal);
  const t = state.time;
  seeds.forEach((s, i) => {
    const a = s.a + t * s.s * 0.3;
    const wx = x + Math.cos(a) * s.r + Math.sin(t * 0.7 + i) * 1.5, wz = z + Math.sin(a) * s.r + Math.cos(t * 0.6 + i) * 1.5;
    m.makeTranslation(wx, heightAt(wx, wz) + s.h + Math.sin(t * 1.3 + i) * 0.4, wz);
    wisps.setMatrixAt(i, m);
  });
  wisps.instanceMatrix.needsUpdate = true;
}
