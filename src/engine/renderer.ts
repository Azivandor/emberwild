import * as THREE from 'three';
import { makeSky, updateSky } from './sky';

export const canvas = document.getElementById('game') as HTMLCanvasElement;
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

export const scene = new THREE.Scene();
export const FOG_COL = new THREE.Color(0xc4d8e6);
const FOG_NEAR = 70, FOG_FAR = 250;
scene.fog = new THREE.Fog(FOG_COL, FOG_NEAR, FOG_FAR);
export const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 900);

export const sky = makeSky();
scene.add(sky);

export const hemi = new THREE.HemisphereLight(0xd6ecff, 0x56622f, 1.3);
scene.add(hemi);
export const sun = new THREE.DirectionalLight(0xfff0d0, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 200 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
/** Where the sun (or moon) sits relative to the player; updated by the day/night cycle. */
export const SUN_OFFSET = new THREE.Vector3(50, 80, 30);
/** Direction towards the sun (or moon). */
export const lightDir = new THREE.Vector3(0, 1, 0);

/** Advance the day/night cycle: sky, fog and light colours, and the light's direction. */
export function updateLighting(dt: number, time: number): void {
  const fog = scene.fog as THREE.Fog;
  fog.near = FOG_NEAR; fog.far = FOG_FAR; // regions and interiors change these each frame after this
  updateSky(dt, time, fog, sun, hemi, lightDir);
  SUN_OFFSET.copy(lightDir).multiplyScalar(100);
}

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
