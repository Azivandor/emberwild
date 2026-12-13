import * as THREE from 'three';
import { skyUniforms } from '../engine/sky';
import { WATER, WORLD_D, WORLD_W, X_MIN, Z_MIN, frostAt, heightAt } from './terrain';

/**
 * Stylised water: turquoise in the shallows, deep blue further out, a foam line along the shore and sun glints.
 * Depth comes from a small texture baked once from the terrain height function.
 */
const DEPTH_W = 512, DEPTH_H = Math.round(DEPTH_W * WORLD_D / WORLD_W), MAX_DEPTH = 6;

function bakeDepth(): THREE.DataTexture {
  const data = new Uint8Array(DEPTH_W * DEPTH_H * 2); // depth, and how far into the cold highlands
  for (let j = 0; j < DEPTH_H; j++) for (let i = 0; i < DEPTH_W; i++) {
    const x = X_MIN + ((i + 0.5) / DEPTH_W) * WORLD_W, z = Z_MIN + ((j + 0.5) / DEPTH_H) * WORLD_D;
    const d = Math.min(MAX_DEPTH, Math.max(0, WATER - heightAt(x, z)));
    data[(j * DEPTH_W + i) * 2] = Math.round((d / MAX_DEPTH) * 255);
    data[(j * DEPTH_W + i) * 2 + 1] = d > 0 ? Math.round(frostAt(x, z) * 255) : 0;
  }
  const t = new THREE.DataTexture(data, DEPTH_W, DEPTH_H, THREE.RGFormat, THREE.UnsignedByteType);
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
uniform vec2 uMin, uSize;
uniform float uMaxDepth, uTime;
uniform vec3 uSunDir, uSunCol, uAmbient, uSkyTop, uSkyHorizon;
varying vec3 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}

void main() {
  vec2 uv = (vWorld.xz - uMin) / uSize;
  float depth = uMaxDepth, frost = 0.0;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) { vec2 dt = texture2D(uDepth, uv).rg; depth = dt.r * uMaxDepth; frost = dt.g; }

  // rippling surface normal from two scrolling noise layers
  vec2 p = vWorld.xz * 0.35;
  float n1 = noise(p + vec2(uTime * 0.35, uTime * 0.2));
  float n2 = noise(p * 1.9 - vec2(uTime * 0.25, -uTime * 0.3));
  vec3 nrm = normalize(vec3((n1 - 0.5) * 0.9 + (n2 - 0.5) * 0.5, 1.0, (n2 - 0.5) * 0.9 - (n1 - 0.5) * 0.5));
  // broad, slow swells and thin bright wave lines on top of them
  float swell = noise(vWorld.xz * 0.06 + vec2(uTime * 0.05, uTime * 0.03));
  float lines = noise(vWorld.xz * vec2(0.18, 0.5) + vec2(uTime * 0.12, swell * 2.0));
  float crest = (1.0 - smoothstep(0.0, 0.06, abs(lines - 0.5))) * smoothstep(0.35, 0.75, swell);

  // colours are linear (the renderer converts to screen colours at the end)
  vec3 shallow = vec3(0.05, 0.42, 0.40), deep = vec3(0.008, 0.07, 0.26);
  float dk = smoothstep(0.0, 3.5, depth);
  vec3 col = mix(shallow, deep, dk);
  // highland lakes: cold slate water with drifting ice floes
  col = mix(col, mix(vec3(0.16, 0.3, 0.36), vec3(0.02, 0.08, 0.14), dk), frost);
  float floe = smoothstep(0.62, 0.66, noise(vWorld.xz * 0.12 + vec2(uTime * 0.01, 0.0))) * frost;

  vec3 viewDir = normalize(cameraPosition - vWorld);
  // reflect the sky: more at grazing angles, broken up by the ripples
  float fres = pow(1.0 - max(dot(viewDir, nrm), 0.0), 4.0);
  vec3 skyRef = mix(uSkyHorizon, uSkyTop, 0.45);
  col = mix(col, skyRef * 0.8, clamp(0.04 + fres * 0.55, 0.0, 0.6));
  // slow cloud shadows drifting over the surface
  col *= 0.82 + 0.3 * swell;
  col = mix(col, (uAmbient + uSunCol * 0.5) * 0.75, crest * 0.35 * (1.0 - fres));
  col *= uAmbient + uSunCol * max(uSunDir.y, 0.0) * 0.35;

  // sun glints
  vec3 h = normalize(uSunDir + viewDir);
  float spec = pow(max(dot(nrm, h), 0.0), 260.0);
  float sparkle = step(0.82, noise(vWorld.xz * 2.5 + uTime * 0.8)) * pow(max(dot(nrm, h), 0.0), 40.0);
  col += uSunCol * (spec * 2.5 + sparkle * 1.2) * step(0.0, uSunDir.y);

  // foam along the shore, wobbling with the waves
  float edge = depth + (n1 - 0.5) * 0.25 + sin(uTime * 1.6 + (vWorld.x + vWorld.z) * 0.15) * 0.05;
  float foam = 1.0 - smoothstep(0.08, 0.28, edge);
  float lace = step(0.55, noise(vWorld.xz * 1.6 + uTime * 0.4)) * (1.0 - smoothstep(0.25, 0.6, edge));
  foam = max(foam, lace * 0.6);
  col = mix(col, (uAmbient + uSunCol * 0.4) * 0.9, foam);
  col = mix(col, (uAmbient + uSunCol * 0.6) * vec3(0.85, 0.93, 1.0), floe * 0.9);

  float alpha = mix(0.72, 0.95, dk);
  alpha = max(max(alpha, foam), floe);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export const waterUniforms = {
  uDepth: { value: null as THREE.DataTexture | null },
  uMin: { value: new THREE.Vector2(X_MIN, Z_MIN) },
  uSize: { value: new THREE.Vector2(WORLD_W, WORLD_D) },
  uMaxDepth: { value: MAX_DEPTH },
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color(1, 1, 1) },
  uAmbient: { value: new THREE.Color(1, 1, 1) },
  uSkyTop: skyUniforms.uTop,
  uSkyHorizon: skyUniforms.uHorizon,
};

export function makeWater(): THREE.Mesh {
  waterUniforms.uDepth.value = bakeDepth();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...waterUniforms },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_D * 3, WORLD_D * 3), mat);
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
