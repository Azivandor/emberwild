import * as THREE from 'three';
import { HALF, WATER, WORLD, heightAt } from './terrain';

/**
 * Stylised water: turquoise in the shallows, deep blue further out, a foam line along the shore and sun glints.
 * Depth comes from a small texture baked once from the terrain height function.
 */
const DEPTH_RES = 512, MAX_DEPTH = 6;

function bakeDepth(): THREE.DataTexture {
  const data = new Uint8Array(DEPTH_RES * DEPTH_RES);
  for (let j = 0; j < DEPTH_RES; j++) for (let i = 0; i < DEPTH_RES; i++) {
    const x = -HALF + ((i + 0.5) / DEPTH_RES) * WORLD, z = -HALF + ((j + 0.5) / DEPTH_RES) * WORLD;
    const d = Math.min(MAX_DEPTH, Math.max(0, WATER - heightAt(x, z)));
    data[j * DEPTH_RES + i] = Math.round((d / MAX_DEPTH) * 255);
  }
  const t = new THREE.DataTexture(data, DEPTH_RES, DEPTH_RES, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const VERT = /* glsl */ `
#include <fog_pars_vertex>
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
#include <fog_pars_fragment>
uniform sampler2D uDepth;
uniform float uHalf, uWorld, uMaxDepth, uTime;
uniform vec3 uSunDir, uSunCol, uAmbient;
varying vec3 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

void main() {
  vec2 uv = (vWorld.xz + uHalf) / uWorld;
  float depth = uMaxDepth;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) depth = texture2D(uDepth, uv).r * uMaxDepth;

  // rippling surface normal from two scrolling noise layers
  vec2 p = vWorld.xz * 0.35;
  float n1 = noise(p + vec2(uTime * 0.35, uTime * 0.2));
  float n2 = noise(p * 1.9 - vec2(uTime * 0.25, -uTime * 0.3));
  vec3 nrm = normalize(vec3((n1 - 0.5) * 0.5 + (n2 - 0.5) * 0.3, 1.0, (n2 - 0.5) * 0.5 - (n1 - 0.5) * 0.3));

  // colours are linear (the renderer converts to screen colours at the end)
  vec3 shallow = vec3(0.05, 0.42, 0.40), deep = vec3(0.008, 0.07, 0.26);
  float dk = smoothstep(0.0, 3.5, depth);
  vec3 col = mix(shallow, deep, dk);

  vec3 viewDir = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(dot(viewDir, vec3(0.0, 1.0, 0.0)), 0.0), 3.0);
  col = mix(col, vec3(0.45, 0.65, 0.9), fres * 0.3);
  col *= uAmbient + uSunCol * max(uSunDir.y, 0.0) * 0.35;

  // sun glints
  vec3 h = normalize(uSunDir + viewDir);
  float spec = pow(max(dot(nrm, h), 0.0), 220.0);
  col += uSunCol * spec * 1.5;

  // foam along the shore, wobbling with the waves
  float edge = depth + (n1 - 0.5) * 0.25 + sin(uTime * 1.6 + (vWorld.x + vWorld.z) * 0.15) * 0.05;
  float foam = 1.0 - smoothstep(0.08, 0.28, edge);
  float lace = step(0.55, noise(vWorld.xz * 1.6 + uTime * 0.4)) * (1.0 - smoothstep(0.25, 0.6, edge));
  foam = max(foam, lace * 0.6);
  col = mix(col, (uAmbient + uSunCol * 0.4) * 0.9, foam);

  float alpha = mix(0.72, 0.95, dk);
  alpha = max(alpha, foam);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export const waterUniforms = {
  uDepth: { value: null as THREE.DataTexture | null },
  uHalf: { value: HALF },
  uWorld: { value: WORLD },
  uMaxDepth: { value: MAX_DEPTH },
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color(1, 1, 1) },
  uAmbient: { value: new THREE.Color(1, 1, 1) },
};

export function makeWater(): THREE.Mesh {
  waterUniforms.uDepth.value = bakeDepth();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...waterUniforms },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(WORLD * 3, WORLD * 3), mat);
  water.rotation.x = -Math.PI / 2; water.position.y = WATER;
  water.renderOrder = 1;
  return water;
}

/** Feed the current light into the water each frame. */
export function updateWater(time: number, sunDir: THREE.Vector3, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight): void {
  const u = waterUniforms;
  u.uTime.value = time;
  u.uSunDir.value.copy(sunDir);
  u.uSunCol.value.copy(sun.color).multiplyScalar(sun.intensity / 2.6);
  u.uAmbient.value.copy(hemi.color).multiplyScalar(hemi.intensity / 1.3 * 0.85);
}
