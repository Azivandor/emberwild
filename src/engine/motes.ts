import * as THREE from 'three';
import { scene } from './renderer';
import { groundAt } from '../world/interiors';

/**
 * Little specks of life around the player: drifting pollen in daylight, blinking fireflies at night.
 * One small point cloud that wraps around the player, so it costs almost nothing.
 */
const N = 160, BOX = 36, HALF_BOX = BOX / 2;

const VERT = /* glsl */ `
attribute float aSeed;
uniform float uTime, uNight, uScale;
varying float vGlow;
void main() {
  float s = aSeed;
  vec3 p = position;
  p.x += sin(uTime * (0.25 + s * 0.3) + s * 40.0) * 0.9;
  p.y += sin(uTime * (0.4 + s * 0.5) + s * 17.0) * 0.5;
  p.z += cos(uTime * (0.2 + s * 0.35) + s * 29.0) * 0.9;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float blink = 0.3 + 0.7 * smoothstep(-0.2, 1.0, sin(uTime * (1.2 + s * 1.5) + s * 60.0));
  vGlow = mix(0.6, blink, uNight);
  float size = mix(0.07, 0.2, uNight);
  gl_PointSize = min(size * uScale / -mv.z, 14.0);
  vGlow *= smoothstep(1.5, 4.0, -mv.z); // none right in front of the camera
}`;

const FRAG = /* glsl */ `
uniform float uNight, uFade;
varying float vGlow;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = 1.0 - smoothstep(0.1, 0.5, length(d));
  vec3 day = vec3(1.0, 0.95, 0.75);
  vec3 fly = vec3(2.6, 3.4, 0.9);          // brighter than white, so the glow picks it up
  vec3 col = mix(day, fly, uNight) * vGlow;
  gl_FragColor = vec4(col, a * vGlow * uFade * mix(0.55, 1.0, uNight));
}`;

const uniforms = { uTime: { value: 0 }, uNight: { value: 0 }, uScale: { value: 600 }, uFade: { value: 1 } };
const pos = new Float32Array(N * 3), seed = new Float32Array(N);
const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
const points = new THREE.Points(geo, new THREE.ShaderMaterial({
  uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
}));
points.frustumCulled = false;
points.renderOrder = 2;
let placed = false;

function place(i: number, cx: number, cz: number): void {
  const x = cx + (Math.random() - 0.5) * BOX, z = cz + (Math.random() - 0.5) * BOX;
  pos[i * 3] = x; pos[i * 3 + 2] = z;
  pos[i * 3 + 1] = groundAt(x, z) + 0.4 + Math.random() * 2.6;
}

export const motes = points;

export function updateMotes(dt: number, time: number, at: THREE.Vector3, night: number, indoors: boolean): void {
  if (!points.parent) {
    scene.add(points);
    for (let i = 0; i < N; i++) seed[i] = Math.random();
    geo.attributes.aSeed.needsUpdate = true;
  }
  points.visible = !indoors;
  if (indoors) { placed = false; return; }
  if (!placed) { for (let i = 0; i < N; i++) place(i, at.x, at.z); placed = true; geo.attributes.position.needsUpdate = true; }
  // specks that fall too far behind wrap round to the far side, so the cloud follows the player
  const wrap = (d: number) => ((d + HALF_BOX) % BOX + BOX) % BOX - HALF_BOX;
  let moved = false;
  for (let i = 0; i < N; i++) {
    const dx = pos[i * 3] - at.x, dz = pos[i * 3 + 2] - at.z;
    if (Math.abs(dx) > HALF_BOX || Math.abs(dz) > HALF_BOX) {
      pos[i * 3] = at.x + wrap(dx);
      pos[i * 3 + 2] = at.z + wrap(dz);
      pos[i * 3 + 1] = groundAt(pos[i * 3], pos[i * 3 + 2]) + 0.4 + seed[i] * 2.6;
      moved = true;
    }
  }
  if (moved) geo.attributes.position.needsUpdate = true;
  uniforms.uTime.value = time;
  uniforms.uNight.value += (night - uniforms.uNight.value) * Math.min(1, dt * 2);
  uniforms.uScale.value = innerHeight * Math.min(devicePixelRatio, 2) * 0.9;
}
